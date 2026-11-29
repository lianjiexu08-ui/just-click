'use strict';

/**
 * 迭代 9 需求 2：按模块分组感知填充（lib/sections.js）单元测试。
 *
 * 覆盖 PRD 验收：classifySection 中英词典、groupRecords 按 sectionTitle /
 * containerSignature / containerOrdinal 分组，以及 field-matcher 的模块组内
 * 字段映射到记录子字段（education[1].start）、槽位不足提示、路径展示。
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const S = require('../src/lib/sections.js');
const M = require('../src/lib/field-matcher.js');
const Schema = require('../src/lib/resume-schema.js');
const Rules = require('../src/lib/rules.js');

function sectionResume() {
  const resume = Schema.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-1', school: '北京大学', major: '计算机', degree: '本科', start: '2017-09', end: '2021-06', gpa: '3.8' },
    { id: 'edu-2', school: '清华大学', major: '软件工程', degree: '硕士', start: '2021-09', end: '2024-06', gpa: '3.9' }
  ];
  resume.sections.work = [
    { id: 'work-1', company: '字节跳动', title: '后端工程师', start: '2024-07', end: 'present', description: '负责服务端开发' }
  ];
  resume.sections.project = [
    { id: 'proj-1', name: '即时通信系统', role: '核心开发', start: '2023-01', end: '2023-06', description: '负责消息链路' }
  ];
  return resume;
}

/* ------------------------------------------------------------ classifySection */

test('classifySection：教育经历/教育背景/Education 归为 education', () => {
  assert.equal(S.classifySection('教育经历'), 'education');
  assert.equal(S.classifySection('教育背景'), 'education');
  assert.equal(S.classifySection('Education'), 'education');
  assert.equal(S.classifySection('Education Background'), 'education');
  assert.equal(S.classifySection(' 教育 经历 '), 'education', '空白不干扰');
});

test('classifySection：工作经历/实习经历/Work Experience/Employment 归为 work', () => {
  assert.equal(S.classifySection('工作经历'), 'work');
  assert.equal(S.classifySection('实习经历'), 'work');
  assert.equal(S.classifySection('Work Experience'), 'work');
  assert.equal(S.classifySection('Employment'), 'work');
  assert.equal(S.classifySection('实习/工作经历'), 'work');
});

test('classifySection：项目经历/Projects 归为 project', () => {
  assert.equal(S.classifySection('项目经历'), 'project');
  assert.equal(S.classifySection('Projects'), 'project');
  assert.equal(S.classifySection('项目经验'), 'project');
});

test('classifySection：其它标题与空输入返回 null', () => {
  assert.equal(S.classifySection('基本信息'), null);
  assert.equal(S.classifySection('求职意向'), null);
  assert.equal(S.classifySection(''), null);
  assert.equal(S.classifySection(null), null);
  assert.equal(S.classifySection(undefined), null);
});

/* ------------------------------------------------------------ groupRecords */

function desc(overrides) {
  return Object.assign(
    { fillable: true, sectionTitle: '', containerSignature: '', containerOrdinal: 0 },
    overrides || {}
  );
}

test('groupRecords：同一模块的两个重复容器按 ordinal 分成两条记录', () => {
  const descriptors = [
    desc({ sectionTitle: '教育经历', containerSignature: 'input:text|input:text', containerOrdinal: 1, labelText: '学校' }),
    desc({ sectionTitle: '教育经历', containerSignature: 'input:text|input:text', containerOrdinal: 2, labelText: '学校' }),
    desc({ sectionTitle: '教育经历', containerSignature: 'input:text|input:text', containerOrdinal: 1, labelText: '专业' })
  ];

  const groups = S.groupRecords(descriptors);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].module, 'education');
  assert.equal(groups[0].index, 0);
  assert.equal(groups[0].fields.length, 2, '第 1 条应有学校 + 专业两个字段');
  assert.equal(groups[1].module, 'education');
  assert.equal(groups[1].index, 1);
  assert.equal(groups[1].fields.length, 1, '第 2 条只有学校');
});

test('groupRecords：单条记录（无重复容器）按 index 0 处理', () => {
  const descriptors = [
    desc({ sectionTitle: '实习经历', containerSignature: '', containerOrdinal: 0, labelText: '公司名称' }),
    desc({ sectionTitle: '实习经历', containerSignature: '', containerOrdinal: 0, labelText: '开始时间' })
  ];

  const groups = S.groupRecords(descriptors);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].module, 'work');
  assert.equal(groups[0].index, 0);
  assert.equal(groups[0].fields.length, 2);
});

