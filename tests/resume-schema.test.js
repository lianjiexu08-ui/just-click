'use strict';

/**
 * 简历数据模型单元测试：schema 完整性、容错迁移、校验、导入导出往返。
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const S = require('../src/lib/resume-schema.js');

test('createEmptyResume 覆盖全部字段', () => {
  const resume = S.createEmptyResume();
  assert.equal(resume.version, S.RESUME_VERSION);
  assert.equal(resume.updatedAt, null);
  assert.equal(resume.summary, '');
  assert.equal(resume.experience, '');
  for (const key of S.BASICS_KEYS) {
    assert.equal(resume.basics[key], '', `basics.${key} 应为空串`);
  }
});

test('validateResume 拒绝非对象输入', () => {
  for (const bad of [null, undefined, 'x', 42, [], true]) {
    const result = S.validateResume(bad);
    assert.equal(result.ok, false, `${JSON.stringify(bad)} 应校验失败`);
    assert.ok(result.errors.length > 0);
    assert.equal(result.resume.version, S.RESUME_VERSION);
  }
});

test('validateResume 把数字转字符串，对对象类型报错', () => {
  const numeric = S.validateResume({ basics: { email: 12345 } });
  assert.equal(numeric.ok, true);
  assert.equal(numeric.resume.basics.email, '12345');

  const wrongType = S.validateResume({ basics: { email: { nested: true } } });
  assert.equal(wrongType.ok, false);
  assert.ok(wrongType.errors.some((e) => e.includes('basics.email')));
});

test('v1 扁平结构可以迁移到 v2', () => {
  const legacy = { name: '张三', email: 'zhangsan@example.com', phone: '13800000000', city: '上海' };
  const result = S.validateResume(legacy);
  assert.equal(result.ok, true);
  assert.equal(result.resume.basics.fullName, '张三');
  assert.equal(result.resume.basics.email, 'zhangsan@example.com');
  assert.equal(result.resume.basics.phone, '13800000000');
  assert.equal(result.resume.basics.city, '上海');
});

test('sanitizeText 折叠空白并去控制字符', () => {
  assert.equal(S.sanitizeText('  a \n\n b  '), 'a b');
  assert.equal(S.sanitizeText(null), '');
  assert.equal(S.sanitizeText(42), '42');
  assert.equal(S.sanitizeText('a\u0007b'), 'a b');
});

test('resolveValue：fullName 可由姓 + 名组合，summary 可回退 experience', () => {
  const resume = S.createEmptyResume();
  resume.basics.firstName = 'San';
  resume.basics.lastName = 'Zhang';
  assert.equal(S.resolveValue(resume, 'fullName'), 'San Zhang');

  resume.basics.fullName = '张三';
  assert.equal(S.resolveValue(resume, 'fullName'), '张三');

  assert.equal(S.resolveValue(resume, 'summary'), '');
  resume.experience = '5 年前端经验';
  assert.equal(S.resolveValue(resume, 'summary'), '5 年前端经验');
  assert.equal(S.resolveValue(resume, 'unknownKey'), '');
});

test('hasAnyData 判断是否至少有可填数据', () => {
  assert.equal(S.hasAnyData(S.createEmptyResume()), false);
  const resume = S.createEmptyResume();
  resume.basics.email = 'a@b.c';
  assert.equal(S.hasAnyData(resume), true);
});

test('exportJSON / importJSON 往返不丢字段', () => {
  const resume = S.createEmptyResume();
  resume.basics.fullName = '张三';
  resume.basics.email = 'zhangsan@example.com';
  resume.summary = '5 年前端';

  const text = S.exportJSON(resume);
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, S.RESUME_VERSION);
  assert.ok(parsed.updatedAt, 'exportJSON 应写入 updatedAt');

  const back = S.importJSON(text);
  assert.equal(back.ok, true);
  assert.equal(back.resume.basics.fullName, '张三');
  assert.equal(back.resume.basics.email, 'zhangsan@example.com');
  assert.equal(back.resume.summary, '5 年前端');
});

test('importJSON 给出可读的错误信息', () => {
  assert.equal(S.importJSON('').ok, false);
  assert.equal(S.importJSON('   ').ok, false);

  const broken = S.importJSON('{ not json');
  assert.equal(broken.ok, false);
  assert.ok(broken.errors[0].includes('JSON 解析失败'));

  const wrongShape = S.importJSON('[]');
  assert.equal(wrongShape.ok, false);
  assert.ok(wrongShape.errors[0].includes('JSON 对象'));
});

test('FORM_FIELDS 覆盖全部可识别字段且路径合法', () => {
  assert.deepEqual(
    S.FORM_FIELDS.map((f) => f.key),
    S.FIELD_KEYS,
    'options 表单漏了字段，或顺序与识别引擎不一致'
  );

  const seen = new Set();
  for (const field of S.FORM_FIELDS) {
    assert.ok(!seen.has(field.path), `表单路径重复：${field.path}`);
    seen.add(field.path);

    const [head, tail] = field.path.split('.');
    if (tail) {
      assert.equal(head, 'basics');
      assert.ok(S.BASICS_KEYS.includes(tail), `未知的基本信息字段：${tail}`);
    } else {
      assert.ok(S.TOP_KEYS.includes(head), `未知的顶层字段：${head}`);
    }
  }
});

/* ------------------------------------------------------------ 迭代 9：schema v3 */

