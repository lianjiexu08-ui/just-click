/**
 * JustClick — 开放问题 AI 起草（迭代 8）
 *
 * 求职表单里的开放问题（「为什么想加入我们」/ cover letter / 「还有什么想补充的」）
 * 不是简历字段，匹配引擎刻意不填。本模块提供「AI 起草 → 人检查 → 确认填入」的三段式：
 *
 *   detectOpenQuestions(entries)  从学习流扫描结果里挑出疑似开放问题
 *   buildAnswerPrompt(question, resumeFields)  拼提示词（禁止编造、只输出正文）
 *   parseAnswer(content)  容错清洗 AI 输出
 *
 * 安全约束（与全项目一致）：
 *   - 起草结果**只在 popup 展示**，用户点「填入」后才走 JC_FILL_ONE 写进页面；
 *   - 填入只写值，不点提交（JC_FILL_ONE 的既有红线，tests/open-questions.test.js 静态断言）；
 *   - prompt 里只带简历已有字段，apiKey 只出现在 Authorization 头（ai-client 的既有红线）。
 *
 * 纯函数，不碰 DOM / chrome.* / 网络。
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

  var MAX_ANSWER_LEN = 2000;
  var MAX_FIELD_VALUE_LEN = 200;
  var MAX_RESUME_FIELDS = 30;
  var DEFAULT_WORD_LIMIT = 200;

  /** 开放问题的语义线索（中英双语，命中即视为「需要主观作答」） */
  var QUESTION_HINT =
    /为什么|原因|理由|动机|兴趣|介绍|谈谈|描述|补充|说明|其他想说|自我评价|职业规划|cover\s*letter|motivation|why\b|tell us|additional (info|information|comments?)|anything else|comments?|questions? for|about yourself/i;

  function isPlainObject(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  function text(value) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  }

  /** entry 的全部语义文本（label + 常见 attrs）拼起来过一次正则 */
  function semanticText(entry) {
    var attrs = isPlainObject(entry.attrs) ? entry.attrs : {};
    return [
      entry.label,
      attrs.placeholder,
      attrs.ariaLabel,
      attrs.name,
      attrs.id
    ]
      .map(text)
      .filter(Boolean)
      .join(' ');
  }

  /**
   * 从 JC_SCAN_FIELDS 的 entries 里挑出疑似开放问题。
   * 规则：
   *   - 所有可见 textarea 都是候选（求职表单里的长文本框几乎都是主观题）；
   *   - input 只有命中 QUESTION_HINT 才是候选（否则容易把「期望薪资」这种字段误报）。
   * 返回保持 entry 原样 + question（展示用题干）+ 稳定 id（按 selector 去重）。
   */
  function detectOpenQuestions(entries) {
    var list = Array.isArray(entries) ? entries : [];
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var entry = list[i];
      if (!isPlainObject(entry)) continue;
      var tag = text(entry.tag).toLowerCase();
      var type = text(entry.type).toLowerCase();
      var semantic = semanticText(entry);
      var isTextarea = tag === 'textarea' || type === 'textarea';
      if (!isTextarea && !QUESTION_HINT.test(semantic)) continue;

      var selector = text(entry.selector);
      var dedupeKey = (entry.frameLabel || '') + '|' + (selector || semantic);
      if (seen[dedupeKey]) continue;
      seen[dedupeKey] = true;

      var question = text(entry.label) || text(entry.attrs && entry.attrs.placeholder) || '（无题干的开放问题）';
      out.push({
        id: 'oq_' + out.length,
        question: question,
        selector: selector,
        frameLabel: typeof entry.frameLabel === 'string' ? entry.frameLabel : '',
        isTextarea: isTextarea,
        entry: entry
      });
    }
    return out;
  }

  /**
   * 拼起草提示词。messages 直接给 ai-client.callChat 用。
   * @param {string} question 题干
   * @param {Array<{label:string, value:string}>} resumeFields 简历已有字段（label + value）
   * @param {{wordLimit?:number}} [opts]
   */
  function buildAnswerPrompt(question, resumeFields, opts) {
    var options = opts || {};
    var limit =
      typeof options.wordLimit === 'number' && options.wordLimit > 0
        ? Math.floor(options.wordLimit)
        : DEFAULT_WORD_LIMIT;

    var fields = Array.isArray(resumeFields) ? resumeFields : [];
    var lines = [];
    var used = 0;
    for (var i = 0; i < fields.length && used < MAX_RESUME_FIELDS; i++) {
      var f = fields[i];
      if (!isPlainObject(f)) continue;
      var value = text(f.value).slice(0, MAX_FIELD_VALUE_LEN);
      if (!value) continue;
      lines.push('- ' + (text(f.label) || '字段') + '：' + value);
      used++;
    }

    var q = text(question) || '（表单里的开放问题）';
    var user =
      '求职表单里有一个开放问题，请根据我的简历信息起草回答。\n\n' +
      '【问题】\n' + q + '\n\n' +
      '【我的简历信息】\n' + (lines.length ? lines.join('\n') : '（简历为空，请写一段通用且谦逊的回答）') + '\n\n' +
      '【要求】\n' +
      '1. 用问题的语言回答（中文问题用中文，英文问题用英文）；\n' +
      '2. 第一人称，语气真诚专业，不超过 ' + limit + ' 字；\n' +
      '3. 只能使用简历信息里的事实，禁止编造公司名、数字、经历；\n' +
      '4. 只输出回答正文，不要解释、不要标题、不要引号。';

    return {
      question: q,
      wordLimit: limit,
      messages: [
        {
          role: 'system',
          content: '你是求职申请助手，起草的文本会由求职者本人检查修改后才提交。'
        },
        { role: 'user', content: user }
      ]
    };
  }

  /**
   * 清洗 AI 输出：剥代码围栏 / 包围引号 / 「回答：」前缀，压空行，超长截断。
   * @returns {{ok:boolean, text:string, truncated:boolean}}
   */
  function parseAnswer(content) {
    var out = typeof content === 'string' ? content : '';
    out = out.replace(/^\s*```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '');
    out = out.trim();
    // 剥成对的包围引号（中文弯引号 / 英文直引号）
    if (out.length >= 2) {
      var first = out.charAt(0);
      var last = out.charAt(out.length - 1);
      var pairs = { '"': '"', '\'': '\'', '“': '”', '「': '」', '『': '』' };
      if (pairs[first] && pairs[first] === last) out = out.slice(1, -1).trim();
    }
    out = out.replace(/^(回答|答案|Answer|Response)\s*[:：]\s*/i, '');
    out = out.replace(/\n{3,}/g, '\n\n').trim();
    if (!out) return { ok: false, text: '', truncated: false };
    var truncated = out.length > MAX_ANSWER_LEN;
    if (truncated) out = out.slice(0, MAX_ANSWER_LEN) + '…';
    return { ok: true, text: out, truncated: truncated };
  }

  return {
    MAX_ANSWER_LEN: MAX_ANSWER_LEN,
    QUESTION_HINT: QUESTION_HINT,
    detectOpenQuestions: detectOpenQuestions,
    buildAnswerPrompt: buildAnswerPrompt,
    parseAnswer: parseAnswer
  };
});