test('groupRecords：分类不出模块的描述符不进任何组', () => {
  const descriptors = [
    desc({ sectionTitle: '基本信息', labelText: '姓名' }),
    desc({ sectionTitle: '教育经历', containerOrdinal: 1, labelText: '学校' })
  ];

  const groups = S.groupRecords(descriptors);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].module, 'education');
  assert.equal(groups[0].fields.length, 1);
});

test('groupRecords：多模块按 education/work/project 顺序，同模块按 index 升序', () => {
  const descriptors = [
    desc({ sectionTitle: '项目经历', containerOrdinal: 2, labelText: '项目名称' }),
    desc({ sectionTitle: '教育经历', containerOrdinal: 1, labelText: '学校' }),
    desc({ sectionTitle: '工作经历', containerOrdinal: 1, labelText: '公司名称' }),
    desc({ sectionTitle: '教育经历', containerOrdinal: 2, labelText: '学校' })
  ];

  const groups = S.groupRecords(descriptors);
  assert.deepEqual(
    groups.map((g) => g.module + '#' + g.index),
    ['education#0', 'education#1', 'work#0', 'project#1']
  );
});

test('groupRecords：不同 containerSignature 在同一模块里各自成组', () => {
  const descriptors = [
    desc({ sectionTitle: '教育经历', containerSignature: 'sig-a', containerOrdinal: 1, labelText: '学校' }),
    desc({ sectionTitle: '教育经历', containerSignature: 'sig-b', containerOrdinal: 1, labelText: '专业' })
  ];

  const groups = S.groupRecords(descriptors);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.index), [0, 0]);
});

/* ------------------------------------------------------------ 路径与 target */

test('recordPath：生成「教育经历 › 第 2 条 › 学校」式路径', () => {
  assert.equal(S.recordPath('education', 1, 'school'), '教育经历 › 第 2 条 › 学校');
  assert.equal(S.recordPath('work', 0, 'company'), '实习/工作经历 › 第 1 条 › 公司');
  assert.equal(S.recordPath('project', 2, 'name'), '项目经历 › 第 3 条 › 项目名称');
});

test('parseSectionTarget：解析 education[*].school / work[0].company，非法返回 null', () => {
  assert.deepEqual(S.parseSectionTarget('education[*].school'), { module: 'education', field: 'school', index: null });
  assert.deepEqual(S.parseSectionTarget('work[0].company'), { module: 'work', field: 'company', index: 0 });
  assert.equal(S.parseSectionTarget('school'), null);
  assert.equal(S.parseSectionTarget('foo[*].bar'), null, '非模块不解析');
  assert.equal(S.parseSectionTarget(''), null);
});

test('computeSectionShortages：简历 2 条、页面 1 个槽位时给出提示', () => {
  const resume = sectionResume();
  const groups = [{ module: 'education', index: 0, fields: [] }];
  const shortages = S.computeSectionShortages(resume.sections, groups);

  assert.equal(shortages.length, 1);
  assert.equal(shortages[0].module, 'education');
  assert.equal(shortages[0].slots, 1);
  assert.equal(shortages[0].records, 2);
  assert.equal(shortages[0].unfilled, 1);
  assert.equal(shortages[0].message, '教育经历还有 1 条未填：请在页面点『添加』后再点一键填充');
});

test('computeSectionShortages：槽位足够时不产生任何提示', () => {
  const resume = sectionResume();
  const groups = [
    { module: 'education', index: 0, fields: [] },
    { module: 'education', index: 1, fields: [] }
  ];
  assert.deepEqual(S.computeSectionShortages(resume.sections, groups), []);
});

/* ------------------------------------------------------------ field-matcher 集成 */

test('buildFillPlan：组内「开始时间」分别映射到 education[0].start 与 education[1].start', () => {
  const resume = sectionResume();
  const descriptors = [
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: 1, labelText: '开始时间' }),
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: 2, labelText: '开始时间' }),
    desc({ sectionTitle: '实习经历', containerOrdinal: 0, labelText: '开始时间' })
  ];

  const plan = M.buildFillPlan(descriptors, {}, { sections: resume.sections });
  const byKey = {};
  for (const a of plan.assignments) byKey[a.key] = a;

  assert.equal(byKey['education[0].start'].value, '2017-09');
  assert.equal(byKey['education[1].start'].value, '2021-09');
  assert.equal(byKey['work[0].start'].value, '2024-07');
  assert.equal(byKey['education[0].start'].label, '教育经历 › 第 1 条 › 开始时间');
  assert.equal(byKey['education[1].start'].label, '教育经历 › 第 2 条 › 开始时间');
  assert.equal(plan.sectionNotFilled, undefined, '槽位足够时不应产生提示');
});

