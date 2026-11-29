'use strict';

/**
 * 迭代 9A：「经历」区编辑器的纯逻辑单测。
 * 增 / 删 / 上移 / 下移 / 完整度，不碰 DOM、不碰 chrome.*。
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const SE = require('../src/lib/sections-editor.js');
const S = require('../src/lib/resume-schema.js');

test('addSectionRecord：空简历添加教育记录，带稳定 id 与全空字段', () => {
  const resume = S.createEmptyResume();
  const r = SE.addSectionRecord(resume, 'education');
  assert.equal(r.ok, true);
  assert.equal(r.resume.sections.education.length, 1);
  assert.equal(r.record.id, 'edu-1');
  assert.deepEqual(r.record, {
    id: 'edu-1',
    school: '',
    major: '',
    degree: '',
    start: '',
    end: '',
    gpa: ''
  });
});

test('addSectionRecord：不同模块的 id 前缀不同', () => {
  const resume = S.createEmptyResume();
  assert.equal(SE.addSectionRecord(resume, 'education').record.id, 'edu-1');
  assert.equal(SE.addSectionRecord(resume, 'work').record.id, 'work-1');
  assert.equal(SE.addSectionRecord(resume, 'project').record.id, 'proj-1');
});

test('addSectionRecord：同一模块连续添加 id 递增', () => {
  let resume = S.createEmptyResume();
  resume = SE.addSectionRecord(resume, 'education').resume;
  resume = SE.addSectionRecord(resume, 'education').resume;
  assert.deepEqual(
    resume.sections.education.map((r) => r.id),
    ['edu-1', 'edu-2']
  );
});

test('addSectionRecord：超过 10 条拒绝并给出可读错误', () => {
  let resume = S.createEmptyResume();
  for (let i = 0; i < 10; i++) resume = SE.addSectionRecord(resume, 'education').resume;
  const r = SE.addSectionRecord(resume, 'education');
  assert.equal(r.ok, false);
  assert.match(r.error, /最多 10 条/);
  assert.equal(r.resume.sections.education.length, 10);
});

test('addSectionRecord：未知模块被拒绝', () => {
  const r = SE.addSectionRecord(S.createEmptyResume(), 'nope');
  assert.equal(r.ok, false);
  assert.match(r.error, /未知模块/);
});

test('removeSectionRecord：删除指定 id，其余顺序不变', () => {
  let resume = S.createEmptyResume();
  for (let i = 0; i < 3; i++) resume = SE.addSectionRecord(resume, 'education').resume;
  const r = SE.removeSectionRecord(resume, 'education', 'edu-2');
  assert.equal(r.ok, true);
  assert.equal(r.removed, true);
  assert.deepEqual(
    r.resume.sections.education.map((x) => x.id),
    ['edu-1', 'edu-3']
  );
});

test('removeSectionRecord：不存在的 id 返回 ok:false', () => {
  const r = SE.removeSectionRecord(S.createEmptyResume(), 'education', 'edu-99');
  assert.equal(r.ok, false);
  assert.match(r.error, /记录不存在/);
});

test('moveSectionRecord：上移 / 下移交换位置', () => {
  let resume = S.createEmptyResume();
  for (let i = 0; i < 3; i++) resume = SE.addSectionRecord(resume, 'work').resume;

  const down = SE.moveSectionRecord(resume, 'work', 'work-1', 'down');
  assert.equal(down.ok, true);
  assert.equal(down.moved, true);
  assert.deepEqual(
    down.resume.sections.work.map((x) => x.id),
    ['work-2', 'work-1', 'work-3']
  );

  const up = SE.moveSectionRecord(down.resume, 'work', 'work-3', 'up');
  assert.equal(up.ok, true);
  assert.equal(up.moved, true);
  assert.deepEqual(
    up.resume.sections.work.map((x) => x.id),
    ['work-2', 'work-3', 'work-1']
  );
});

test('moveSectionRecord：已在最上/最下时 moved=false 但不报错', () => {
  let resume = S.createEmptyResume();
  resume = SE.addSectionRecord(resume, 'education').resume;
  resume = SE.addSectionRecord(resume, 'education').resume;

  assert.equal(SE.moveSectionRecord(resume, 'education', 'edu-1', 'up').moved, false);
  assert.equal(SE.moveSectionRecord(resume, 'education', 'edu-2', 'down').moved, false);
});

test('moveSectionRecord：非法方向被拒绝', () => {
  const r = SE.moveSectionRecord(S.createEmptyResume(), 'education', 'edu-1', 'sideways');
  assert.equal(r.ok, false);
  assert.match(r.error, /up 或 down/);
});

test('sectionCompleteness：空模块 0/0，添加记录后按字段计数', () => {
  const empty = SE.sectionCompleteness(S.createEmptyResume().sections);
  assert.equal(empty.total, 0);
  assert.equal(empty.filled, 0);
  assert.equal(empty.percent, 0);
  assert.equal(empty.modules.length, 3);

  const sections = {
    education: [
      { id: 'edu-1', school: '北大', major: '计算机', degree: '本科', start: '2017-09', end: '2021-06', gpa: '3.8' }
    ],
    work: [{ id: 'work-1', company: 'X', title: '工程师', start: '', end: 'present', description: '' }],
    project: []
  };
  const stats = SE.sectionCompleteness(sections);
  assert.equal(stats.total, 11); // 教育 6 + 工作 5
  assert.equal(stats.filled, 9); // 教育 6 + 工作 3
  assert.equal(stats.percent, 82);
  assert.equal(stats.modules[0].filled, 6);
  assert.equal(stats.modules[1].filled, 3);
  assert.equal(stats.modules[1].records, 1);
  assert.equal(stats.modules[2].total, 0);
});

test('sectionCompleteness：非对象 sections 回退为空，不抛异常', () => {
  const stats = SE.sectionCompleteness(null);
  assert.equal(stats.total, 0);
  assert.equal(stats.filled, 0);
  assert.equal(stats.modules.length, 3);
});
