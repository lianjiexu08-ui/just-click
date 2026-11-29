'use strict';

/**
 * 迭代 9 需求 4：日期字段格式化。
 *
 * - 文本型日期框按 placeholder 判断格式（YYYY-MM / YYYY/MM / YYYY.MM / YYYY年MM月）
 * - 原生 type=month / type=date 分别写 YYYY-MM / YYYY-MM-01
 * - present（至今）与非法值不写
 * - 组件日期选择器（ant-picker / el-date-editor）标「需手动」，报告里有 manual 区块
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const S = require('../src/lib/resume-schema.js');
const M = require('../src/lib/field-matcher.js');
const R = require('../src/lib/report.js');
const F = require('../src/lib/frames.js');

test('formatDateFor：YYYY-MM 原样输出', () => {
  assert.equal(S.formatDateFor('YYYY-MM', '2024-06'), '2024-06');
});

test('formatDateFor：YYYY/MM 用斜杠', () => {
  assert.equal(S.formatDateFor('YYYY/MM', '2024-06'), '2024/06');
});

test('formatDateFor：YYYY.MM 用点', () => {
  assert.equal(S.formatDateFor('YYYY.MM', '2024-06'), '2024.06');
});

test('formatDateFor：YYYY年MM月 用中文', () => {
  assert.equal(S.formatDateFor('YYYY年MM月', '2024-06'), '2024年06月');
});

test('formatDateFor：present（至今）返回空串，不写值', () => {
  assert.equal(S.formatDateFor('YYYY-MM', 'present'), '');
  assert.equal(S.formatDateFor('YYYY/MM', 'Present'), '');
  assert.equal(S.formatDateFor('YYYY年MM月', '  present  '), '');
});

test('formatDateFor：非法值返回空串', () => {
  assert.equal(S.formatDateFor('YYYY-MM', 'garbage'), '');
  assert.equal(S.formatDateFor('YYYY-MM', '2024-13'), '');
  assert.equal(S.formatDateFor('YYYY-MM', ''), '');
  assert.equal(S.formatDateFor('YYYY-MM', '2024/06'), '');
});

test('formatDateFor：placeholder 带前后缀也能识别格式', () => {
  assert.equal(S.formatDateFor('开始时间（YYYY-MM）', '2024-06'), '2024-06');
  assert.equal(S.formatDateFor('请选择（YYYY/MM）', '2024-06'), '2024/06');
});

test('formatDateForNative：month 写 YYYY-MM，date 写 YYYY-MM-01', () => {
  assert.equal(S.formatDateForNative('month', '2024-06'), '2024-06');
  assert.equal(S.formatDateForNative('date', '2024-06'), '2024-06-01');
  assert.equal(S.formatDateForNative('date', 'present'), '');
  assert.equal(S.formatDateForNative('date', 'bad'), '');
});

test('isPresentDate / isDateFormatPlaceholder 边界', () => {
  assert.equal(S.isPresentDate('present'), true);
  assert.equal(S.isPresentDate('Present'), true);
  assert.equal(S.isPresentDate('  PRESENT '), true);
  assert.equal(S.isPresentDate('2024-06'), false);
  assert.equal(S.isPresentDate(''), false);

  assert.equal(S.isDateFormatPlaceholder('YYYY-MM'), true);
  assert.equal(S.isDateFormatPlaceholder('YYYY/MM'), true);
  assert.equal(S.isDateFormatPlaceholder('YYYY.MM'), true);
  assert.equal(S.isDateFormatPlaceholder('YYYY年MM月'), true);
  assert.equal(S.isDateFormatPlaceholder('请输入姓名'), false);
  assert.equal(S.isDateFormatPlaceholder(''), false);
});

test('isComponentDatePicker：识别 ant-picker / el-date-editor', () => {
  assert.equal(M.isComponentDatePicker({ className: 'ant-picker-input', containerClass: 'ant-picker' }), true);
  assert.equal(M.isComponentDatePicker({ className: '', containerClass: 'foo ant-picker' }), true);
  assert.equal(M.isComponentDatePicker({ className: 'el-date-editor el-input__inner', containerClass: '' }), true);
  assert.equal(M.isComponentDatePicker({ className: 'ant-input', containerClass: 'ant-form-item' }), false);
  assert.equal(M.isComponentDatePicker(null), false);
  assert.equal(M.isComponentDatePicker({}), false);
});

test('报告：manual 条目进入「需手动」区块，不写值、不计入三区块', () => {
  const report = R.buildReportFromPlan(
    {
      assignments: [{ key: 'email', label: '邮箱', value: 'a@b.c' }],
      missing: [],
      notFound: [],
      manual: [{ key: 'manual_date_0', label: '开始时间' }]
    },
    {},
    { now: '2026-11-01T10:00:00.000Z' }
  );

  assert.equal(report.filled.length, 1);
  assert.equal(report.manual.length, 1);
  assert.equal(report.manual[0].label, '开始时间');
  assert.deepEqual(report.counts, { filled: 1, missing: 0, unmatched: 0 });
  assert.ok(!report.manual[0].value, '需手动条目不写值，不应带 value');
});

test('报告：manual 去重且文本导出含「需手动」区块', () => {
  const report = R.buildReportFromPlan(
    {
      assignments: [],
      missing: [],
      notFound: [],
      manual: [
        { key: 'start', label: '开始时间' },
        { key: 'start', label: '开始时间' }
      ]
    },
    {},
    { now: '2026-11-01T10:00:00.000Z' }
  );

  assert.equal(report.manual.length, 1, '同 key 需手动只保留一条');
  const text = R.reportToText(report);
  assert.match(text, /【需手动 1 项】/);
  assert.match(text, /- 开始时间/);
});

test('reportFromFillResult：manualItems 透传到报告', () => {
  const report = R.reportFromFillResult({
    filledItems: [],
    missingItems: [],
    unmatchedItems: [],
    manualItems: [{ key: 'manual_date_0', label: '结束时间' }]
  });
  assert.equal(report.manual.length, 1);
  assert.equal(report.manual[0].label, '结束时间');
});

test('mergeFrameResults：manualItems 合并去重，且计入 empty 判断', () => {
  const merged = F.mergeFrameResults([
    {
      frameId: 0,
      url: 'https://a.example.com/x',
      result: { ok: true, scanned: 0, filledItems: [], missingItems: [], unmatchedItems: [], manualItems: [{ key: 'start', label: '开始时间' }] }
    },
    {
      frameId: 1,
      url: 'https://b.example.com/y',
      result: { ok: true, scanned: 0, filledItems: [], missingItems: [], unmatchedItems: [], manualItems: [{ key: 'start', label: '开始时间' }] }
    }
  ]);

  assert.equal(merged.manual.length, 1);
  assert.equal(merged.manual[0].label, '开始时间');
  assert.deepEqual(merged.manual[0].frames, ['a.example.com/x', 'b.example.com/y']);
  assert.equal(merged.empty, false, '只有需手动条目时不能算 empty');
});