test('createEmptyResume 是 v3，且带三个空的 sections 模块', () => {
  const resume = S.createEmptyResume();
  assert.equal(resume.version, 3);
  assert.deepEqual(resume.sections, { education: [], work: [], project: [] });
  assert.deepEqual(S.SECTION_MODULES, ['education', 'work', 'project']);
  assert.deepEqual(S.SECTION_FIELDS.education, ['school', 'major', 'degree', 'start', 'end', 'gpa']);
  assert.deepEqual(S.SECTION_FIELDS.work, ['company', 'title', 'start', 'end', 'description']);
  assert.deepEqual(S.SECTION_FIELDS.project, ['name', 'role', 'start', 'end', 'description']);
});

test('v2 单值字段迁移成 v3，并播种 education[0]', () => {
  const v2 = {
    version: 2,
    basics: { fullName: '张三', email: 'z@example.com' },
    summary: '5 年前端',
    customFields: [
      { key: 'school', label: '学校', value: '北京大学' },
      { key: 'major', label: '专业', value: '计算机科学与技术' },
      { key: 'degree', label: '学历', value: '本科' },
      { key: 'graduation_year', label: '毕业年份', value: '2021' }
    ]
  };

  const out = S.migrateResume(v2);
  assert.equal(out.version, 3);
  assert.equal(out.basics.fullName, '张三');
  assert.equal(out.basics.email, 'z@example.com');
  assert.equal(out.summary, '5 年前端');

  assert.equal(out.sections.education.length, 1);
  assert.equal(out.sections.education[0].id, 'edu-1');
  assert.equal(out.sections.education[0].school, '北京大学');
  assert.equal(out.sections.education[0].major, '计算机科学与技术');
  assert.equal(out.sections.education[0].degree, '本科');
  assert.equal(out.sections.education[0].end, '2021-06');
  assert.equal(out.sections.education[0].start, '');
  assert.deepEqual(out.sections.work, []);
  assert.deepEqual(out.sections.project, []);
});

test('migrateResume 幂等：v3 再迁移一次结果不变', () => {
  const v2 = {
    version: 2,
    customFields: [
      { key: 'school', label: '学校', value: '清华' },
      { key: 'major', label: '专业', value: '电子' },
      { key: 'degree', label: '学历', value: '硕士' },
      { key: 'graduation_year', label: '毕业年份', value: '2023' }
    ]
  };

  const once = S.migrateResume(v2);
  const twice = S.migrateResume(once);
  assert.deepEqual(twice, once);
  assert.equal(twice.sections.education.length, 1);
  assert.equal(twice.sections.education[0].id, 'edu-1');
});

test('v2 迁移不丢字段值：basics / customFields / 标记 全保留', () => {
  const v2 = {
    version: 2,
    basics: { fullName: '张三', email: 'z@example.com' },
    summary: '5 年',
    experience: '经验',
    customFields: [
      { key: 'school', label: '学校', value: '北大', group: 'extra', preset: true },
      { key: 'expected_salary', label: '期望薪资', value: '30k' }
    ],
    updatedAt: '2024-01-01T00:00:00.000Z',
    fullNameManual: true,
    presetsSeeded: true
  };

  const out = S.migrateResume(v2);
  assert.equal(out.basics.fullName, '张三');
  assert.equal(out.basics.email, 'z@example.com');
  assert.equal(out.summary, '5 年');
  assert.equal(out.experience, '经验');
  assert.equal(out.updatedAt, '2024-01-01T00:00:00.000Z');
  assert.equal(out.fullNameManual, true);
  assert.equal(out.presetsSeeded, true);
  assert.deepEqual(out.customFields, v2.customFields);
});