test('buildFillPlan：槽位不足只填前 min(k,n) 条，并在 sectionNotFilled 提示', () => {
  const resume = sectionResume();
  const descriptors = [
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: 1, labelText: '学校' })
  ];

  const plan = M.buildFillPlan(descriptors, {}, { sections: resume.sections });
  assert.equal(plan.assignments.length, 1, '只填页面上的第 1 个槽位');
  assert.equal(plan.assignments[0].key, 'education[0].school');
  assert.equal(plan.assignments[0].value, '北京大学');
  assert.equal(plan.sectionNotFilled.length, 1);
  assert.equal(plan.sectionNotFilled[0].unfilled, 1);

  // 幂等：再跑一次结果不变
  const again = M.buildFillPlan(descriptors, {}, { sections: resume.sections });
  assert.deepEqual(again.assignments.map((a) => [a.key, a.value]), plan.assignments.map((a) => [a.key, a.value]));
  assert.equal(again.sectionNotFilled[0].message, plan.sectionNotFilled[0].message);
});

test('buildFillPlan：用户规则 target=education[*].school 填到对应记录，且压过字典', () => {
  const resume = sectionResume();
  const rule = Rules.createRule({
    match: { attrs: ['label'], pattern: '学校名称', matchType: 'contains' },
    target: 'education[*].school'
  });
  const descriptors = [
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: 2, labelText: '学校名称' })
  ];

  const plan = M.buildFillPlan(descriptors, {}, { sections: resume.sections, rules: [rule] });
  assert.equal(plan.assignments.length, 1);
  assert.equal(plan.assignments[0].key, 'education[1].school');
  assert.equal(plan.assignments[0].value, '清华大学');
  assert.equal(plan.assignments[0].source, 'user-rule');
  assert.equal(plan.assignments[0].ruleId, rule.id);
});

test('buildFillPlan：组外字段照旧走平铺引擎，不受模块词库影响', () => {
  const descriptors = [desc({ labelText: 'Company Name' })];
  assert.equal(M.detectFieldType(descriptors[0]), null, '平铺上下文里 Company Name 仍不被误判');
  const plan = M.buildFillPlan(descriptors, {}, {});
  assert.deepEqual(plan.assignments, []);
  assert.deepEqual(plan.missing, []);
});

test('buildFillPlan：组内填了 education[0].* 后，v2 单值别名不再报未匹配', () => {
  const resume = sectionResume();
  // 模拟 v2 遗留的 customFields 别名（school / major 仍是单值 key）
  resume.customFields = [
    { key: 'school', label: '学校', value: '北京大学' },
    { key: 'major', label: '专业', value: '计算机' }
  ];
  const descriptors = [
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: 1, labelText: '学校' }),
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: 1, labelText: '专业' })
  ];

  const plan = M.buildFillPlan(descriptors, { school: '北京大学', major: '计算机' }, {
    sections: resume.sections,
    fieldKeys: Schema.getFieldKeys(resume),
    fieldLabels: { school: '学校', major: '专业' }
  });
  assert.deepEqual(
    plan.assignments.map((a) => a.key),
    ['education[0].school', 'education[0].major']
  );
  assert.deepEqual(plan.notFound, [], 'school/major 已通过组内填入，不能再报未匹配：' + JSON.stringify(plan.notFound));
});

/* ------------------------------------------------------------ 分组误触发防护（评审返工） */

test('classifySection：页面大标题 / 宽泛词不误判为模块', () => {
  assert.equal(S.classifySection('2026 暑期实习网申'), null);
  assert.equal(S.classifySection('项目经理岗位申请'), null);
  assert.equal(S.classifySection('工作意向'), null);
  assert.equal(S.classifySection('期望工作城市'), null);
  assert.equal(S.classifySection('Project Manager Application'), null);
  assert.equal(S.classifySection('实习'), null, '单字词「实习」不算模块');
  assert.equal(S.classifySection('项目'), null, '单字词「项目」不算模块');
  assert.equal(
    S.classifySection('欢迎投递本公司 2026 届校园招聘，请如实填写教育经历与实习经历等信息'),
    null,
    '过长的说明文字不当模块标题'
  );
});

