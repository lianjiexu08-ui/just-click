/**
 * JustClick — 组件库下拉驱动（迭代 9B）
 *
 * 红线修订：组件下拉绕不开模拟交互，所以「不得模拟点击」从全面禁止改成白名单内允许。
 *   - 组件交互只允许出现在本文件；content.js 仍禁止直接调用元素点击 / 表单提交方法。
 *   - 每一次事件派发都走 fire()，fire() 先过 JC.isSafeInteractionTarget(el, widgetRoot, openedDropdown)：
 *     目标必须在已识别的组件根节点里，或在它刚打开的弹层里；提交按钮、a[href]、form 一律拒绝。
 *   - 本文件不调用任何表单提交方法，也不直接调用元素的点击方法，只派发合成事件。
 *
 * 流程：trigger 上派发 mousedown/click 打开 → MutationObserver 最多等 1500ms 取打开后
 * 新出现的可见弹层 → （可搜索）在搜索框写值并派发 input → select-match 选项 → 派发点击 →
 * 回读 selectedTextSelector 确认值变了才算成功；失败按 Esc 关闭，不留打开的弹层。
 */
(function () {
  'use strict';

  var JC = (window.JC = window.JC || {});
  if (typeof JC.driveWidget === 'function') return;

  var OPEN_TIMEOUT_MS = 1500;
  var SEARCH_TIMEOUT_MS = 1500;
  var COMMIT_TIMEOUT_MS = 1500;
  var CLOSE_TIMEOUT_MS = 400;
  var MOUSEDOWN_GRACE_MS = 80;

  function isShown(el) {
    if (!el || !el.isConnected || !el.getBoundingClientRect) return false;
    var rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    var view = el.ownerDocument && el.ownerDocument.defaultView;
    var cs = view ? view.getComputedStyle(el) : null;
    if (!cs) return false;
    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
  }

  function textOfNode(el) {
    if (!el) return '';
    var tag = (el.tagName || '').toLowerCase();
    var raw = tag === 'input' || tag === 'textarea' ? el.value : el.textContent;
    return String(raw || '').replace(/\s+/g, ' ').trim();
  }

  function readSelected(root, adapter) {
    var el = null;
    try {
      el = root.querySelector(adapter.selectedTextSelector);
    } catch (e) {
      el = null;
    }
    return textOfNode(el);
  }

  function visibleDropdowns(doc, adapter) {
    var out = [];
    var nodes = [];
    try {
      nodes = doc.querySelectorAll(adapter.dropdownSelector);
    } catch (e) {
      nodes = [];
    }
    for (var i = 0; i < nodes.length; i++) {
      if (isShown(nodes[i])) out.push(nodes[i]);
    }
    return out;
  }

  function sameOption(a, b) {
    return typeof JC.matchSelectOption === 'function'
      ? JC.matchSelectOption([{ text: a, value: a }], b) === 0
      : String(a).trim() === String(b).trim();
  }

  /** 唯一的事件派发出口：先过白名单守卫 */
  function fire(target, type, ctx, init) {
    if (typeof JC.isSafeInteractionTarget !== 'function') return false;
    if (!JC.isSafeInteractionTarget(target, ctx.root, ctx.dropdown)) return false;
    var view = target.ownerDocument && target.ownerDocument.defaultView;
    var opts = { bubbles: true, cancelable: true, composed: true };
    if (init) for (var k in init) if (Object.prototype.hasOwnProperty.call(init, k)) opts[k] = init[k];
    var ev;
    if (/^(mouse|click)/.test(type)) {
      opts.view = view;
      opts.button = 0;
      ev = new MouseEvent(type, opts);
    } else if (/^key/.test(type)) {
      ev = new KeyboardEvent(type, opts);
    } else {
      ev = new Event(type, opts);
    }
    target.dispatchEvent(ev);
    return true;
  }

  /** 等 predicate 返回真值：MutationObserver 监听整个文档（弹层可能挂在 body 下），超时返回 null */
  function waitFor(doc, predicate, timeoutMs) {
    return new Promise(function (resolve) {
      var done = false;
      var observer = null;
      var timer = null;
      function finish(value) {
        if (done) return;
        done = true;
        if (observer) observer.disconnect();
        if (timer) clearTimeout(timer);
        resolve(value);
      }
      function check() {
        var hit = null;
        try {
          hit = predicate();
        } catch (e) {
          hit = null;
        }
        if (hit) finish(hit);
      }
      check();
      if (done) return;
      observer = new MutationObserver(check);
      observer.observe(doc.documentElement || doc, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-expanded']
      });
      timer = setTimeout(function () {
        check();
        finish(null);
      }, timeoutMs);
    });
  }

  function queryIn(scope, selector) {
    if (!scope || !selector) return null;
    try {
      return scope.querySelector(selector);
    } catch (e) {
      return null;
    }
  }

  function searchInputOf(ctx) {
    var input = queryIn(ctx.root, ctx.adapter.searchInputSelector) || queryIn(ctx.dropdown, ctx.adapter.searchInputSelector);
    if (!input || input.readOnly || input.disabled) return null;
    return input;
  }

  function visibleOptions(ctx) {
    var out = [];
    if (!ctx.dropdown) return out;
    var nodes = [];
    try {
      nodes = ctx.dropdown.querySelectorAll(ctx.adapter.optionSelector);
    } catch (e) {
      nodes = [];
    }
    for (var i = 0; i < nodes.length; i++) {
      if (isShown(nodes[i])) out.push(nodes[i]);
    }
    return out;
  }

  /** 选项列表 → select-match（精确 → 包含 → 同义词组） */
  function pickOption(ctx, value) {
    var nodes = visibleOptions(ctx);
    if (!nodes.length || typeof JC.matchSelectOption !== 'function') return null;
    var mapped = nodes.map(function (n) {
      return { text: textOfNode(n), value: n.getAttribute('title') || '' };
    });
    var index = JC.matchSelectOption(mapped, value);
    return index >= 0 ? { el: nodes[index], text: mapped[index].text } : null;
  }

  function openDropdown(ctx) {
    var doc = ctx.root.ownerDocument;
    var before = visibleDropdowns(doc, ctx.adapter);
    var trigger = queryIn(ctx.root, ctx.adapter.triggerSelector) || ctx.root;
    function fresh() {
      var now = visibleDropdowns(doc, ctx.adapter);
      for (var i = now.length - 1; i >= 0; i--) {
        if (before.indexOf(now[i]) === -1) return now[i];
      }
      return null;
    }
    var started = Date.now();
    if (!fire(trigger, 'mousedown', ctx)) return Promise.resolve(null);
    // antd 在 mousedown 上打开；Element 在 click 上打开。mousedown 没开再补 mouseup/click，避免二次 toggle 关掉
    return waitFor(doc, fresh, MOUSEDOWN_GRACE_MS).then(function (hit) {
      if (hit) return hit;
      fire(trigger, 'mouseup', ctx);
      fire(trigger, 'click', ctx);
      return waitFor(doc, fresh, Math.max(100, OPEN_TIMEOUT_MS - (Date.now() - started)));
    });
  }

  function setSearchText(ctx, input, text) {
    var proto = window.HTMLInputElement && window.HTMLInputElement.prototype;
    var desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (desc && desc.set) desc.set.call(input, text);
    else input.value = text;
    return fire(input, 'input', ctx);
  }

  /** Esc 关闭；还开着就再按一次 trigger 收起。最终确认没有残留弹层 */
  function closeDropdown(ctx) {
    var doc = ctx.root.ownerDocument;
    if (!ctx.dropdown || !isShown(ctx.dropdown)) return Promise.resolve(true);
    var keyTarget = queryIn(ctx.root, ctx.adapter.searchInputSelector) || queryIn(ctx.root, ctx.adapter.triggerSelector) || ctx.root;
    var esc = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27 };
    fire(keyTarget, 'keydown', ctx, esc);
    fire(keyTarget, 'keyup', ctx, esc);
    function closed() {
      return !isShown(ctx.dropdown) ? true : null;
    }
    return waitFor(doc, closed, CLOSE_TIMEOUT_MS).then(function (ok) {
      if (ok) return true;
      var trigger = queryIn(ctx.root, ctx.adapter.triggerSelector) || ctx.root;
      fire(trigger, 'mousedown', ctx);
      fire(trigger, 'mouseup', ctx);
      fire(trigger, 'click', ctx);
      return waitFor(doc, closed, CLOSE_TIMEOUT_MS).then(function (ok2) {
        return !!ok2;
      });
    });
  }

  function failWith(ctx, reason) {
    return closeDropdown(ctx).then(function (closed) {
      return { ok: false, reason: reason, closed: closed, text: readSelected(ctx.root, ctx.adapter) };
    });
  }

  /**
   * 驱动一个组件下拉选中 value。
   * @param {Element} root 已识别的组件根
   * @param {object} adapter lib/widgets.js 的适配器
   * @param {string} value 简历值
   * @returns {Promise<{ok:boolean, text:string, reason?:string}>}
   */
  function driveWidget(root, adapter, value) {
    if (!root || !adapter || !value) return Promise.resolve({ ok: false, reason: 'bad-args', text: '' });
    var ctx = { root: root, adapter: adapter, dropdown: null };
    var doc = root.ownerDocument;
    var before = readSelected(root, adapter);
    // 已经是目标值：不交互，幂等
    if (before && sameOption(before, value)) return Promise.resolve({ ok: true, text: before, unchanged: true });

    return openDropdown(ctx).then(function (dropdown) {
      if (!dropdown) return failWith(ctx, 'dropdown-not-opened');
      ctx.dropdown = dropdown;

      var search = searchInputOf(ctx);
      var choose;
      if (search) {
        setSearchText(ctx, search, value);
        choose = waitFor(doc, function () { return pickOption(ctx, value); }, SEARCH_TIMEOUT_MS).then(function (hit) {
          if (hit) return hit;
          // 搜索词没命中（如同义词）：清空搜索，在完整列表里再匹配一次
          setSearchText(ctx, search, '');
          return waitFor(doc, function () { return pickOption(ctx, value); }, SEARCH_TIMEOUT_MS);
        });
      } else {
        choose = waitFor(doc, function () { return pickOption(ctx, value); }, OPEN_TIMEOUT_MS);
      }

      return choose.then(function (option) {
        if (!option) return failWith(ctx, 'option-not-found');
        if (!fire(option.el, 'mousedown', ctx)) return failWith(ctx, 'unsafe-target');
        fire(option.el, 'mouseup', ctx);
        fire(option.el, 'click', ctx);
        var committed = function () {
          var now = readSelected(root, adapter);
          return now && now !== before && sameOption(now, option.text) && !isShown(dropdown) ? now : null;
        };
        return waitFor(doc, committed, COMMIT_TIMEOUT_MS).then(function () {
          return closeDropdown(ctx).then(function (closed) {
            // 关掉弹层后再回读：Element 可搜索框关闭时会把输入框恢复成真实选中值
            var after = readSelected(root, adapter);
            if (after && after !== before && sameOption(after, option.text)) {
              return { ok: true, text: after, closed: closed };
            }
            return { ok: false, reason: 'readback-mismatch', text: after, closed: closed };
          });
        });
      });
    });
  }

  JC.driveWidget = driveWidget;
})();
