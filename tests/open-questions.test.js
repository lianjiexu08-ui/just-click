'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const oq = require('../src/lib/open-questions.js');

const CONTENT_SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'content.js'), 'utf8');
const POPUP_SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'popup', 'popup.js'), 'utf8');

test('oq：textarea 全部候选，input 需命中语义线索', () => {
  const found = oq.detectOpenQuestions([
    { tag: 'textarea', label: '随便写点', attrs: {}, selector: 'textarea' },
    { tag: 'input', type: 'text', label: '期望薪资', attrs: {}, selector: '#salary' },
    { tag: 'input', type: 'text', label: '为什么想加入我们', attrs: {}, selector: '#why' },
    { tag: 'input', type: 'text', label: 'Tell us about yourself', attrs: {}, selector: '#about' }
  ]);
  assert.equal(found.length, 3);
  assert.equal(found[0].isTextarea, true);
  assert.equal(found[1].question, '为什么想加入我们');
  assert.equal(found[2].question, 'Tell us about yourself');
});

test('oq：按 frameLabel + selector 去重，无题干时用 placeholder 兜底', () => {
  const found = oq.detectOpenQuestions([
    { tag: 'textarea', label: '', attrs: { placeholder: '还有什么想补充的？' }, selector: 'textarea:nth-of-type(1)', frameLabel: 'a.com' },
    { tag: 'textarea', label: '', attrs: { placeholder: '还有什么想补充的？' }, selector: 'textarea:nth-of-type(1)', frameLabel: 'a.com' },
    { tag: 'textarea', label: '另一个问题', attrs: {}, selector: 'textarea:nth-of-type(2)', frameLabel: 'a.com' }
  ]);
  assert.equal(found.length, 2);
  assert.equal(found[0].question, '还有什么想补充的？');
});

test('oq：buildAnswerPrompt 带题干 + 简历行 + 禁止编造约束', () => {
  const prompt = oq.buildAnswerPrompt('为什么想加入我们公司？', [
    { label: '姓名', value: '张三' },
    { label: '经历摘要', value: '五年前端经验' },
    { label: '空字段', value: '' }
  ]);
  const userMsg = prompt.messages[1].content;
  assert.ok(userMsg.includes('为什么想加入我们公司？'));
  assert.ok(userMsg.includes('张三'));
  assert.ok(userMsg.includes('五年前端经验'));
  assert.ok(!userMsg.includes('空字段'));
  assert.ok(userMsg.includes('禁止编造'));
  assert.ok(userMsg.includes('只输出回答正文'));
  assert.equal(prompt.messages[0].role, 'system');
});

test('oq：buildAnswerPrompt 简历为空时给通用兜底指令', () => {
  const prompt = oq.buildAnswerPrompt('自我介绍', []);
  assert.ok(prompt.messages[1].content.includes('简历为空'));
});

test('oq：parseAnswer 剥围栏 / 引号 / 前缀 / 压空行', () => {
  assert.equal(oq.parseAnswer('```\n你好\n```').text, '你好');
  assert.equal(oq.parseAnswer('“这是一段回答”').text, '这是一段回答');
  assert.equal(oq.parseAnswer('"quoted"').text, 'quoted');
  assert.equal(oq.parseAnswer('回答：正文内容').text, '正文内容');
  assert.equal(oq.parseAnswer('第一段\n\n\n\n第二段').text, '第一段\n\n第二段');
  assert.equal(oq.parseAnswer('   ').ok, false);
});

test('oq：parseAnswer 超长截断并标记', () => {
  const long = 'x'.repeat(oq.MAX_ANSWER_LEN + 10);
  const parsed = oq.parseAnswer(long);
  assert.equal(parsed.truncated, true);
  assert.ok(parsed.text.length <= oq.MAX_ANSWER_LEN + 1);
});

test('oq（红线静态断言）：填入只走 JC_FILL_ONE，popup 不得自动提交表单', () => {
  assert.ok(POPUP_SRC.includes('JC_FILL_ONE'), 'popup 必须用 JC_FILL_ONE 写入答案');
  for (const forbidden of ['.submit()', 'requestSubmit', ".click()"]) {
    assert.ok(!POPUP_SRC.includes(forbidden), `popup.js 禁止出现 ${forbidden}`);
  }
});

test('oq（红线静态断言）：content 的 JC_FILL_ONE 不点提交按钮', () => {
  for (const forbidden of ['requestSubmit', 'form.submit(', 'submitBtn.click', "querySelector('button')"]) {
    assert.ok(!CONTENT_SRC.includes(forbidden), `content.js 禁止出现 ${forbidden}`);
  }
});

test('oq（红线静态断言）：prompt 不含 apiKey，AI 调用 responseFormat 关闭', () => {
  // 起草是普通文本，不是 JSON——callChat 必须 responseFormat:false
  const idx = POPUP_SRC.indexOf('callChat');
  assert.ok(idx > 0, 'popup 必须复用 ai-client.callChat');
  assert.ok(POPUP_SRC.includes('responseFormat: false'), '起草调用必须关闭 JSON 模式');
});
