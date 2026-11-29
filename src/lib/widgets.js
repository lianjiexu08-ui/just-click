/**
 * JustClick — 组件库下拉适配器（迭代 9B）
 *
 * 国内网申的下拉几乎都是 Ant Design / Element 组件：DOM 是 div，弹层挂到 body。
 * 这里只放「纯数据」适配器 + 纯函数：
 *   - ADAPTERS：每个组件库一条 {kind, rootSelector, triggerSelector, searchInputSelector,
 *     dropdownSelector, optionSelector, selectedTextSelector}，以后加 Moka / 北森 / 飞书只加数据；
 *   - detectWidget(desc)：按描述符的 class 链判断组件类型，返回适配器或 null；
 *   - isSafeInteractionTarget(el, widgetRoot, openedDropdown)：交互白名单守卫，
 *     widget-driver.js 派发任何事件前都必须先过这一关。
 *
 * 真正的交互只允许出现在 src/content/widget-driver.js。本文件不碰 DOM 事件。
 * UMD 双模导出，禁止 ES module 语法。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.JC = root.JC || {};
    for (var k in api) {
      if (Object.prototype.hasOwnProperty.call(api, k)) root.JC[k] = api[k];
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * 适配器（纯数据）。选择器对照各组件库官方 DOM 手写：
   *   antd v3：.ant-select > .ant-select-selection；弹层 .ant-select-dropdown > li.ant-select-dropdown-menu-item
   *   antd v4/v5：.ant-select > .ant-select-selector；弹层 .ant-select-dropdown > .ant-select-item-option
   *   Element UI 2：.el-select > .el-input > input.el-input__inner（选中值回写在 input.value）
   *   Element Plus：.el-select > .el-select__wrapper；选中值在 .el-select__placeholder（非 is-transparent）
   * 选项选择器排除禁用项。
   */
  var ADAPTERS = [
    {
      kind: 'antd-v3',
      rootSelector: '.ant-select',
      triggerSelector: '.ant-select-selection',
      searchInputSelector: 'input.ant-select-search__field',
      dropdownSelector: '.ant-select-dropdown',
      optionSelector: 'li.ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled)',
      selectedTextSelector: '.ant-select-selection-selected-value'
    },
    {
      kind: 'antd-v4',
      rootSelector: '.ant-select',
      triggerSelector: '.ant-select-selector',
      searchInputSelector: 'input.ant-select-selection-search-input',
      dropdownSelector: '.ant-select-dropdown',
      optionSelector: '.ant-select-item-option:not(.ant-select-item-option-disabled)',
      selectedTextSelector: '.ant-select-selection-item'
    },
    {
      kind: 'element-ui-2',
      rootSelector: '.el-select',
      triggerSelector: '.el-input',
      searchInputSelector: 'input.el-input__inner',
      dropdownSelector: '.el-select-dropdown',
      optionSelector: '.el-select-dropdown__item:not(.is-disabled)',
      selectedTextSelector: 'input.el-input__inner'
    },
    {
      kind: 'element-plus',
      rootSelector: '.el-select',
      triggerSelector: '.el-select__wrapper',
      searchInputSelector: 'input.el-select__input',
      dropdownSelector: '.el-select-dropdown',
      optionSelector: '.el-select-dropdown__item:not(.is-disabled)',
      selectedTextSelector: '.el-select__placeholder:not(.is-transparent)'
    }
  ];

  /** 所有适配器根选择器的并集：content 用它找组件根、并跳过组件内部的原生 input */
  var WIDGET_ROOT_SELECTOR = (function () {
    var seen = [];
    for (var i = 0; i < ADAPTERS.length; i++) {
      if (seen.indexOf(ADAPTERS[i].rootSelector) === -1) seen.push(ADAPTERS[i].rootSelector);
    }
    return seen.join(', ');
  })();

  /**
   * 不归本迭代处理的「长得像 select」的组件：级联、树选择、日期、多选、禁用。
   * 命中任一 token 就不识别，交给原有路径（或报告「需手动」）。
   */
  var EXCLUDED_TOKENS = [
    'ant-cascader', 'ant-tree-select', 'ant-picker', 'ant-select-multiple', 'ant-select-disabled',
    'ant-select-selection--multiple',
    'el-cascader', 'el-date-editor', 'el-tree-select', 'el-select--multiple', 'is-disabled'
  ];

  function tokensOf() {
    var out = [];
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v !== 'string' || !v) continue;
      var parts = v.toLowerCase().split(/\s+/);
      for (var p = 0; p < parts.length; p++) {
        if (parts[p]) out.push(parts[p]);
      }
    }
    return out;
  }

  function has(tokens, token) {
    return tokens.indexOf(token) !== -1;
  }

  function adapterByKind(kind) {
    for (var i = 0; i < ADAPTERS.length; i++) {
      if (ADAPTERS[i].kind === kind) return ADAPTERS[i];
    }
    return null;
  }

  /**
   * 按 class 链判断组件类型。
   * desc.className：组件根自身 class；desc.widgetClass：根内部子孙的 class（区分版本用）；
   * desc.containerClass：自身 + 祖先 class（兜底）。
   * @returns {object|null} 适配器
   */
  function detectWidget(desc) {
    if (!desc || typeof desc !== 'object') return null;
    var own = tokensOf(desc.className);
    var inner = tokensOf(desc.widgetClass);
    var all = own.concat(inner);
    for (var e = 0; e < EXCLUDED_TOKENS.length; e++) {
      if (has(own, EXCLUDED_TOKENS[e])) return null;
    }
    if (has(inner, 'ant-select-selection--multiple')) return null;

    if (has(own, 'ant-select')) {
      // v4/v5 标志：.ant-select-selector 子节点或 single/show-search 修饰类
      if (has(all, 'ant-select-selector') || has(own, 'ant-select-single')) return adapterByKind('antd-v4');
      // v3 标志：.ant-select-selection 子节点或 enabled 修饰类
      if (has(all, 'ant-select-selection') || has(own, 'ant-select-enabled')) return adapterByKind('antd-v3');
      return null;
    }
    if (has(own, 'el-select')) {
      if (has(all, 'el-select__wrapper')) return adapterByKind('element-plus');
      if (has(all, 'el-input') || has(all, 'el-input__inner')) return adapterByKind('element-ui-2');
      return null;
    }
    return null;
  }

  /**
   * 组件根的 class 里去掉组件库自身的样式类（ant-* / el-* / css-*，以及 is-* 状态类），
   * 只留站点自己的语义 class 参与字段打分。否则 antd 的 ant-select-show-search
   * 会命中全局拒绝词 search，可搜索的学校下拉整段被跳过。
   */
  function semanticClassName(className) {
    var tokens = tokensOf(className);
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      if (/^(ant-|el-|css-|is-)/.test(tokens[i])) continue;
      out.push(tokens[i]);
    }
    return out.join(' ');
  }

  /* ---------------------------------------------------------- 交互守卫 */

  function tagOf(el) {
    return el && typeof el.tagName === 'string' ? el.tagName.toLowerCase() : '';
  }

  function attrOf(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    var v = el.getAttribute(name);
    return v === undefined ? null : v;
  }

  function contains(container, el) {
    if (!container || !el) return false;
    if (container === el) return true;
    return typeof container.contains === 'function' ? container.contains(el) === true : false;
  }

  /** 单个节点本身是否是「绝不能碰」的元素 */
  function isForbiddenNode(el) {
    var tag = tagOf(el);
    if (tag === 'form') return true;
    if (tag === 'button') {
      // button 缺省 type 就是 submit
      var btnType = String(attrOf(el, 'type') || 'submit').toLowerCase();
      return btnType === 'submit';
    }
    if (tag === 'input') {
      var type = String(attrOf(el, 'type') || '').toLowerCase();
      return type === 'submit' || type === 'image';
    }
    if (tag === 'a') {
      var href = attrOf(el, 'href');
      return href !== null && href !== undefined;
    }
    return false;
  }

  /**
   * 交互白名单：
   *   1. el 必须在已识别的组件根 widgetRoot 里，或在它刚打开的弹层 openedDropdown 里；
   *   2. el 自身及其到边界为止的祖先都不能是 form / 提交按钮 / input[type=submit|image] / a[href]
   *      （点在提交按钮的子节点上会冒泡成提交）；
   *   3. 组件根 / 弹层本身也不能是 form 或提交控件。
   */
  function isSafeInteractionTarget(el, widgetRoot, openedDropdown) {
    if (!el || !widgetRoot) return false;
    if (isForbiddenNode(widgetRoot)) return false;
    if (openedDropdown && isForbiddenNode(openedDropdown)) return false;

    var boundary = null;
    if (contains(widgetRoot, el)) boundary = widgetRoot;
    else if (openedDropdown && contains(openedDropdown, el)) boundary = openedDropdown;
    if (!boundary) return false;

    var node = el;
    var hops = 0;
    while (node && hops < 64) {
      if (isForbiddenNode(node)) return false;
      if (node === boundary) return true;
      node = node.parentElement || null;
      hops++;
    }
    // 走不到边界（结构异常）一律拒绝
    return false;
  }

  return {
    WIDGET_ADAPTERS: ADAPTERS,
    WIDGET_ROOT_SELECTOR: WIDGET_ROOT_SELECTOR,
    detectWidget: detectWidget,
    semanticClassName: semanticClassName,
    isSafeInteractionTarget: isSafeInteractionTarget
  };
});
