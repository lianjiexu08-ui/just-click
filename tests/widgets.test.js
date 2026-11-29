/**
 * 迭代 9B：组件库下拉适配器（lib/widgets.js）+ 交互红线静态断言。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const W = require('../src/lib/widgets.js');

const SRC = path.join(__dirname, '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

/* ------------------------------------------------------------ 适配器数据 */

test('widgets：四类适配器都是纯数据且字段齐全', () => {
  const kinds = W.WIDGET_ADAPTERS.map((a) => a.kind);
  assert.deepEqual(kinds, ['antd-v3', 'antd-v4', 'element-ui-2', 'element-plus']);
  const fields = ['kind', 'rootSelector', 'triggerSelector', 'searchInputSelector', 'dropdownSelector', 'optionSelector', 'selectedTextSelector'];
  for (const a of W.WIDGET_ADAPTERS) {
    assert.deepEqual(Object.keys(a).sort(), fields.slice().sort(), `${a.kind} 字段不对`);
    for (const f of fields) assert.equal(typeof a[f], 'string', `${a.kind}.${f} 必须是字符串`);
  }
  assert.ok(JSON.parse(JSON.stringify(W.WIDGET_ADAPTERS)), '可 JSON 序列化');
  assert.equal(W.WIDGET_ROOT_SELECTOR, '.ant-select, .el-select');
});

/* ------------------------------------------------------------ detectWidget */

test('detectWidget：antd v4/v5（.ant-select-selector / ant-select-single）', () => {
  assert.equal(W.detectWidget({ className: 'ant-select ant-select-single ant-select-show-arrow', widgetClass: 'ant-select-selector ant-select-selection-item' }).kind, 'antd-v4');
  assert.equal(W.detectWidget({ className: 'ant-select ant-select-outlined css-dev-only-abc', widgetClass: 'ant-select-selector' }).kind, 'antd-v4');
});

test('detectWidget：antd v3（.ant-select-selection / ant-select-enabled）', () => {
  assert.equal(W.detectWidget({ className: 'ant-select ant-select-enabled', widgetClass: 'ant-select-selection ant-select-selection--single' }).kind, 'antd-v3');
  assert.equal(W.detectWidget({ className: 'ant-select ant-select-enabled' }).kind, 'antd-v3');
});

test('detectWidget：Element UI 2 与 Element Plus', () => {
  assert.equal(W.detectWidget({ className: 'el-select', widgetClass: 'el-input el-input--suffix el-input__inner' }).kind, 'element-ui-2');
  assert.equal(W.detectWidget({ className: 'el-select el-select--default', widgetClass: 'el-select__wrapper el-select__selection el-select__input' }).kind, 'element-plus');
});

test('detectWidget：级联 / 树选择 / 日期 / 多选 / 禁用 不识别', () => {
  assert.equal(W.detectWidget({ className: 'ant-select ant-cascader ant-select-single', widgetClass: 'ant-select-selector' }), null);
  assert.equal(W.detectWidget({ className: 'ant-select ant-tree-select ant-select-single' }), null);
  assert.equal(W.detectWidget({ className: 'ant-select ant-select-multiple', widgetClass: 'ant-select-selector' }), null);
  assert.equal(W.detectWidget({ className: 'ant-select ant-select-single ant-select-disabled' }), null);
  assert.equal(W.detectWidget({ className: 'ant-picker' }), null);
  assert.equal(W.detectWidget({ className: 'el-date-editor el-input' }), null);
  assert.equal(W.detectWidget({ className: 'el-cascader', widgetClass: 'el-input' }), null);
});

test('detectWidget：普通 class / 前缀相似的 class / 非法输入 不误判', () => {
  assert.equal(W.detectWidget({ className: 'form-select', widgetClass: 'el-input' }), null);
  assert.equal(W.detectWidget({ className: 'ant-select-dropdown' }), null, '弹层本身不是组件根');
  assert.equal(W.detectWidget({ className: 'my-ant-select' }), null);
  assert.equal(W.detectWidget({ className: 'ant-select' }), null, '缺版本标志时保守放弃');
  assert.equal(W.detectWidget(null), null);
  assert.equal(W.detectWidget('ant-select'), null);
});

