/**
 * JustClick — 按模块分组感知填充（迭代 9 需求 2）
 *
 * 「开始时间」「描述」「名称」在教育 / 实习 / 项目里都会出现，只看 label 区分不了。
 * 本文件提供两个纯函数，把 content script 抽出的「字段描述符」按所属模块与记录序号分组：
 *
 *   - classifySection(title)：中英词典判断模块（education / work / project，其余 null）。
 *   - groupRecords(descriptors)：根据 sectionTitle / containerSignature / containerOrdinal
 *     算出 [{module, index, fields}]，index 是 0 基的记录序号（第 index+1 条）。
 *
 * 其余函数（取值、路径展示、槽位不足提示、用户规则 target 解析）都是无 DOM / 无 chrome.*
 * 的纯函数，content / field-matcher / 单测共用同一段代码。
 *
 * UMD 双模导出，禁止 ES module 语法（MV3 content script 不能直接 import）。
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

  var SECTION_MODULES = ['education', 'work', 'project'];

  /**
   * 与 resume-schema 保持同源的字段表。浏览器里 resume-schema 先加载并挂到 JC 上，
   * 这里优先复用；拿不到（例如 Node 单独 require）时退回这份内置副本。
   */
  var SECTION_FIELDS_FALLBACK = {
    education: ['school', 'major', 'degree', 'start', 'end', 'gpa'],
    work: ['company', 'title', 'start', 'end', 'description'],
    project: ['name', 'role', 'start', 'end', 'description']
  };

  var MODULE_LABELS = {
    education: '教育经历',
    work: '实习/工作经历',
    project: '项目经历'
  };

  /**
   * v2 单值 key → sections.education[0].* 的别名（与 resume-schema.SECTION_ALIASES 同源）。
   * 浏览器里 resume-schema 先加载并挂到 JC 上，这里优先复用；拿不到时退回内置副本。
   */
  var SECTION_ALIASES_FALLBACK = {
    school: { module: 'education', field: 'school' },
    major: { module: 'education', field: 'major' },
    degree: { module: 'education', field: 'degree' },
    education: { module: 'education', field: 'degree' },
    graduation_year: { module: 'education', field: 'end' }
  };

  function sectionAliasTable() {
    if (typeof globalThis !== 'undefined' && globalThis.JC && globalThis.JC.SECTION_ALIASES) {
      return globalThis.JC.SECTION_ALIASES;
    }
    if (typeof require === 'function') {
      try {
        var schema = require('./resume-schema.js');
        if (schema && schema.SECTION_ALIASES) return schema.SECTION_ALIASES;
      } catch (e) {
        void e;
      }
    }
    return SECTION_ALIASES_FALLBACK;
  }

  var SECTION_FIELD_LABELS = {
    school: '学校',
    major: '专业',
    degree: '学历',
    start: '开始时间',
    end: '结束时间',
    gpa: 'GPA',
    company: '公司',
    title: '职位',
    description: '描述',
    name: '项目名称',
    role: '角色'
  };

  function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function sectionFields() {
    if (typeof globalThis !== 'undefined' && globalThis.JC && globalThis.JC.SECTION_FIELDS) {
      return globalThis.JC.SECTION_FIELDS;
    }
    if (typeof require === 'function') {
      try {
        var schema = require('./resume-schema.js');
        if (schema && schema.SECTION_FIELDS) return schema.SECTION_FIELDS;
      } catch (e) {
        void e;
      }
    }
    return SECTION_FIELDS_FALLBACK;
  }

  function fieldsForModule(module) {
    var table = sectionFields();
    return Array.isArray(table[module]) ? table[module] : [];
  }

  /** 归一化：小写、去空白与标点、保留中日韩字符、字母与数字（与 field-matcher 一致） */
  function normalizeTitle(value) {
    if (typeof value !== 'string') return '';
    return value
      .toLowerCase()
      .replace(/[\s\u00a0]+/g, '')
      .replace(/[^0-9a-z\u4e00-\u9fff\u3040-\u30ff]/g, '');
  }

  function containsAny(norm, tokens) {
    for (var i = 0; i < tokens.length; i++) {
      if (norm.indexOf(tokens[i]) !== -1) return true;
    }
    return false;
  }

  /**
   * 模块词典（PRD 迭代 9 需求 2）：
   *   教育经历 / 教育背景 / Education → education
   *   工作经历 / 实习经历 / Work Experience / Employment → work
   *   项目经历 / Projects → project
   * 其余返回 null。检查顺序固定，保证同样输入永远得到同样结果。
   *
   * 判定刻意保守（避免页面大标题「2026 暑期实习网申」「项目经理岗位申请」「工作意向」误触发）：
   *   - 中文只认完整词组，不认「工作 / 实习 / 项目」这类单词；
   *   - 英文按整词匹配（\bprojects\b 不会命中 project manager）；
   *   - 标题过长（归一化后 > MAX_TITLE_LENGTH）视为页面标题 / 说明文字，不分类。
   */
  var MAX_TITLE_LENGTH = 24;

  var SECTION_TOKENS = {
    education: ['教育经历', '教育背景'],
    work: ['工作经历', '实习经历'],
    project: ['项目经历', '项目经验']
  };

  var SECTION_EN_PATTERNS = {
    education: [/\beducation(al)?(\s+(background|history|experience))?\b/i],
    work: [/\bwork\s+experience\b/i, /\bwork\s+history\b/i, /\bemployment(\s+history)?\b/i, /\binternships?\s+experience\b/i],
    project: [/\bprojects\b/i, /\bproject\s+experience\b/i]
  };

  function matchesEnglish(title, patterns) {
    for (var i = 0; i < patterns.length; i++) {
      if (patterns[i].test(title)) return true;
    }
    return false;
  }

  function classifySection(title) {
    var norm = normalizeTitle(title);
    if (!norm || norm.length > MAX_TITLE_LENGTH) return null;
    var raw = String(title);
    var order = SECTION_MODULES;
    for (var i = 0; i < order.length; i++) {
      var module = order[i];
      if (containsAny(norm, SECTION_TOKENS[module]) || matchesEnglish(raw, SECTION_EN_PATTERNS[module])) {
        return module;
      }
    }
    return null;
  }

  /**
   * 把描述符按模块与记录序号分组。
   *
   * @param {Array} descriptors 每个元素可带 sectionTitle / containerSignature / containerOrdinal
   * @returns {Array<{module:string, index:number, fields:Array}>} index 为 0 基记录序号
   *
   * 规则：
   *   - sectionTitle 分类不出模块的描述符不进任何组；
   *   - containerOrdinal ≥ 1 时 index = ordinal - 1（第 i 个槽位对应第 i 条记录）；
   *   - 没有重复容器（containerOrdinal 缺失 / < 1）时按单槽处理，index = 0；
   *   - containerSignature 参与分组键：同一模块下不同结构指纹的容器各自成组。
   */
  function groupRecords(descriptors) {
    var list = Array.isArray(descriptors) ? descriptors : [];
    var groups = [];
    var byKey = Object.create(null);

    for (var i = 0; i < list.length; i++) {
      var desc = list[i];
      if (!desc || typeof desc !== 'object') continue;
      var module = classifySection(desc.sectionTitle);
      if (!module) continue;

      var ordinal =
        typeof desc.containerOrdinal === 'number' && isFinite(desc.containerOrdinal) && desc.containerOrdinal >= 1
          ? Math.floor(desc.containerOrdinal)
          : 1;
      var index = ordinal - 1;
      var signature = typeof desc.containerSignature === 'string' ? desc.containerSignature : '';
      var key = module + '\u0000' + signature + '\u0000' + index;

      var group = byKey[key];
      if (!group) {
        group = { module: module, index: index, fields: [] };
        byKey[key] = group;
        groups.push(group);
      }
      group.fields.push(desc);
    }

    var order = { education: 0, work: 1, project: 2 };
    groups.sort(function (a, b) {
      var ma = typeof order[a.module] === 'number' ? order[a.module] : 9;
      var mb = typeof order[b.module] === 'number' ? order[b.module] : 9;
      if (ma !== mb) return ma - mb;
      return a.index - b.index;
    });
    return groups;
  }

  /** 取某模块某条记录的某个子字段值（类型容错，返回字符串） */
  function sectionFieldValue(sections, module, index, field) {
    if (!isPlainObject(sections)) return '';
    var list = sections[module];
    if (!Array.isArray(list)) return '';
    var record = list[index];
    if (!isPlainObject(record)) return '';
    var value = record[field];
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && isFinite(value)) return String(value);
    return '';
  }

  function sectionModuleLabel(module) {
    return MODULE_LABELS[module] || module || '';
  }

  function sectionFieldLabel(_module, field) {
    return SECTION_FIELD_LABELS[field] || field || '';
  }

  /**
   * 组内填了 education[0].* 后，对应的 v2 单值别名 key（school / major / degree / …）
   * 也应视为已填，避免报告里同一份数据既出现在「已填」又出现在「未匹配」。
   */
  function sectionFlatAliases(module, index, field) {
    if (module !== 'education' || index !== 0) return [];
    var table = sectionAliasTable();
    var out = [];
    for (var flatKey in table) {
      if (!Object.prototype.hasOwnProperty.call(table, flatKey)) continue;
      var spec = table[flatKey];
      if (spec && spec.module === 'education' && spec.field === field) out.push(flatKey);
    }
    return out;
  }

  /** key 是否是 v2 单值别名（school / major / degree / …，取值来自 education[0]） */
  function isSectionAliasKey(key) {
    if (typeof key !== 'string' || !key) return false;
    return Object.prototype.hasOwnProperty.call(sectionAliasTable(), key);
  }

  /** 报告 / 预览里的路径：教育经历 › 第 2 条 › 学校 */
  function recordPath(module, index, field) {
    return sectionModuleLabel(module) + ' › 第 ' + (index + 1) + ' 条 › ' + sectionFieldLabel(module, field);
  }

  /**
   * 解析用户规则 target 的模块路径形式。
   *   education[*].school → {module:'education', field:'school', index:null}
   *   work[0].company     → {module:'work', field:'company', index:0}
   * 非模块路径（school / fullName 等）返回 null。
   */
  var SECTION_TARGET_RE = /^([a-z][a-z0-9_]*)\[(\*|\d+)\]\.([a-z][a-z0-9_]*)$/;

  function parseSectionTarget(target) {
    if (typeof target !== 'string') return null;
    var match = SECTION_TARGET_RE.exec(target.trim());
    if (!match) return null;
    if (SECTION_MODULES.indexOf(match[1]) === -1) return null;
    return {
      module: match[1],
      field: match[3],
      index: match[2] === '*' ? null : parseInt(match[2], 10)
    };
  }

  /**
   * 槽位不足统计：页面有 k 个槽位、简历有 n 条时，n > k 的模块生成一条提示。
   * 不自动点「添加」按钮 —— 只提示用户手动添加后再点一键填充。
   *
   * @param {Object} sections 简历的 sections（{education:[], work:[], project:[]}）
   * @param {Array} groups groupRecords 的输出（页面槽位）
   * @returns {Array<{module,label,slots,records,unfilled,message}>}
   */
  function computeSectionShortages(sections, groups) {
    var out = [];
    if (!isPlainObject(sections)) return out;

    var slots = Object.create(null);
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      if (!group || typeof group.module !== 'string') continue;
      var k = group.index + 1;
      if (typeof slots[group.module] !== 'number' || slots[group.module] < k) slots[group.module] = k;
    }

    for (var module in slots) {
      if (!Object.prototype.hasOwnProperty.call(slots, module)) continue;
      var list = sections[module];
      var n = Array.isArray(list) ? list.length : 0;
      var pageSlots = slots[module];
      if (n > pageSlots) {
        var unfilled = n - pageSlots;
        out.push({
          module: module,
          label: sectionModuleLabel(module),
          slots: pageSlots,
          records: n,
          unfilled: unfilled,
          message:
            sectionModuleLabel(module) +
            '还有 ' +
            unfilled +
            ' 条未填：请在页面点『添加』后再点一键填充'
        });
      }
    }

    var order = { education: 0, work: 1, project: 2 };
    out.sort(function (a, b) {
      var ma = typeof order[a.module] === 'number' ? order[a.module] : 9;
      var mb = typeof order[b.module] === 'number' ? order[b.module] : 9;
      return ma - mb;
    });
    return out;
  }

  return {
    SECTION_MODULES: SECTION_MODULES,
    SECTION_FIELDS: sectionFields(),
    SECTION_FIELD_LABELS: SECTION_FIELD_LABELS,
    MAX_TITLE_LENGTH: MAX_TITLE_LENGTH,
    fieldsForModule: fieldsForModule,
    normalizeTitle: normalizeTitle,
    classifySection: classifySection,
    groupRecords: groupRecords,
    sectionFieldValue: sectionFieldValue,
    sectionModuleLabel: sectionModuleLabel,
    sectionFieldLabel: sectionFieldLabel,
    sectionFlatAliases: sectionFlatAliases,
    isSectionAliasKey: isSectionAliasKey,
    recordPath: recordPath,
    parseSectionTarget: parseSectionTarget,
    computeSectionShortages: computeSectionShortages
  };
});