test('别名兼容：单值 key 能通过 education[0].* 取到值', () => {
  const resume = S.migrateResume({
    version: 2,
    customFields: [
      { key: 'school', label: '学校', value: '清华' },
      { key: 'major', label: '专业', value: '计算机' },
      { key: 'degree', label: '学历', value: '硕士' },
      { key: 'graduation_year', label: '毕业年份', value: '2023' }
    ]
  });

  assert.equal(S.resolveValue(resume, 'school'), '清华');
  assert.equal(S.resolveValue(resume, 'major'), '计算机');
  assert.equal(S.resolveValue(resume, 'degree'), '硕士');
  assert.equal(S.resolveValue(resume, 'education'), '硕士', 'canonical 学历 key 应回落到 degree');
  assert.equal(S.resolveValue(resume, 'graduation_year'), '2023-06');
});

test('别名兼容：customFields 删掉单值 key 后仍从 education[0] 取值', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-1', school: '复旦', major: '数学', degree: '本科', start: '2017-09', end: '2021-06', gpa: '3.8' }
  ];

  assert.equal(S.resolveValue(resume, 'school'), '复旦');
  assert.equal(S.resolveValue(resume, 'major'), '数学');
  assert.equal(S.resolveValue(resume, 'degree'), '本科');
  assert.equal(S.resolveValue(resume, 'education'), '本科');
});

test('v3 删掉最后一条教育记录后，保存不会从 legacy 单值字段复活', () => {
  const v3 = S.migrateResume({
    version: 2,
    customFields: [
      { key: 'school', label: '学校', value: '北大' },
      { key: 'major', label: '专业', value: '计算机' },
      { key: 'degree', label: '学历', value: '本科' },
      { key: 'graduation_year', label: '毕业年份', value: '2021' }
    ]
  });
  assert.equal(v3.sections.education.length, 1);
  assert.equal(v3.sections.education[0].school, '北大');

  // 用户在经历区删掉最后一条教育记录
  v3.sections.education = [];
  const again = S.validateResume(v3).resume;
  assert.equal(again.sections.education.length, 0, 'v3 用户删掉教育记录后不应复活');
});

test('validateResume：模块超过 10 条给出明确错误，并截断到 10 条', () => {
  const education = [];
  for (let i = 0; i < 11; i++) education.push({ id: 'e' + i, school: '学校' + i });

  const result = S.validateResume({ sections: { education } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('最多 10 条')), `应报条数上限：${result.errors}`);
  assert.equal(result.resume.sections.education.length, 10);
});

test('validateResume：错误日期格式给出明确错误，present 合法', () => {
  const bad = S.validateResume({
    sections: {
      education: [{ id: 'e1', school: '北大', start: '2017/09', end: '2021.06' }],
      work: [{ id: 'w1', company: 'X', start: '2021', end: 'present-now' }]
    }
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('.start 需为 YYYY-MM')), `应报 start 格式：${bad.errors}`);
  assert.ok(bad.errors.some((e) => e.includes('.end 需为 YYYY-MM 或 present')), `应报 end 格式：${bad.errors}`);

  const ok = S.validateResume({
    sections: {
      work: [{ id: 'w1', company: 'X', title: '工程师', start: '2021-07', end: 'present', description: '负责……' }]
    }
  });
  assert.equal(ok.ok, true, `present 应合法：${ok.errors}`);
});

test('validateResume：超长字段给出明确错误', () => {
  const long = 'x'.repeat(S.SECTION_VALUE_MAX + 1);
  const result = S.validateResume({
    sections: { work: [{ id: 'w1', company: long }] }
  });
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some((e) => e.includes('company') && e.includes('不能超过')),
    `应报超长字段：${result.errors}`
  );
});

test('exportJSON / importJSON 包含 sections 且往返不丢', () => {
  const resume = S.createEmptyResume();
  resume.sections.education = [
    { id: 'edu-1', school: '北大', major: '计算机', degree: '本科', start: '2017-09', end: '2021-06', gpa: '3.8' }
  ];
  resume.sections.work = [
    { id: 'work-1', company: 'X 公司', title: '工程师', start: '2021-07', end: 'present', description: '负责……' }
  ];

  const parsed = JSON.parse(S.exportJSON(resume));
  assert.deepEqual(parsed.sections, resume.sections);

  const back = S.importJSON(S.exportJSON(resume));
  assert.equal(back.ok, true);
  assert.deepEqual(back.resume.sections, resume.sections);
});