test('semanticClassName：去掉组件库样式类，只留站点语义 class', () => {
  assert.equal(W.semanticClassName('ant-select ant-select-single ant-select-show-search css-dev-only-x school-field'), 'school-field');
  assert.equal(W.semanticClassName('el-select is-focus edu-degree'), 'edu-degree');
  assert.equal(W.semanticClassName(''), '');
  assert.equal(W.semanticClassName(undefined), '');
});

/* ------------------------------------------------------------ isSafeInteractionTarget */

/** 最小 DOM 桩：tagName / getAttribute / parentElement / contains */
function node(tag, attrs, parent) {
  const n = {
    tagName: tag.toUpperCase(),
    attrs: attrs || {},
    parentElement: parent || null,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    contains(other) {
      for (let cur = other; cur; cur = cur.parentElement) if (cur === this) return true;
      return false;
    }
  };
  return n;
}

function fixture() {
  const body = node('body');
  const form = node('form', {}, body);
  const root = node('div', { class: 'ant-select' }, form);
  const selector = node('div', { class: 'ant-select-selector' }, root);
  const input = node('input', { type: 'search' }, selector);
  const submit = node('button', { type: 'submit' }, form);
  const dropdownWrap = node('div', {}, body);
  const dropdown = node('div', { class: 'ant-select-dropdown' }, dropdownWrap);
  const option = node('div', { class: 'ant-select-item-option' }, dropdown);
  const optionText = node('span', {}, option);
  return { body, form, root, selector, input, submit, dropdown, option, optionText };
}

test('isSafeInteractionTarget：组件根内的 trigger / input 允许，根本身允许', () => {
  const f = fixture();
  assert.equal(W.isSafeInteractionTarget(f.selector, f.root, null), true);
  assert.equal(W.isSafeInteractionTarget(f.input, f.root, null), true);
  assert.equal(W.isSafeInteractionTarget(f.root, f.root, null), true);
});

test('isSafeInteractionTarget：刚打开的弹层（挂 body）里的选项允许', () => {
  const f = fixture();
  assert.equal(W.isSafeInteractionTarget(f.option, f.root, f.dropdown), true);
  assert.equal(W.isSafeInteractionTarget(f.optionText, f.root, f.dropdown), true);
  assert.equal(W.isSafeInteractionTarget(f.option, f.root, null), false, '没有打开的弹层就不能碰弹层里的元素');
});