test('buildFillPlan：进了组但模块词库认不出的字段回落全局，基础字段照常填对且不报槽位不足', () => {
  const resume = sectionResume();
  // 模拟基础信息区没有自己的小标题、被分到了模块里（最坏情况）
  const descriptors = [
    desc({ sectionTitle: '实习经历', labelText: '邮箱', type: 'email' }),
    desc({ sectionTitle: '实习经历', labelText: '手机号码', type: 'tel' })
  ];
  const values = { email: 'zhangsan@example.com', phone: '13800138000' };
  const plan = M.buildFillPlan(descriptors, values, { sections: resume.sections, fieldKeys: ['email', 'phone'] });
  const byKey = {};
  for (const a of plan.assignments) byKey[a.key] = a.value;
  assert.equal(byKey.email, 'zhangsan@example.com');
  assert.equal(byKey.phone, '13800138000');
  assert.deepEqual(plan.notFound, []);
  assert.equal(plan.sectionNotFilled, undefined, '没有任何字段被模块词库认出时不算页面槽位');
});

test('buildFillPlan：页面大标题带「实习」时基础字段与改动前结果一致', () => {
  const resume = sectionResume();
  const descriptors = [
    desc({ sectionTitle: '2026 暑期实习网申', labelText: '邮箱', type: 'email' }),
    desc({ sectionTitle: '项目经理岗位申请', labelText: '手机号码', type: 'tel' })
  ];
  const values = { email: 'zhangsan@example.com', phone: '13800138000' };
  const before = M.buildFillPlan(descriptors, values, { fieldKeys: ['email', 'phone'] });
  const after = M.buildFillPlan(descriptors, values, { sections: resume.sections, fieldKeys: ['email', 'phone'] });
  assert.deepEqual(
    after.assignments.map((a) => [a.key, a.value]),
    before.assignments.map((a) => [a.key, a.value])
  );
  assert.equal(after.assignments.length, 2);
});

test('buildFillPlan：页面槽位多于简历记录时，多出的槽位不填也不报缺数据', () => {
  const resume = sectionResume();
  const descriptors = [1, 2, 3].map((n) =>
    desc({ sectionTitle: '教育经历', containerSignature: 'sig', containerOrdinal: n, labelText: '学校' })
  );
  const plan = M.buildFillPlan(descriptors, {}, { sections: resume.sections });
  assert.deepEqual(plan.assignments.map((a) => [a.key, a.value]), [
    ['education[0].school', '北京大学'],
    ['education[1].school', '清华大学']
  ]);
  assert.deepEqual(plan.missing, []);
  assert.equal(plan.sectionNotFilled, undefined);
});

test('buildFillPlan：组内字段命中指向组外 key 的用户规则时，按用户规则走全局', () => {
  const resume = sectionResume();
  const rule = Rules.createRule({
    match: { attrs: ['label'], pattern: '联系邮箱', matchType: 'contains' },
    target: 'email'
  });
  const descriptors = [desc({ sectionTitle: '教育经历', labelText: '联系邮箱' })];
  const plan = M.buildFillPlan(descriptors, { email: 'a@b.cn' }, { sections: resume.sections, rules: [rule] });
  assert.equal(plan.assignments.length, 1);
  assert.equal(plan.assignments[0].key, 'email');
  assert.equal(plan.assignments[0].value, 'a@b.cn');
  assert.equal(plan.assignments[0].source, 'user-rule');
});

test('buildFillPlan：组外字段命中 education[*].school 用户规则，落到第 1 条记录', () => {
  const resume = sectionResume();
  const rule = Rules.createRule({
    match: { attrs: ['label'], pattern: '毕业学校全称', matchType: 'contains' },
    target: 'education[*].school'
  });
  const descriptors = [desc({ labelText: '毕业学校全称' })];
  const plan = M.buildFillPlan(descriptors, {}, { sections: resume.sections, rules: [rule] });
  assert.equal(plan.assignments.length, 1);
  assert.equal(plan.assignments[0].key, 'education[0].school');
  assert.equal(plan.assignments[0].value, '北京大学');
  assert.equal(plan.assignments[0].label, '教育经历 › 第 1 条 › 学校');
});

test('buildFillPlan：回落全局时不把 education[0] 的别名值写进其它模块 / 第 2 条记录', () => {
  const resume = sectionResume();
  const descriptors = [
    desc({ sectionTitle: '实习经历', containerSignature: 'w', containerOrdinal: 1, labelText: '公司名称' }),
    desc({ sectionTitle: '实习经历', containerSignature: 'w', containerOrdinal: 1, labelText: '毕业学校' })
  ];
  const plan = M.buildFillPlan(descriptors, { school: '北京大学' }, { sections: resume.sections });
  assert.deepEqual(plan.assignments.map((a) => [a.key, a.value]), [['work[0].company', '字节跳动']]);
});
