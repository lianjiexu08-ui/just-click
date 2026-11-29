'use strict';

/**
 * 迭代 9A：AI 导入支持多段经历（sections）。
 * 覆盖：提示词扩展、解析与日期归一化、预览分组、确认写入与默认不覆盖规则。
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const AI = require('../src/lib/ai.js');
const S = require('../src/lib/resume-schema.js');

test('buildPrompt：提示词包含 sections 与三个模块的字段说明', () => {
  const resume = S.createEmptyResume();
  const prompt = AI.buildPrompt(AI.buildFieldSpecs(resume), '一段简历');
  assert.match(prompt.system, /sections/);
  assert.match(prompt.user, /多段经历字段/);
  assert.match(prompt.user, /education（教育经历）/);
  assert.match(prompt.user, /work（实习\/工作经历）/);
  assert.match(prompt.user, /project（项目经历）/);
  assert.match(prompt.user, /school 学校/);
  assert.match(prompt.user, /company 公司/);
  assert.deepEqual(prompt.sectionModules, ['education', 'work', 'project']);
  assert.equal(prompt.sectionCount, 3);
});

test('parseAiResume：抽出 sections 并归一化日期（年月 / 至今）', () => {
  const out = AI.parseAiResume(
    JSON.stringify({
      email: 'a@b.c',
      sections: {
        education: [
          { school: '清华', major: '计算机', degree: '硕士', start: '2019年9月', end: '2022.06', gpa: '3.9' }
        ],
        work: [{ company: 'X公司', title: '工程师', start: '2022/07', end: '至今', description: '负责后端' }]
      }
    }),
    AI.buildFieldSpecs(S.createEmptyResume())
  );

  assert.equal(out.ok, true);
  assert.equal(out.hasSections, true);
  assert.equal(out.fields.length, 1);
  assert.equal(out.sections.education[0].start, '2019-09');
  assert.equal(out.sections.education[0].end, '2022-06');
  assert.equal(out.sections.work[0].start, '2022-07');
  assert.equal(out.sections.work[0].end, 'present');
  assert.deepEqual(out.ignored, []);
});

test('parseAiResume：只有 sections 没有扁平字段也算成功', () => {
  const out = AI.parseAiResume(
    JSON.stringify({ sections: { education: [{ school: '北大' }] } }),
    AI.buildFieldSpecs(S.createEmptyResume())
  );
  assert.equal(out.ok, true);
  assert.equal(out.fields.length, 0);
  assert.equal(out.hasSections, true);
  assert.equal(out.sections.education.length, 1);
  assert.equal(out.sections.education[0].school, '北大');
});

test('parseAiResume：包裹在 {fields, sections} 里也能同时抽出', () => {
  const out = AI.parseAiResume(
    JSON.stringify({
      fields: { email: 'a@b.c' },
      sections: { project: [{ name: '商城重构', role: '前端' }] }
    }),
    AI.buildFieldSpecs(S.createEmptyResume())
  );
  assert.equal(out.fields.length, 1);
  assert.equal(out.sections.project.length, 1);
  assert.equal(out.sections.project[0].name, '商城重构');
});

test('parseAiResume：空 sections 不产生记录，未知 key 仍进 ignored', () => {
  const out = AI.parseAiResume(
    JSON.stringify({
      email: 'a@b.c',
      sections: { education: [], work: [], project: [] },
      bogus_key: 'x'
    }),
    AI.buildFieldSpecs(S.createEmptyResume())
  );
  assert.equal(out.hasSections, false);
  assert.deepEqual(out.ignored, ['bogus_key']);
});

test('previewSectionRows：按「模块 › 第 i 条」分组，空值不进预览，新记录标「新增」', () => {
  const sections = {
    education: [
      { school: '北大', major: '', degree: '本科', start: '', end: '', gpa: '' },
      { school: '清华', major: '计算机', degree: '', start: '', end: '', gpa: '' }
    ],
    work: [],
    project: []
  };
  const rows = AI.previewSectionRows(sections, S.createEmptyResume());
  assert.equal(rows.length, 4); // 北大 school+degree，清华 school+major
  assert.equal(rows[0].groupLabel, '教育经历 › 第 1 条（新增）');
  assert.equal(rows[0].section.module, 'education');
  assert.equal(rows[0].section.index, 0);
  assert.equal(rows[0].section.field, 'school');
  assert.equal(rows[0].section.isNew, true);
  assert.equal(rows[1].groupLabel, '教育经历 › 第 1 条（新增）');
  assert.equal(rows[1].section.field, 'degree');
  assert.equal(rows[2].groupLabel, '教育经历 › 第 2 条（新增）');
  assert.equal(rows[2].section.index, 1);
  assert.equal(rows[2].section.field, 'school');
  assert.equal(rows[3].section.field, 'major');
});

test('applyAiRows：section 行写入 sections，且通过 validateResume', () => {
  const resume = S.createEmptyResume();
  const rows = AI.previewSectionRows(
    {
      education: [{ school: '北大', major: '计算机', degree: '本科', start: '2017-09', end: '2021-06', gpa: '3.8' }],
      work: [{ company: 'X', title: '工程师', start: '2021-07', end: 'present', description: '后端' }],
      project: []
    },
    resume
  );
  const result = AI.applyAiRows(resume, rows);
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, rows.length);
  assert.equal(result.resume.sections.education.length, 1);
  assert.equal(result.resume.sections.education[0].school, '北大');
  assert.equal(result.resume.sections.education[0].id, 'edu-1');
  assert.equal(result.resume.sections.work[0].end, 'present');
  assert.deepEqual(result.resume.sections.project, []);
});

test('applyAiRows：AI 有值但已有值时不默认覆盖，空值字段直接写入', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-1', school: '北大', major: '旧专业', degree: '本科', start: '', end: '', gpa: '' }
  ];
  // 同校同学历 → 按主键合并到第 1 条；major 已有值不覆盖，gpa 为空直接写入
  const rows = AI.previewSectionRows(
    { education: [{ school: '北大', major: '新专业', degree: '本科', gpa: '3.9' }] },
    resume
  );
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.ok, true);
  assert.equal(result.resume.sections.education.length, 1);
  assert.equal(result.resume.sections.education[0].major, '旧专业', '默认不覆盖已有值');
  assert.equal(result.resume.sections.education[0].gpa, '3.9', '空值字段直接写入');
  assert.equal(result.applied.length, 1);
});

test('applyAiRows：勾覆盖替换已有 section 值', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-1', school: '北大', major: '旧专业', degree: '本科', start: '', end: '', gpa: '' }
  ];
  const rows = AI.previewSectionRows(
    { education: [{ school: '北大', major: '新专业', degree: '本科' }] },
    resume
  );
  rows.find((r) => r.section.field === 'major').overwrite = true;
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.resume.sections.education[0].major, '新专业');
  assert.ok(result.applied.some((a) => a.key === 'sections.education[0].major' && a.overwritten));
});

test('applyAiRows：跳过 section 行不写', () => {
  const resume = S.createEmptyResume();
  const rows = AI.previewSectionRows({ education: [{ school: '北大' }] }, resume);
  rows[0].skip = true;
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 0);
  assert.equal(result.resume.sections.education.length, 0);
  assert.equal(result.skipped[0].reason, '已跳过');
});

test('previewSectionRows：按主键匹配已有记录，不同学校追加为新记录', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-1', school: 'A大学', major: '计算机', degree: '本科', start: '2017-09', end: '2021-06', gpa: '' }
  ];
  const rows = AI.previewSectionRows(
    { education: [{ school: 'B大学', major: '金融', degree: '硕士', start: '2021-09', end: '2023-06', gpa: '3.9' }] },
    resume
  );
  const schoolRow = rows.find((r) => r.section.field === 'school');
  assert.equal(schoolRow.section.index, 1);
  assert.equal(schoolRow.section.isNew, true);
  assert.match(schoolRow.groupLabel, /第 2 条（新增）/);
});

test('previewSectionRows：同学校不同学历视为不同记录', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [{ id: 'edu-1', school: '北大', major: '', degree: '本科', start: '', end: '', gpa: '' }];
  const rows = AI.previewSectionRows({ education: [{ school: '北大', degree: '硕士' }] }, resume);
  const schoolRow = rows.find((r) => r.section.field === 'school');
  assert.equal(schoolRow.section.isNew, true, '同校不同学历应追加而不是合并');
});

test('applyAiRows：不同实体追加为新记录，不按下标拼成一条', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [{ id: 'edu-1', school: 'A大学', major: '', degree: '本科', start: '', end: '', gpa: '' }];
  const rows = AI.previewSectionRows(
    { education: [{ school: 'B大学', major: '金融', degree: '硕士', start: '2021-09', end: '2023-06', gpa: '3.9' }] },
    resume
  );
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.ok, true);
  assert.equal(result.resume.sections.education.length, 2);
  assert.equal(result.resume.sections.education[0].school, 'A大学');
  assert.equal(result.resume.sections.education[1].school, 'B大学');
  assert.equal(result.resume.sections.education[1].major, '金融');
});

test('applyAiRows：预览里手改的非法日期被跳过，不拖垮整次写入', () => {
  const resume = S.createEmptyResume();
  const rows = AI.previewSectionRows({ education: [{ school: '北大', start: '2017-09' }] }, resume);
  rows.find((r) => r.section.field === 'start').value = '2017/13';
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.ok, true);
  assert.equal(result.resume.sections.education[0].school, '北大');
  assert.equal(result.resume.sections.education[0].start, '', '非法日期不写入');
  assert.ok(result.skipped.some((s) => /日期需为 YYYY-MM/.test(s.reason)));
});

test('previewSectionRows：同校本硕两段经历 claimed 去重，不都挤进第 1 条', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [{ id: 'edu-1', school: '清华大学', major: '', degree: '', start: '', end: '', gpa: '' }];
  const rows = AI.previewSectionRows(
    {
      education: [
        { school: '清华大学', degree: '本科', start: '2017-09', end: '2021-06' },
        { school: '清华大学', degree: '硕士', start: '2021-09', end: '2024-06' }
      ]
    },
    resume
  );
  const groups = new Set(rows.map((r) => r.groupLabel));
  assert.ok(groups.has('教育经历 › 第 1 条'), '本科应合并到已有记录');
  assert.ok(groups.has('教育经历 › 第 2 条（新增）'), '硕士应作为新记录');
  const keys = rows.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length, '预览行 key 不应重复');
});

test('applyAiRows：同校本硕两段经历写入两条记录', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [{ id: 'edu-1', school: '清华大学', major: '', degree: '', start: '', end: '', gpa: '' }];
  const rows = AI.previewSectionRows(
    {
      education: [
        { school: '清华大学', degree: '本科', start: '2017-09', end: '2021-06' },
        { school: '清华大学', degree: '硕士', start: '2021-09', end: '2024-06' }
      ]
    },
    resume
  );
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.ok, true);
  assert.equal(result.resume.sections.education.length, 2);
  assert.equal(result.resume.sections.education[0].degree, '本科');
  assert.equal(result.resume.sections.education[1].degree, '硕士');
});

test('applyAiRows：落盘时按 recordId 重定位，不因预览期间删记录按下标写错', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-a', school: '北大', major: '', degree: '本科', start: '', end: '', gpa: '' },
    { id: 'edu-b', school: '清华', major: '', degree: '本科', start: '', end: '', gpa: '' }
  ];
  const rows = AI.previewSectionRows({ education: [{ school: '清华', degree: '本科', major: '计算机' }] }, resume);
  // 模拟预览期间删掉第 1 条（edu-a），清华从 index 1 变成 index 0
  resume.sections.education = resume.sections.education.slice(1);
  const result = AI.applyAiRows(resume, rows, {});
  assert.equal(result.ok, true);
  assert.equal(result.resume.sections.education.length, 1);
  assert.equal(result.resume.sections.education[0].school, '清华', '应按 recordId 定位到清华，而不是写进下标 0');
  assert.equal(result.resume.sections.education[0].major, '计算机');
});

test('normalizeMonth：常见日期写法归一为 YYYY-MM', () => {
  assert.equal(AI.normalizeMonth('2021-09'), '2021-09');
  assert.equal(AI.normalizeMonth('2021/9'), '2021-09');
  assert.equal(AI.normalizeMonth('2021.09'), '2021-09');
  assert.equal(AI.normalizeMonth('2021年9月'), '2021-09');
  assert.equal(AI.normalizeMonth('202109'), '2021-09');
  assert.equal(AI.normalizeMonth('2021'), '', '纯年份不猜测月份');
  assert.equal(AI.normalizeMonth('2021-13'), '', '非法月份返回空');
  assert.equal(AI.normalizeMonth('2021 - 09'), '');
  assert.equal(AI.normalizeMonth(''), '');
  assert.equal(AI.normalizeMonth('在读'), '');
});

test('normalizeSectionDate：end 支持 present / 至今', () => {
  assert.equal(AI.normalizeSectionDate('至今', true), 'present');
  assert.equal(AI.normalizeSectionDate('Present', true), 'present');
  assert.equal(AI.normalizeSectionDate('2022-06', true), '2022-06');
  assert.equal(AI.normalizeSectionDate('至今', false), '');
});