test('isSafeInteractionTarget：组件外的元素（body / 别处 / 提交按钮）拒绝', () => {
  const f = fixture();
  assert.equal(W.isSafeInteractionTarget(f.body, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(f.submit, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(f.form, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(null, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(f.input, null, null), false, '必须有已识别的组件根');
});

test('isSafeInteractionTarget：组件/弹层内部的提交按钮、image/submit input、a[href] 一律拒绝', () => {
  const f = fixture();
  const innerSubmit = node('button', {}, f.root); // 缺省 type = submit
  const innerSubmitIcon = node('span', {}, innerSubmit);
  const inputSubmit = node('input', { type: 'submit' }, f.dropdown);
  const inputImage = node('input', { type: 'image' }, f.dropdown);
  const link = node('a', { href: '/apply' }, f.dropdown);
  const linkText = node('span', {}, link);
  const plainButton = node('button', { type: 'button' }, f.root);
  assert.equal(W.isSafeInteractionTarget(innerSubmit, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(innerSubmitIcon, f.root, f.dropdown), false, '点在提交按钮子节点上会冒泡成提交');
  assert.equal(W.isSafeInteractionTarget(inputSubmit, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(inputImage, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(link, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(linkText, f.root, f.dropdown), false);
  assert.equal(W.isSafeInteractionTarget(plainButton, f.root, f.dropdown), true, 'type=button 的普通按钮可以');
});

test('isSafeInteractionTarget：误识别成 form / 提交按钮的「组件根」或「弹层」整体拒绝', () => {
  const f = fixture();
  assert.equal(W.isSafeInteractionTarget(f.input, f.form, null), false);
  assert.equal(W.isSafeInteractionTarget(f.option, f.root, f.form), false);
  const fakeRoot = node('button', { type: 'submit' }, f.form);
  const child = node('span', {}, fakeRoot);
  assert.equal(W.isSafeInteractionTarget(child, fakeRoot, null), false);
});

/* ------------------------------------------------------------ 静态红线断言 */

const CONTENT_SCRIPT_FILES = JSON.parse(read('manifest.json')).content_scripts[0].js;

function allJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...allJsFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const INTERACTION_EVENT_RE = /new\s+(MouseEvent|PointerEvent|KeyboardEvent|TouchEvent)\s*\(|\binitMouseEvent\b|\bcreateEvent\s*\(|\.click\s*\(\s*\)/;

test('红线：content.js 仍不出现 .click() / .submit() / requestSubmit()', () => {
  const src = stripComments(read('content/content.js'));
  assert.ok(!/\.click\s*\(/.test(src), 'content.js 禁止 .click()');
  assert.ok(!/\.submit\s*\(/.test(src), 'content.js 禁止 .submit()');
  assert.ok(!/requestSubmit/.test(src), 'content.js 禁止 requestSubmit');
});

test('红线：content script 里只有 widget-driver.js 含交互事件派发代码（鼠标/键盘/指针/触摸）', () => {
  assert.ok(CONTENT_SCRIPT_FILES.includes('content/widget-driver.js'), 'manifest 必须注入 widget-driver.js');
  const offenders = [];
  for (const rel of CONTENT_SCRIPT_FILES) {
    const src = stripComments(read(rel));
    if (rel === 'content/widget-driver.js') {
      assert.ok(/new\s+MouseEvent\s*\(/.test(src), 'widget-driver.js 应通过合成 MouseEvent 交互');
      continue;
    }
    if (INTERACTION_EVENT_RE.test(src)) offenders.push(rel);
  }
  assert.deepEqual(offenders, [], '这些 content script 含交互事件派发代码：' + offenders.join(', '));
  // src/content 目录下新增文件也不能绕过
  for (const full of allJsFiles(path.join(SRC, 'content'))) {
    const rel = path.relative(SRC, full).split(path.sep).join('/');
    if (rel === 'content/widget-driver.js') continue;
    assert.ok(!INTERACTION_EVENT_RE.test(stripComments(fs.readFileSync(full, 'utf8'))), `${rel} 不得派发交互事件`);
  }
});

test('红线：src 全文没有 .submit() / requestSubmit 调用', () => {
  for (const full of allJsFiles(SRC)) {
    const src = stripComments(fs.readFileSync(full, 'utf8'));
    const rel = path.relative(SRC, full);
    assert.ok(!/\.submit\s*\(/.test(src), `${rel} 不得调用 .submit()`);
    assert.ok(!/requestSubmit\s*\(/.test(src), `${rel} 不得调用 requestSubmit()`);
  }
});

test('红线：widget-driver.js 只有一个 dispatchEvent 出口，且先过 isSafeInteractionTarget；不直接调元素点击', () => {
  const src = stripComments(read('content/widget-driver.js'));
  const dispatches = src.match(/\.dispatchEvent\s*\(/g) || [];
  assert.equal(dispatches.length, 1, '事件派发必须集中在 fire() 一处');
  const fireBody = src.slice(src.indexOf('function fire('), src.indexOf('.dispatchEvent('));
  assert.ok(/isSafeInteractionTarget\s*\(\s*target\s*,\s*ctx\.root\s*,\s*ctx\.dropdown\s*\)/.test(fireBody), 'fire() 派发前必须调用守卫');
  assert.ok(/return false/.test(fireBody), '守卫不通过必须直接返回');
  assert.ok(!/\.click\s*\(/.test(src), 'widget-driver.js 不得调用元素 .click()');
  assert.ok(!/\bsubmit\b/i.test(src), 'widget-driver.js 不得出现 submit');
});

test('红线：组件驱动只加脚本不加权限，加载顺序 widgets → widget-driver → content', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'scripting']);
  assert.deepEqual(manifest.host_permissions, ['http://*/*', 'https://*/*']);
  const js = manifest.content_scripts[0].js;
  const iSelect = js.indexOf('lib/select-match.js');
  const iWidgets = js.indexOf('lib/widgets.js');
  const iDriver = js.indexOf('content/widget-driver.js');
  const iContent = js.indexOf('content/content.js');
  assert.ok(iSelect !== -1 && iSelect < iDriver && iWidgets < iDriver && iDriver < iContent, js.join(' → '));
});
