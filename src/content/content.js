/**
 * JustClick — content script
 *
 * 职责：把页面上的可填字段抽成描述符 → 交给 JC.buildFillPlan 打分 → 赋值 → 高亮 2 秒 → 回报结果。
 * 识别逻辑本身在 lib/field-matcher.js（纯函数，可单测），这里只处理 DOM。
 */
(function () {
  'use strict';

  if (window.__justclickLoaded) return;
  window.__justclickLoaded = true;

  var HIGHLIGHT_CLASS = 'jc-filled-highlight';
  var HIGHLIGHT_MS = 2000;
  var MAX_NEARBY_TEXT = 160;

  var FILLABLE_TYPES = {
    text: 1, email: 1, tel: 1, url: 1, number: 1, search: 1, date: 1, month: 1, '': 1
  };
  var SKIP_TYPES = {
    hidden: 1, password: 1, submit: 1, button: 1, reset: 1, checkbox: 1,
    radio: 1, file: 1, image: 1, color: 1, range: 1, time: 1,
    'datetime-local': 1, week: 1
  };

  /* ------------------------------------------------------------------ 样式 */

  function ensureStyle() {
    if (document.getElementById('jc-style')) return;
    var style = document.createElement('style');
    style.id = 'jc-style';
    style.textContent =
      '.' + HIGHLIGHT_CLASS + '{' +
      'outline:2px solid #2563eb !important;' +
      'outline-offset:1px !important;' +
      'background-color:#dbeafe !important;' +
      'box-shadow:0 0 0 3px rgba(37,99,235,.25) !important;' +
      'transition:background-color .15s ease !important;' +
      '}' +
      '#jc-toast{position:fixed;right:20px;bottom:20px;z-index:2147483647;' +
      'background:#111827;color:#f9fafb;font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;' +
      'padding:12px 16px;border-radius:10px;max-width:320px;box-shadow:0 8px 24px rgba(0,0,0,.28);' +
      'opacity:0;transform:translateY(8px);transition:opacity .2s ease,transform .2s ease;}' +
      '#jc-toast.jc-show{opacity:1;transform:translateY(0);}' +
      '#jc-toast b{color:#93c5fd;font-weight:600;}' +
      '#jc-toast .jc-sub{color:#9ca3af;margin-top:4px;font-size:12px;}';
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------------------------------------------ 字段抽取 */

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.disabled || el.readOnly) return false;
    var rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    var view = el.ownerDocument && el.ownerDocument.defaultView;
    if (!view) return false;
    var computed = view.getComputedStyle(el);
    if (!computed) return false;
    if (computed.display === 'none' || computed.visibility === 'hidden' || computed.opacity === '0') return false;
    return true;
  }

  function textOf(node) {
    if (!node) return '';
    var text = typeof node.innerText === 'string' ? node.innerText : node.textContent || '';
    return text.replace(/\s+/g, ' ').trim().slice(0, MAX_NEARBY_TEXT);
  }

  function labelTextFor(el) {
    var parts = [];
    if (el.id) {
      try {
        var escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(el.id) : el.id;
        var explicit = el.ownerDocument.querySelector('label[for="' + escaped + '"]');
        if (explicit) parts.push(textOf(explicit));
      } catch (e) {
        /* 非法选择器忽略 */
      }
    }
    var wrapping = el.closest ? el.closest('label') : null;
    if (wrapping) parts.push(textOf(wrapping));
    var labelledBy = el.getAttribute && el.getAttribute('aria-labelledby');
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach(function (id) {
        var node = el.ownerDocument.getElementById(id);
        if (node) parts.push(textOf(node));
      });
    }
    return parts.filter(Boolean).join(' ');
  }

  /** 取字段附近的说明文字（上一级兄弟节点 / 父容器的一段文本） */
  function nearbyTextFor(el) {
    var node = el.previousElementSibling;
    var hops = 0;
    while (node && hops < 3) {
      var t = textOf(node);
      if (t && t.length <= MAX_NEARBY_TEXT) return t;
      node = node.previousElementSibling;
      hops++;
    }
    var parent = el.parentElement;
    if (parent) {
      var clone = parent.cloneNode(true);
      var junk = clone.querySelectorAll('input,textarea,select,button,script,style,svg');
      for (var i = 0; i < junk.length; i++) junk[i].remove();
      var pt = textOf(clone);
      if (pt && pt.length <= MAX_NEARBY_TEXT) return pt;
    }
    return '';
  }

  /**
   * 向上最多 4 层祖先的 className 拼接（小写、截 120 字）。
   * 国内站点常用容器类名表达语义（如 Boss 直聘快速投递弹窗的 .dialog），
   * 站点规则里的 containerClass 约束靠它命中。
   */
  function containerClassFor(el) {
    var parts = [];
    var node = el;
    for (var i = 0; i < 4 && node; i++) {
      var cls = '';
      try {
        if (typeof node.className === 'string') cls = node.className;
        else if (node.getAttribute) cls = node.getAttribute('class') || '';
      } catch (e) {
        void e;
        cls = '';
      }
      if (cls) parts.push(String(cls).toLowerCase());
      // 跨越 shadow 边界继续往上找宿主
      node = node.parentElement || (node.parentNode && node.parentNode.host) || null;
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  /* ------------------------------------------------------------ 迭代 9：模块分组 */

  var SECTION_HEADING_RE = /(^|[\s_-])(title|header)([\s_-]|$)/i;
  var SIGNATURE_SKIP_TYPES = {
    hidden: 1, submit: 1, button: 1, reset: 1, file: 1, image: 1, checkbox: 1, radio: 1
  };

  function isSectionHeading(node) {
    if (!node || node.nodeType !== 1) return false;
    var tag = (node.tagName || '').toLowerCase();
    if (tag === 'legend' || /^h[1-6]$/.test(tag)) return true;
    var cls = '';
    try {
      cls = typeof node.className === 'string' ? node.className : (node.getAttribute && node.getAttribute('class')) || '';
    } catch (e) {
      void e;
      cls = '';
    }
    return SECTION_HEADING_RE.test(cls);
  }

  /** 找 node 自身及其前面的兄弟里最近的标题（legend / h1–h6 / class 含 title|header） */
  function sectionHeadingTextNear(node) {
    var cursor = node;
    var back = 0;
    while (cursor && back < 4) {
      if (isSectionHeading(cursor)) {
        var text = textOf(cursor);
        if (text) return text;
      }
      cursor = cursor.previousElementSibling;
      back++;
    }
    return '';
  }

  /** 「第 1 段」「#2」「1」这类记录序号小标题：本身不代表模块，可继续向上找模块标题 */
  var RECORD_ORDINAL_HEADING_RE = /^(第\s*[0-9一二三四五六七八九十]+\s*(条|段|个|项)?|#?\s*[0-9]+|no\.?\s*[0-9]+)$/i;

  function classifyTitle(text) {
    var api = window.JC;
    return api && typeof api.classifySection === 'function' ? api.classifySection(text) : null;
  }

  /**
   * 向上最多 6 层祖先，每层之前找最近的标题文本（sectionTitle）。
   * 保守：遇到第一个标题就停（不会越过「基本信息」这类非模块标题去找页面大标题），
   * 只有记录序号小标题（第 1 段 / #2）才继续向上找模块标题。
   */
  function sectionTitleFor(el) {
    var node = el.parentElement;
    var hops = 0;
    var fallback = '';
    while (node && hops < 6) {
      var title = sectionHeadingTextNear(node);
      if (title) {
        if (classifyTitle(title)) return title;
        if (!RECORD_ORDINAL_HEADING_RE.test(title.trim())) return fallback || title;
        if (!fallback) fallback = title;
      }
      node = node.parentElement || (node.parentNode && node.parentNode.host) || null;
      hops++;
    }
    return fallback;
  }

  /**
   * 单个控件在结构指纹里的标签：tag:type:label（label 去掉数字，避免「学校 1」「学校 2」不同）。
   * 带上 label 是为了区分「真正重复的记录卡片」和「布局上恰好控件数相同的行」——
   * 例如教育经历里一行放（学校, 专业）、下一行放（开始, 结束），控件类型一样但 label 不同，
   * 不能被当成第 1 / 第 2 条记录，否则第 2 行会取第 2 条记录的数据写错。
   */
  var signatureLabelCache = null;

  function controlSignatureLabel(control) {
    if (signatureLabelCache && signatureLabelCache.has(control)) return signatureLabelCache.get(control);
    var text = '';
    try {
      text = labelTextFor(control) || control.getAttribute('placeholder') || control.getAttribute('aria-label') || '';
    } catch (e) {
      void e;
      text = '';
    }
    var norm = String(text).toLowerCase().replace(/[0-9\s\u00a0:：*＊()（）]+/g, '').slice(0, 24);
    if (signatureLabelCache) signatureLabelCache.set(control, norm);
    return norm;
  }

  /** 容器结构指纹：子控件的 tag/type/label 序列（跳过 hidden/按钮/文件/复选/单选） */
  function controlsSignature(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return '';
    var controls = container.querySelectorAll('input, select, textarea');
    var parts = [];
    for (var i = 0; i < controls.length; i++) {
      var control = controls[i];
      var tag = (control.tagName || '').toLowerCase();
      var type = String((control.getAttribute && control.getAttribute('type')) || '').toLowerCase();
      if (tag === 'input' && SIGNATURE_SKIP_TYPES[type]) continue;
      parts.push(tag + ':' + type + ':' + controlSignatureLabel(control));
    }
    return parts.join('|');
  }

  /** 容器在其兄弟（同父、同结构指纹）里的序号 */
  function ordinalAmongSiblings(container, signature) {
    var parent = container && container.parentElement;
    var ordinal = 0;
    var total = 0;
    if (parent && parent.children) {
      for (var i = 0; i < parent.children.length; i++) {
        var child = parent.children[i];
        if (!child || child.nodeType !== 1) continue;
        if (controlsSignature(child) === signature) {
          total++;
          if (child === container) ordinal = total;
        }
      }
    }
    return { total: total, ordinal: ordinal };
  }

  /**
   * 找字段所属的「记录容器」：向上最多 6 层，取最近的一个「同父里重复出现、且结构指纹
   * 至少含 2 个控件」的祖先。重复容器才有第 1/2/3 个槽位的概念；找不到（单条记录）时
   * 返回 null，由 groupRecords 按单槽（index 0）处理。
   */
  function recordContainerInfo(el) {
    var node = el.parentElement;
    var hops = 0;
    while (node && hops < 6) {
      var signature = controlsSignature(node);
      if (signature && signature.split('|').length >= 2) {
        var info = ordinalAmongSiblings(node, signature);
        if (info.total >= 2) {
          return { signature: signature, ordinal: info.ordinal };
        }
      }
      node = node.parentElement || (node.parentNode && node.parentNode.host) || null;
      hops++;
    }
    return null;
  }

  function descriptorFor(el, meta) {
    var tag = (el.tagName || '').toLowerCase();
    var type = (el.getAttribute('type') || '').toLowerCase();
    var info = meta || {};
    var desc = {
      tag: tag,
      type: type,
      id: el.id || '',
      name: el.getAttribute('name') || '',
      placeholder: el.getAttribute('placeholder') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      title: el.getAttribute('title') || '',
      className: typeof el.className === 'string' ? el.className : '',
      containerClass: containerClassFor(el),
      dataAutomationId: el.getAttribute('data-automation-id') || el.getAttribute('data-automationid') || '',
      labelText: labelTextFor(el),
      nearbyText: '',
      fillable: true,
      // 迭代 9：模块分组三属性（sectionTitle / containerSignature / containerOrdinal）
      sectionTitle: '',
      containerSignature: '',
      containerOrdinal: 0,
      // 迭代 5：shadow 元素的宿主选择器链（普通 DOM 为空串）
      shadowPath: info.inShadow && info.path ? info.path : ''
    };

    if (tag === 'textarea') {
      desc.type = 'textarea';
    } else if (tag === 'select') {
      desc.type = 'select';
    } else if (tag !== 'input') {
      desc.fillable = false;
      return desc;
    } else if (SKIP_TYPES[type]) {
      desc.fillable = false;
      return desc;
    } else if (!FILLABLE_TYPES[type] && type !== 'textarea') {
      // 未知 type 仍尝试，但标记低优先
      desc.fillable = true;
    }

    if (!isVisible(el)) {
      desc.fillable = false;
      return desc;
    }
    if (!desc.labelText) desc.nearbyText = nearbyTextFor(el);
    // 迭代 9：补模块分组所需的三个属性
    desc.sectionTitle = sectionTitleFor(el);
    var containerInfo = recordContainerInfo(el);
    if (containerInfo) {
      desc.containerSignature = containerInfo.signature;
      desc.containerOrdinal = containerInfo.ordinal;
    }
    return desc;
  }

  /**
   * 收集可填字段（含 Shadow DOM）。
   * 每个可填元素保留 path：填充时按 path 重新定位，不跨消息缓存元素引用。
   */
  function collectFillables() {
    var fillables = [];
    var descriptors = [];
    var entries = [];

    if (window.JC && typeof window.JC.collectDeep === 'function') {
      entries = window.JC.collectDeep(document, { isVisible: isVisible });
    } else {
      // 老注入（lib/shadow.js 未加载）时的降级路径，保证填充不会整体失效
      var nodes = document.querySelectorAll('input, textarea, select');
      for (var n = 0; n < nodes.length; n++) {
        entries.push({ el: nodes[n], path: '', inShadow: false, type: '' });
      }
    }

    // 结构指纹的 label 缓存只在本次收集内有效（不跨消息缓存元素信息）
    signatureLabelCache = typeof WeakMap === 'function' ? new WeakMap() : null;
    var widgetRootSelector = window.JC && window.JC.WIDGET_ROOT_SELECTOR;
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!entry || !entry.el) continue;
      // 迭代 9B：组件下拉内部的原生 input（搜索框 / 只读展示框）归组件驱动，不当普通文本框写值
      if (widgetRootSelector && insideWidget(entry.el, widgetRootSelector)) continue;
      var desc = descriptorFor(entry.el, entry);
      if (!desc.fillable) continue;
      var tag = (entry.el.tagName || '').toLowerCase();
      fillables.push({
        el: entry.el,
        path: entry.path || '',
        inShadow: entry.inShadow === true,
        tag: tag,
        type: desc.type
      });
      descriptors.push(desc);
    }
    collectWidgets(fillables, descriptors);
    signatureLabelCache = null;
    return { fillables: fillables, descriptors: descriptors };
  }

  /* ------------------------------------------------ 组件库下拉（迭代 9B） */

  function insideWidget(el, selector) {
    try {
      return !!(el.closest && el.closest(selector));
    } catch (e) {
      return false;
    }
  }

  /** 组件根内部子孙的 class（最多 12 个节点），给 detectWidget 区分版本用 */
  function widgetInnerClass(root) {
    var parts = [];
    var nodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (var i = 0; i < nodes.length && i < 12; i++) {
      var cls = nodes[i].getAttribute && nodes[i].getAttribute('class');
      if (cls) parts.push(String(cls).toLowerCase());
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  }

  /** 组件下拉的题干：内部 input 的 label[for] → 表单项 label → 前置兄弟文本 */
  function widgetLabelFor(root) {
    var inner = root.querySelector ? root.querySelector('input') : null;
    var label = inner ? labelTextFor(inner) : '';
    if (!label) label = labelTextFor(root);
    if (!label && root.closest) {
      var item = root.closest('.ant-form-item, .el-form-item, .ant-legacy-form-item');
      var node = item ? item.querySelector('label, .ant-form-item-label, .el-form-item__label') : null;
      if (node) label = textOf(node);
    }
    if (!label) label = nearbyTextFor(root);
    return label;
  }

  function collectWidgets(fillables, descriptors) {
    var api = window.JC;
    if (!api || typeof api.detectWidget !== 'function' || !api.WIDGET_ROOT_SELECTOR) return;
    if (typeof api.driveWidget !== 'function') return;
    var roots = [];
    try {
      roots = document.querySelectorAll(api.WIDGET_ROOT_SELECTOR);
    } catch (e) {
      roots = [];
    }
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      // 嵌套命中（组件根里又有同类 class）只取最外层
      if (root.parentElement && insideWidget(root.parentElement, api.WIDGET_ROOT_SELECTOR)) continue;
      if (!isVisibleForManual(root)) continue;
      var inner = root.querySelector('input');
      var desc = {
        tag: 'select',
        type: 'select',
        id: root.id || (inner && inner.id) || '',
        name: (root.getAttribute('name') || (inner && inner.getAttribute('name')) || ''),
        placeholder: (inner && inner.getAttribute('placeholder')) || textOf(root.querySelector('[class*="placeholder"]')) || '',
        ariaLabel: root.getAttribute('aria-label') || (inner && inner.getAttribute('aria-label')) || '',
        title: root.getAttribute('title') || '',
        className: typeof root.className === 'string' ? root.className : '',
        widgetClass: widgetInnerClass(root),
        containerClass: containerClassFor(root),
        dataAutomationId: '',
        labelText: widgetLabelFor(root),
        nearbyText: '',
        fillable: true,
        sectionTitle: sectionTitleFor(root),
        containerSignature: '',
        containerOrdinal: 0,
        shadowPath: ''
      };
      var adapter = api.detectWidget(desc);
      if (!adapter) continue;
      var containerInfo = recordContainerInfo(root);
      if (containerInfo) {
        desc.containerSignature = containerInfo.signature;
        desc.containerOrdinal = containerInfo.ordinal;
      }
      desc.widgetKind = adapter.kind;
      // 打分只看站点语义 class：组件库样式类（如 ant-select-show-search）不参与，避免误触拒绝词
      if (typeof api.semanticClassName === 'function') desc.className = api.semanticClassName(desc.className);
      fillables.push({ el: root, path: '', inShadow: false, tag: 'select', type: 'select', widget: adapter });
      descriptors.push(desc);
    }
  }

  /**
   * 按 path 重新定位；定位失败（DOM 变了 / 选择器非法）返回 null。
   * 普通 DOM 的 path 就是单段选择器，shadow 的 path 用 HOST_SEP 串起来。
   */
  function resolveFillable(fillable) {
    if (!fillable) return null;
    if (!fillable.path) return fillable.el;
    if (!window.JC || typeof window.JC.resolvePath !== 'function') return fillable.el;
    var el = window.JC.resolvePath(document, fillable.path);
    if (!el) return null;
    if (el === fillable.el) return el;
    // 普通 DOM 的 path 是单段选择器（如 input:nth-of-type(1)），文档里可能先命中
    // 另一个同结构字段。原节点还在树上时优先用它，只有它被替换/移除时才用 path 新节点。
    try {
      if (fillable.el && typeof document.contains === 'function' && document.contains(fillable.el)) {
        return fillable.el;
      }
    } catch (e) {
      /* ignore */
    }
    // 选择器可能命中同名但不同类型的元素，tag 不一致就当作定位失败
    var tag = (el.tagName || '').toLowerCase();
    if (fillable.tag && tag !== fillable.tag) return null;
    return el;
  }

  /* -------------------------------------------------------------- 写值 */

  /** 走原生 setter + 事件，保证 React / Vue 受控组件也能收到变更 */
  function setNativeValue(el, value) {
    var proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value');
    if (setter && setter.set) {
      setter.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  /**
   * 下拉框赋值：匹配逻辑在 lib/select-match.js（精确 → 包含 → 同义词组），
   * 这里只负责 selectedIndex + 事件。匹配不到返回 false，由调用方记 failures。
   */
  function setSelectValue(el, value) {
    var options = el.options || [];
    var mapped = [];
    for (var i = 0; i < options.length; i++) {
      mapped.push({
        text: options[i].textContent || options[i].text || '',
        value: options[i].value || ''
      });
    }

    var index = -1;
    if (window.JC && typeof window.JC.matchSelectOption === 'function') {
      index = window.JC.matchSelectOption(mapped, value);
    } else {
      // 降级：select-match.js 未注入时只做归一化精确匹配
      var target = String(value).toLowerCase().replace(/\s+/g, '');
      for (var j = 0; j < mapped.length; j++) {
        var text = String(mapped[j].text).toLowerCase().replace(/\s+/g, '');
        var val = String(mapped[j].value).toLowerCase().replace(/\s+/g, '');
        if (text === target || val === target) {
          index = j;
          break;
        }
      }
    }

    if (index < 0) return false;
    el.selectedIndex = index;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function highlight(el) {
    ensureStyle();
    el.classList.add(HIGHLIGHT_CLASS);
    setTimeout(function () {
      el.classList.remove(HIGHLIGHT_CLASS);
    }, HIGHLIGHT_MS);
  }

  function showToast(title, sub) {
    ensureStyle();
    var toast = document.getElementById('jc-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'jc-toast';
      document.documentElement.appendChild(toast);
    }
    toast.innerHTML = '';
    var main = document.createElement('div');
    main.textContent = title;
    toast.appendChild(main);
    if (sub) {
      var extra = document.createElement('div');
      extra.className = 'jc-sub';
      extra.textContent = sub;
      toast.appendChild(extra);
    }
    // 强制重排后再加 class，保证过渡动画生效
    void toast.offsetWidth;
    toast.classList.add('jc-show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () {
      toast.classList.remove('jc-show');
    }, 3200);
  }

  /* ------------------------------------------------ 组件日期选择器（迭代 9） */

  /** 组件日期选择器可见性：允许 readonly（组件框常这样），但跳过隐藏/禁用/零尺寸 */
  function isVisibleForManual(el) {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.disabled || el.hidden) return false;
    var rect = el.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return false;
    var view = el.ownerDocument && el.ownerDocument.defaultView;
    if (!view) return false;
    var computed = view.getComputedStyle(el);
    if (!computed) return false;
    if (computed.display === 'none' || computed.visibility === 'hidden' || computed.opacity === '0') return false;
    return true;
  }

  function manualLabelFor(el) {
    var label = labelTextFor(el);
    if (label) return label;
    var nearby = nearbyTextFor(el);
    if (nearby) return nearby;
    var ph = el.getAttribute && el.getAttribute('placeholder');
    if (ph) return ph;
    var inner = el.querySelector ? el.querySelector('input') : null;
    if (inner) {
      var innerPh = inner.getAttribute && inner.getAttribute('placeholder');
      if (innerPh) return innerPh;
    }
    return '';
  }

  /**
   * 扫描组件日期选择器（ant-picker / el-date-editor）。
   * 本迭代不写值，只在报告里标「需手动」。
   */
  function collectManualDatePickers() {
    var out = [];
    var seen = [];
    var nodes = [];
    try {
      nodes = document.querySelectorAll('.ant-picker, .el-date-editor');
    } catch (e) {
      nodes = [];
    }
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!el || seen.indexOf(el) !== -1) continue;
      seen.push(el);
      if (!isVisibleForManual(el)) continue;
      var label = manualLabelFor(el) || '日期选择器';
      var key = el.id || (el.getAttribute && el.getAttribute('name')) || 'manual_date_' + i;
      out.push({ key: key, label: label });
    }
    return out;
  }

  /* -------------------------------------------------------------- 填充 */

  function buildValueMap(resume) {
    var map = {};
    if (!resume || !window.JC || !window.JC.resolveValue) return map;
    var keys =
      typeof window.JC.getFieldKeys === 'function' ? window.JC.getFieldKeys(resume) : window.JC.FIELD_KEYS || [];
    for (var i = 0; i < keys.length; i++) {
      map[keys[i]] = window.JC.resolveValue(resume, keys[i]);
    }
    return map;
  }

  function buildFieldLabels(resume) {
    var labels = {};
    if (!resume || !window.JC) return labels;
    var keys =
      typeof window.JC.getFieldKeys === 'function' ? window.JC.getFieldKeys(resume) : window.JC.FIELD_KEYS || [];
    for (var i = 0; i < keys.length; i++) {
      labels[keys[i]] =
        typeof window.JC.labelFor === 'function'
          ? window.JC.labelFor(resume, keys[i])
          : (window.JC.FIELD_LABELS && window.JC.FIELD_LABELS[keys[i]]) || keys[i];
    }
    return labels;
  }

  function runFill(resume, rules, url, options) {
    if (!window.JC || typeof window.JC.buildFillPlan !== 'function') {
      return { ok: false, error: '识别引擎未加载，请重新加载插件', filled: 0, filledLabels: [], missing: [], notFound: [] };
    }
    var opts = options && typeof options === 'object' ? options : {};
    var dryRun = opts.dryRun === true;

    var collected = collectFillables();
    var manualItems = collectManualDatePickers();
    var valueMap = buildValueMap(resume);
    var fieldKeys =
      typeof window.JC.getFieldKeys === 'function' ? window.JC.getFieldKeys(resume) : window.JC.FIELD_KEYS || [];
    var plan = window.JC.buildFillPlan(collected.descriptors, valueMap, {
      minConfidence: 0.5,
      fieldKeys: fieldKeys,
      fieldLabels: buildFieldLabels(resume),
      rules: Array.isArray(rules) ? rules : [],
      url: typeof url === 'string' && url ? url : location.href,
      sections: resume && resume.sections ? resume.sections : null
    });

    // 预览确认时被用户取消勾选的 key：正式填充前从计划里剔除（值仍由引擎算，不来自预览表）
    var assignments = plan.assignments;
    if (typeof window.JC.filterAssignments === 'function') {
      assignments = window.JC.filterAssignments(assignments, opts.excludeKeys);
    }

    // 迭代 7：干跑（填充前预览）——只回计划，绝不写值 / 高亮 / 弹 toast
    if (dryRun) {
      var shadowScannedDry = 0;
      for (var sd = 0; sd < collected.fillables.length; sd++) {
        if (collected.fillables[sd] && collected.fillables[sd].inShadow) shadowScannedDry++;
      }
      var plannedItems = [];
      for (var p = 0; p < assignments.length; p++) {
        var pa = assignments[p];
        var planned = { key: pa.key, label: pa.label, value: pa.value };
        var pf = collected.fillables[pa.index];
        if (pf && pf.inShadow) planned.shadow = true;
        plannedItems.push(planned);
      }
      return {
        ok: true,
        dryRun: true,
        filled: 0,
        filledLabels: [],
        filledKeys: [],
        filledItems: plannedItems,
        missing: plan.missing.map(function (m) { return m.label; }),
        missingItems: plan.missing.map(function (m) { return { key: m.key, label: m.label }; }),
        notFound: plan.notFound.map(function (m) { return m.label; }),
        unmatchedItems: plan.notFound.map(function (m) { return { key: m.key, label: m.label, value: valueMap[m.key] || '' }; }),
        manualItems: manualItems,
        manual: manualItems.map(function (m) { return m.label; }),
        failures: [],
        scanned: collected.descriptors.length,
        matched: assignments.length + plan.missing.length,
        ruleHits: [],
        frameUrl: location.href,
        shadowFields: 0,
        shadowScanned: shadowScannedDry,
        viaShadow: false,
        sectionNotFilled: plan.sectionNotFilled || []
      };
    }

    var filledLabels = [];
    var filledKeys = [];
    var filledItems = [];
    var ruleHits = [];
    var failures = [];
    var shadowFields = 0;
    var shadowScanned = 0;
    var presentMissing = [];
    var widgetQueue = [];

    for (var s = 0; s < collected.fillables.length; s++) {
      if (collected.fillables[s] && collected.fillables[s].inShadow) shadowScanned++;
    }

    for (var i = 0; i < assignments.length; i++) {
      var a = assignments[i];
      var fillable = collected.fillables[a.index];
      if (!fillable) continue;
      var desc = collected.descriptors[a.index];

      // 组件日期选择器：本迭代不填，报告标「需手动」，绝不写值
      if (window.JC && typeof window.JC.isComponentDatePicker === 'function' && window.JC.isComponentDatePicker(desc)) {
        manualItems.push({ key: a.key, label: a.label });
        continue;
      }

      // 经历 end = 至今（present）：不写值，进待填
      if (window.JC && typeof window.JC.isPresentDate === 'function' && window.JC.isPresentDate(a.value)) {
        presentMissing.push({ key: a.key, label: a.label });
        continue;
      }

      // 迭代 9B：组件下拉交给 widget-driver 异步驱动（交互只发生在 widget-driver.js）
      if (fillable.widget) {
        widgetQueue.push({ a: a, fillable: fillable });
        continue;
      }

      // 收集 → 写入之间页面可能重渲染，按 path 重新定位而不是用旧引用
      var el = resolveFillable(fillable);
      if (!el) {
        failures.push(a.label);
        continue;
      }
      try {
        if ((el.tagName || '').toUpperCase() === 'SELECT') {
          if (!setSelectValue(el, a.value)) {
            failures.push(a.label);
            continue;
          }
        } else {
          var elType = (fillable.type || (el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
          if (window.JC && typeof window.JC.formatDateForNative === 'function' && (elType === 'month' || elType === 'date')) {
            setNativeValue(el, window.JC.formatDateForNative(elType, a.value));
          } else if (
            window.JC &&
            typeof window.JC.isDateFormatPlaceholder === 'function' &&
            window.JC.isDateFormatPlaceholder(desc && desc.placeholder)
          ) {
            setNativeValue(el, window.JC.formatDateFor(desc.placeholder, a.value));
          } else {
            setNativeValue(el, a.value);
          }
        }
        highlight(el);
        filledLabels.push(a.label);
        var item = { key: a.key, label: a.label, value: a.value };
        if (fillable.inShadow) {
          item.shadow = true;
          shadowFields++;
        }
        filledItems.push(item);
        if (filledKeys.indexOf(a.key) === -1) filledKeys.push(a.key);
        if (a.ruleId && ruleHits.indexOf(a.ruleId) === -1) ruleHits.push(a.ruleId);
      } catch (e) {
        failures.push(a.label);
      }
    }

    function recordFilled(a, fillable, el) {
      highlight(el);
      filledLabels.push(a.label);
      var item = { key: a.key, label: a.label, value: a.value };
      if (fillable.widget) item.widget = fillable.widget.kind;
      filledItems.push(item);
      if (filledKeys.indexOf(a.key) === -1) filledKeys.push(a.key);
      if (a.ruleId && ruleHits.indexOf(a.ruleId) === -1) ruleHits.push(a.ruleId);
    }

    if (!widgetQueue.length) return finalizeFill();

    // 组件下拉逐个串行驱动：同一时刻页面上最多一个由我们打开的弹层
    var chain = Promise.resolve();
    widgetQueue.forEach(function (job) {
      chain = chain.then(function () {
        var root = job.fillable.el;
        if (!root || !root.isConnected) {
          failures.push(job.a.label);
          return null;
        }
        return window.JC.driveWidget(root, job.fillable.widget, job.a.value).then(
          function (res) {
            if (res && res.ok) recordFilled(job.a, job.fillable, root);
            else failures.push(job.a.label);
          },
          function () {
            failures.push(job.a.label);
          }
        );
      });
    });
    return chain.then(finalizeFill);

    function finalizeFill() {
    var missing = presentMissing
      .map(function (m) { return m.label; })
      .concat(plan.missing.map(function (m) { return m.label; }));
    var notFound = plan.notFound.map(function (m) { return m.label; });

    // 迭代 3：报告三区块直接用这三个带 key 的结构，popup 不再靠 label 反查
    var missingItems = presentMissing.concat(
      plan.missing.map(function (m) { return { key: m.key, label: m.label }; })
    );
    var unmatchedItems = plan.notFound.map(function (m) {
      return { key: m.key, label: m.label, value: valueMap[m.key] || '' };
    });

    var summary = filledLabels.length
      ? '已填 ' + filledLabels.length + ' 项：' + filledLabels.join('、')
      : '没有在该页面找到可填字段';
    var detailParts = [];
    if (missing.length) detailParts.push('简历缺少：' + missing.join('、'));
    if (notFound.length) detailParts.push('页面没有：' + notFound.join('、'));
    if (failures.length) detailParts.push('填充失败：' + failures.join('、'));
    if (Array.isArray(plan.sectionNotFilled) && plan.sectionNotFilled.length) {
      for (var sn = 0; sn < plan.sectionNotFilled.length; sn++) {
        if (plan.sectionNotFilled[sn] && plan.sectionNotFilled[sn].message) {
          detailParts.push(plan.sectionNotFilled[sn].message);
        }
      }
    }

    // 多 frame 下每个 iframe 都弹一条会糊满页面，只在本 frame 真的填了东西时提示
    if (filledLabels.length) showToast(summary, detailParts.join('；'));

    return {
      ok: true,
      filled: filledLabels.length,
      filledLabels: filledLabels,
      filledKeys: filledKeys,
      filledItems: filledItems,
      missing: missing,
      missingItems: missingItems,
      notFound: notFound,
      unmatchedItems: unmatchedItems,
      manualItems: manualItems,
      manual: manualItems.map(function (m) { return m.label; }),
      failures: failures,
      scanned: collected.descriptors.length,
      matched: assignments.length + plan.missing.length,
      ruleHits: ruleHits,
      // 迭代 5：多 frame / shadow 的元信息
      frameUrl: location.href,
      shadowFields: shadowFields,
      shadowScanned: shadowScanned,
      viaShadow: shadowFields > 0,
      sectionNotFilled: plan.sectionNotFilled || []
    };
    }
  }

  /* ---------------------------------------------------------- 增量补填（迭代 3） */

  /**
   * 只填一个输入框：报告里「待填」那行点了「补填」走这里。
   * 刻意只调 setNativeValue / setSelectValue —— 不点按钮、不调用表单的提交方法，
   * 页面上有没有「提交」按钮都与本函数无关。
   */
  function runFillOne(message) {
    var key = message && typeof message.key === 'string' ? message.key : '';
    var value = message && typeof message.value === 'string' ? message.value : '';
    if (!key) return { ok: false, error: '缺少字段 key', filled: 0, submitted: false };
    if (!value) return { ok: false, error: '补填的值是空的', filled: 0, submitted: false };

    var el = null;
    if (message.selector) {
      try {
        if (window.JC && typeof window.JC.isShadowPath === 'function' && window.JC.isShadowPath(message.selector)) {
          el = window.JC.resolvePath(document, message.selector);
        } else {
          el = document.querySelector(message.selector);
        }
      } catch (e) {
        void e;
        el = null;
      }
    }

    if (!el) {
      if (!window.JC || typeof window.JC.buildFillPlan !== 'function') {
        return { ok: false, error: '识别引擎未加载，请刷新页面后重试', filled: 0, submitted: false };
      }
      var collected = collectFillables();
      var valueMap = {};
      valueMap[key] = value;
      var labels = {};
      if (message.label) labels[key] = message.label;
      var plan = window.JC.buildFillPlan(collected.descriptors, valueMap, {
        minConfidence: 0.5,
        fieldKeys: [key],
        fieldLabels: labels,
        rules: Array.isArray(message.rules) ? message.rules : [],
        url: location.href
      });
      if (plan.assignments.length) {
        var oneFillable = collected.fillables[plan.assignments[0].index];
        if (oneFillable && oneFillable.widget) {
          return { ok: false, error: '组件下拉请用「一键填充」', filled: 0, submitted: false };
        }
        el = resolveFillable(oneFillable);
      }
    }

    if (!el) return { ok: false, error: '页面上找不到这个字段', filled: 0, submitted: false };

    try {
      if ((el.tagName || '').toUpperCase() === 'SELECT') {
        if (!setSelectValue(el, value)) {
          return { ok: false, error: '下拉框里没有这个选项', filled: 0, submitted: false };
        }
      } else {
        setNativeValue(el, value);
      }
      highlight(el);
      showToast('已补填 1 项：' + (message.label || key), '只填了值，没有提交表单。');
      return { ok: true, filled: 1, key: key, value: value, submitted: false };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e), filled: 0, submitted: false };
    }
  }

  /**
   * 学习流扫描：走 collectDeep，因此 iframe 里的 content script 也能把 Shadow DOM
   * 内的字段列出来。selector 直接用 path（可能含 HOST_SEP），保证后续 JC_FILL_ONE
   * 能按 shadow 路径回定位。
   */
  function scanEntries() {
    var out = [];
    if (!window.JC) return out;

    if (typeof window.JC.collectDeep !== 'function') {
      // 降级：没有 shadow 模块时退回迭代 2 的普通扫描
      return typeof window.JC.collectFields === 'function'
        ? window.JC.collectFields(document, { isVisible: isVisible })
        : out;
    }

    var deep = window.JC.collectDeep(document, { isVisible: isVisible });
    for (var i = 0; i < deep.length; i++) {
      var found = deep[i];
      if (!found || !found.el) continue;
      var entry = null;
      if (typeof window.JC.entryForElement === 'function') {
        entry = window.JC.entryForElement(found.el, i);
      }
      if (!entry) {
        var tag = (found.el.tagName || '').toLowerCase();
        entry = {
          index: i,
          tag: tag,
          type: found.type || tag,
          label: '',
          attrs: {},
          selector: found.path || '',
          suggestedKey: '',
          suggestedBy: ''
        };
      }
      // 展示用题干优先用真实 <label> 文案：learner 的 stub 取不到 label[for]，
      // 会退成 name/id 原始属性（如 job_application[questions][why]），不适合直接展示
      var visibleLabel = labelTextFor(found.el);
      if (visibleLabel) entry.label = visibleLabel;
      entry.selector = found.path || entry.selector || '';
      entry.path = entry.selector;
      entry.inShadow = found.inShadow === true;
      entry.frameUrl = location.href;
      out.push(entry);
    }
    return out;
  }

  /* -------------------------------------------------------------- 消息 */

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    if (!message || !message.type) return undefined;

    if (message.type === 'JC_PING') {
      var probe = collectFillables();
      sendResponse({ ok: true, ready: true, scanned: probe.descriptors.length });
      return undefined;
    }

    if (message.type === 'JC_SCAN_FIELDS') {
      try {
        if (!window.JC) {
          sendResponse({
            ok: false,
            error: '学习模块未加载，请刷新页面后重试',
            url: location.href,
            frameUrl: location.href,
            entries: []
          });
          return undefined;
        }
        sendResponse({
          ok: true,
          url: location.href,
          frameUrl: location.href,
          entries: scanEntries()
        });
      } catch (e) {
        sendResponse({
          ok: false,
          error: String((e && e.message) || e),
          url: location.href,
          frameUrl: location.href,
          entries: []
        });
      }
      return undefined;
    }

    if (message.type === 'JC_FILL_ONE') {
      try {
        sendResponse(runFillOne(message));
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e), filled: 0, submitted: false });
      }
      return undefined;
    }

    if (message.type === 'JC_FILL') {
      try {
        var outcome = runFill(message.resume, message.rules, message.url, {
          dryRun: message.dryRun === true,
          excludeKeys: Array.isArray(message.excludeKeys) ? message.excludeKeys : []
        });
        if (outcome && typeof outcome.then === 'function') {
          // 迭代 9B：有组件下拉时异步应答
          outcome.then(sendResponse, function (err) {
            sendResponse({ ok: false, error: String((err && err.message) || err), filled: 0, filledLabels: [], missing: [], notFound: [] });
          });
          return true;
        }
        sendResponse(outcome);
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e), filled: 0, filledLabels: [], missing: [], notFound: [] });
      }
      return undefined;
    }

    return undefined;
  });
})();
