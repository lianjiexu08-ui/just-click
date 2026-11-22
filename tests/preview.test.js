'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../src/lib/report.js');
const preview = require('../src/lib/preview.js');
const settings = require('../src/lib/settings.js');

const CONTENT_SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'content.js'), 'utf8');

test('preview：buildPreviewRows 默认全勾选、同 key 去重、值截断', () => {
  const rows = preview.buildPreviewRows([
    { key: 'email', label: '邮箱', value: 'a@b.com' },
    { key: 'email', label: '邮箱', value: 'dup@b.com' },
    { key: 'summary', label: '经历摘要', value: '这是一段非常非常非常非常非常非常长的经历摘要文本，超过了二十个字', shadow: true },
    'garbage'
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].key, 'email');
  assert.equal(rows[0].checked, true);
  assert.equal(rows[0].display, 'a@b.com');
  assert.equal(rows[1].shadow, true);
  assert.equal(rows[1].truncated, true);
  assert.ok(rows[1].display.endsWith('…'));
});

test('preview：excludedKeysFromRows 只收取消勾选的 key', () => {
  const keys = preview.excludedKeysFromRows([
    { key: 'a', checked: true },
    { key: 'b', checked: false },
    { key: 'c', checked: false },
    { key: '', checked: false },
    null
  ]);
  assert.deepEqual(keys, ['b', 'c']);
});

test('preview：filterAssignments 剔除 excludeKeys，不改入参', () => {
  const plan = [
    { key: 'a', value: '1' },
    { key: 'b', value: '2' },
    { key: 'c', value: '3' }
  ];
  const out = preview.filterAssignments(plan, ['b']);
  assert.deepEqual(out.map(a => a.key), ['a', 'c']);
  assert.equal(plan.length, 3);
  assert.deepEqual(preview.filterAssignments(plan, null), plan);
});

test('preview（红线静态断言）：content 的干跑分支在任何写值之前 return，且分支内不写值', () => {
  const dryIdx = CONTENT_SRC.indexOf('if (dryRun) {');
  assert.ok(dryIdx > 0, 'content.js 缺少 dryRun 分支');
  const writeIdx = CONTENT_SRC.indexOf('setNativeValue(el, a.value)');
  assert.ok(writeIdx > 0, 'content.js 缺少写值调用');
  assert.ok(dryIdx < writeIdx, '干跑分支必须先于写值循环');

  // 干跑分支内部不允许出现任何写值 / 高亮 / toast 调用
  const blockEnd = CONTENT_SRC.indexOf('var filledLabels = [];', dryIdx);
  const block = CONTENT_SRC.slice(dryIdx, blockEnd);
  for (const forbidden of ['setNativeValue', 'setSelectValue', 'highlight(', 'showToast(']) {
    assert.ok(!block.includes(forbidden), `干跑分支里禁止出现 ${forbidden}`);
  }
  assert.ok(block.includes('dryRun: true'), '干跑响应必须带 dryRun 标记');
});

test('preview（红线静态断言）：excludeKeys 只过滤计划，不作为填充值来源', () => {
  assert.ok(CONTENT_SRC.includes('filterAssignments'), 'content.js 必须用 filterAssignments 过滤计划');
  // 值必须来自引擎 plan.assignments，而不是 message 里的任何字段
  assert.ok(!/message\.values|message\.plan\b/.test(CONTENT_SRC), 'content.js 不得接受外部传入的填充计划/值表');
});

test('settings：normalizeSettings 默认关、只吃布尔、丢未知 key', () => {
  assert.deepEqual(settings.normalizeSettings(null), { previewBeforeFill: false });
  assert.deepEqual(settings.normalizeSettings({ previewBeforeFill: true }), { previewBeforeFill: true });
  assert.deepEqual(settings.normalizeSettings({ previewBeforeFill: 'yes', hacker: true }), {
    previewBeforeFill: false
  });
});
