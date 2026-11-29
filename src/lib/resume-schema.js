/**
 * JustClick — 简历数据模型（schema / 校验 / 导入导出）
 *
 * 该文件同时用于三种运行环境：
 *   1. content script（浏览器，挂到 globalThis.JC）
 *   2. popup / options 页（普通 <script>）
 *   3. Node 单元测试（require）
 * 因此使用 UMD 双模导出，禁止使用 ES module 语法。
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

  var RESUME_VERSION = 3;

  var CUSTOM_KEY_MAX = 40;
  var CUSTOM_LABEL_MAX = 40;
  var CUSTOM_VALUE_MAX = 2000;
  var CUSTOM_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

  /** basics 下的可填文本字段 */
  var BASICS_KEYS = [
    'firstName',
    'lastName',
    'fullName',
    'email',
    'phone',
    'city',
    'address',
    'linkedin',
    'github',
    'website'
  ];

  /** 顶层可填文本字段 */
  var TOP_KEYS = ['summary', 'experience'];

  /** 字段识别引擎与 UI 共用的字段顺序 */
  var FIELD_KEYS = [
    'fullName',
    'firstName',
    'lastName',
    'email',
    'phone',
    'city',
    'address',
    'linkedin',
    'github',
    'website',
    'summary'
  ];

  var FIELD_LABELS = {
    fullName: '姓名',
    firstName: '名',
    lastName: '姓',
    email: '邮箱',
    phone: '电话',
    city: '城市',
    address: '地址',
    linkedin: 'LinkedIn',
    github: 'GitHub',
    website: '个人网站',
    summary: '经历摘要'
  };

  /**
   * 迭代 5：字段 key 双向别名。
   *
   * 模板（template.js）里既有的预置项是 `degree` / `work_years`，而字段识别
   * 引擎的 canonical key 是 `education` / `experience_years`。两边都要能取到值：
   * resolveValue 取不到时按这张表回落，buildFillPlan 也复用同一张表。
   */
  var FIELD_KEY_ALIASES = {
    education: ['degree'],
    degree: ['education'],
    experience_years: ['work_years'],
    work_years: ['experience_years']
  };

  /**
   * 迭代 9（schema v3）：多段经历模型。
   *
   * - 三个模块：education / work（含实习）/ project。
   * - 每个模块最多 SECTION_MAX_RECORDS 条，每条带稳定 id。
   * - 日期统一 YYYY-MM；end 额外允许 'present'（至今）。
   * - v2 的单值 key（school / major / degree / graduation_year）是 education[0].* 的别名，
   *   因此 FIELD_KEY_ALIASES（education ↔ degree）与既有用户规则都不受影响。
   */
  var SECTION_MODULES = ['education', 'work', 'project'];
  var SECTION_MAX_RECORDS = 10;
  var SECTION_VALUE_MAX = 2000;

  var SECTION_FIELDS = {
    education: ['school', 'major', 'degree', 'start', 'end', 'gpa'],
    work: ['company', 'title', 'start', 'end', 'description'],
    project: ['name', 'role', 'start', 'end', 'description']
  };

  /** 三个模块的中文名（options 页 / AI 导入 / 校验错误共用） */
  var SECTION_LABELS = {
    education: '教育经历',
    work: '实习/工作经历',
    project: '项目经历'
  };

  /** 每个模块字段的中文名（options 页「经历」区与 AI 导入提示词共用） */
  var SECTION_FIELD_LABELS = {
    education: { school: '学校', major: '专业', degree: '学历', start: '开始时间', end: '结束时间', gpa: 'GPA' },
    work: { company: '公司', title: '职位', start: '开始时间', end: '结束时间', description: '工作描述' },
    project: { name: '项目名称', role: '担任角色', start: '开始时间', end: '结束时间', description: '项目描述' }
  };

  var SECTION_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

  /** v2 单值 key → sections.education[0].* 的别名 */
  var SECTION_ALIASES = {
    school: { module: 'education', field: 'school' },
    major: { module: 'education', field: 'major' },
    degree: { module: 'education', field: 'degree' },
    education: { module: 'education', field: 'degree' },
    graduation_year: { module: 'education', field: 'end' }
  };

  /** options 页的表单配置（顺序即渲染顺序） */
  var FORM_FIELDS = [
    { path: 'basics.fullName', key: 'fullName', label: '姓名', placeholder: '张三 / San Zhang' },
    { path: 'basics.firstName', key: 'firstName', label: '名（First name）', placeholder: 'San' },
    { path: 'basics.lastName', key: 'lastName', label: '姓（Last name）', placeholder: 'Zhang' },
    { path: 'basics.email', key: 'email', label: '邮箱', placeholder: 'san.zhang@example.com', type: 'email' },
    { path: 'basics.phone', key: 'phone', label: '电话', placeholder: '+86 138 0000 0000', type: 'tel' },
    { path: 'basics.city', key: 'city', label: '城市', placeholder: '上海' },
    { path: 'basics.address', key: 'address', label: '地址', placeholder: '上海市徐汇区某路 100 号' },
    { path: 'basics.linkedin', key: 'linkedin', label: 'LinkedIn', placeholder: 'https://www.linkedin.com/in/xxx' },
    { path: 'basics.github', key: 'github', label: 'GitHub', placeholder: 'https://github.com/xxx' },
    { path: 'basics.website', key: 'website', label: '个人网站 / 作品集', placeholder: 'https://xxx.dev' },
    { path: 'summary', key: 'summary', label: '经历摘要', placeholder: '5 年前端经验，负责……', multiline: true }
  ];

  function isPlainObject(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  /** 清理用户输入：去控制字符、折叠空白、trim */
  function sanitizeText(value) {
    if (typeof value === 'number' && isFinite(value)) value = String(value);
    if (typeof value !== 'string') return '';
    return value
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * label → key：小写、非 [a-z0-9] 折叠成下划线、去首尾下划线。
   * 纯中文会得到空串，此时由调用方补 key 或走 nextCustomKey 的兜底编号。
   */
  function slugifyKey(label) {
    if (typeof label !== 'string') return '';
    return label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  /** 是否含中日韩字符（用于决定姓名拼接顺序与分隔符） */
  function isCjkText(text) {
    return /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/.test(typeof text === 'string' ? text : '');
  }

  /**
   * 姓名自动拼接：中文习惯「姓 + 名」不留空格（张 + 三 = 张三），
   * 拉丁字母习惯「名 姓」（San + Zhang = San Zhang，与迭代 1 行为一致，避免回归）。
   * 只有一边有值时直接返回那一边。
   */
  function composeFullName(firstName, lastName) {
    var first = sanitizeText(firstName);
    var last = sanitizeText(lastName);
    if (!first && !last) return '';
    if (!first) return last;
    if (!last) return first;
    if (isCjkText(first) || isCjkText(last)) return last + first;
    return first + ' ' + last;
  }

  /** 生成 custom_field_1/2… 形式的兜底 key，existing 可以是 key 数组或字段数组 */
  function nextCustomKey(existing) {
    var used = Object.create(null);
    var list = Array.isArray(existing) ? existing : [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var key = typeof item === 'string' ? item : item && typeof item.key === 'string' ? item.key : '';
      if (key) used[key] = true;
    }
    var n = 1;
    while (used['custom_field_' + n]) n++;
    return 'custom_field_' + n;
  }

  function isBuiltinFieldKey(key) {
    return FIELD_KEYS.indexOf(key) !== -1;
  }

  /** 只返回结构上有 key 的自定义字段；合法性由 validateResume 负责 */
  function customFieldKeys(resume) {
    if (!isPlainObject(resume) || !Array.isArray(resume.customFields)) return [];
    var out = [];
    for (var i = 0; i < resume.customFields.length; i++) {
      var field = resume.customFields[i];
      if (isPlainObject(field) && typeof field.key === 'string' && field.key) out.push(field.key);
    }
    return out;
  }

  /** 内置 ∪ 自定义，内置在前（UI 下拉与 notFound 统计都依赖这个顺序） */
  function getFieldKeys(resume) {
    var out = FIELD_KEYS.slice();
    var customs = customFieldKeys(resume);
    for (var i = 0; i < customs.length; i++) {
      if (out.indexOf(customs[i]) === -1) out.push(customs[i]);
    }
    return out;
  }

  /** key → 展示名；未知 key 原样返回，便于排查规则写错目标 */
  function labelFor(resume, key) {
    if (typeof key !== 'string' || !key) return '';
    if (Object.prototype.hasOwnProperty.call(FIELD_LABELS, key)) return FIELD_LABELS[key];
    if (isPlainObject(resume) && Array.isArray(resume.customFields)) {
      for (var i = 0; i < resume.customFields.length; i++) {
        var field = resume.customFields[i];
        if (isPlainObject(field) && field.key === key && typeof field.label === 'string') return field.label;
      }
    }
    return key;
  }

  function createEmptyResume() {
    var basics = {};
    for (var i = 0; i < BASICS_KEYS.length; i++) basics[BASICS_KEYS[i]] = '';
    var resume = {
      version: RESUME_VERSION,
      basics: basics,
      customFields: [],
      // 迭代 9：多段经历（教育 / 实习工作 / 项目）
      sections: { education: [], work: [], project: [] },
      updatedAt: null,
      // 迭代 3：用户手改过 fullName 后不再被「姓 + 名」自动覆盖
      fullNameManual: false,
      // 迭代 3：模板预置项只播种一次，删掉后不再自动长回来
      presetsSeeded: false
    };
    for (var j = 0; j < TOP_KEYS.length; j++) resume[TOP_KEYS[j]] = '';
    return resume;
  }

  /**
   * 自定义字段的分组 id（迭代 3 模板用 basic/intent/extra）。
   * 只做保守的白名单式校验：不认识的分组直接丢掉，交给模板落到默认组。
   */
  var CUSTOM_GROUP_RE = /^[a-z][a-z0-9_]{0,19}$/;
  var DEFAULT_CUSTOM_GROUP = 'extra';

  function normalizeCustomGroup(value) {
    if (typeof value !== 'string') return '';
    var group = value.trim().toLowerCase();
    return CUSTOM_GROUP_RE.test(group) ? group : '';
  }

  /**
   * 迁移阶段只做「形状归一」，不剔除非法项：validateResume 还要靠原始条目
   * 报出具体哪一条为什么不合法。
   */
  function migrateCustomFields(rawList) {
    if (!Array.isArray(rawList)) return [];
    var out = [];
    for (var i = 0; i < rawList.length; i++) {
      var item = rawList[i];
      if (!isPlainObject(item)) continue;
      var key = typeof item.key === 'string' ? item.key.trim() : '';
      var label =
        typeof item.label === 'string'
          ? sanitizeText(item.label)
          : typeof item.label === 'number' && isFinite(item.label)
            ? String(item.label)
            : '';
      var value =
        typeof item.value === 'string'
          ? item.value
          : typeof item.value === 'number' && isFinite(item.value)
            ? String(item.value)
            : '';
      var group = normalizeCustomGroup(item.group);
      var entry = { key: key, label: label, value: value };
      if (group) entry.group = group;
      if (item.preset === true) entry.preset = true;
      out.push(entry);
    }
    return out;
  }

  /** 严格校验自定义字段：非法项剔除并给 warning，重复 key 只保留第一条 */
  function validateCustomFields(rawList) {
    var fields = [];
    var warnings = [];
    var seen = Object.create(null);
    if (!Array.isArray(rawList)) return { fields: fields, warnings: warnings };

    for (var i = 0; i < rawList.length; i++) {
      var item = rawList[i];
      if (!isPlainObject(item)) {
        warnings.push('自定义字段 #' + (i + 1) + ' 不是对象，已忽略');
        continue;
      }
      var key = typeof item.key === 'string' ? item.key.trim() : '';
      var label =
        typeof item.label === 'string'
          ? sanitizeText(item.label)
          : typeof item.label === 'number' && isFinite(item.label)
            ? String(item.label)
            : '';
      var problems = [];

      if (!key) problems.push('key 不能为空');
      else if (!CUSTOM_KEY_RE.test(key)) problems.push('key 需匹配 ' + CUSTOM_KEY_RE.source);
      else if (isBuiltinFieldKey(key)) problems.push('不能与内置字段重名');
      if (!label) problems.push('label 必填');
      else if (label.length > CUSTOM_LABEL_MAX) problems.push('label 不能超过 ' + CUSTOM_LABEL_MAX + ' 字');

      var rawValue = item.value;
      if (
        rawValue !== undefined &&
        rawValue !== null &&
        typeof rawValue !== 'string' &&
        typeof rawValue !== 'number'
      ) {
        problems.push('value 必须是字符串');
      }
      if (key && seen[key]) problems.push('key 重复');

      if (problems.length) {
        warnings.push('自定义字段「' + (label || key || '#' + (i + 1)) + '」已忽略：' + problems.join('；'));
        continue;
      }

      var value = typeof rawValue === 'number' ? String(rawValue) : typeof rawValue === 'string' ? rawValue : '';
      if (value.length > CUSTOM_VALUE_MAX) {
        value = value.slice(0, CUSTOM_VALUE_MAX);
        warnings.push('自定义字段「' + label + '」的 value 超过 ' + CUSTOM_VALUE_MAX + ' 字符，已截断');
      }
      seen[key] = true;
      var entry = { key: key, label: label, value: value };
      var group = normalizeCustomGroup(item.group);
      if (group) entry.group = group;
      if (item.preset === true) entry.preset = true;
      fields.push(entry);
    }
    return { fields: fields, warnings: warnings };
  }

  /* ------------------------------------------------------------ 迭代 9：sections 迁移 */

  /** 「毕业年份」这类单值年份 → YYYY-06（中国校招默认 6 月毕业） */
  function yearToMonth(value) {
    var text = sanitizeText(value);
    var match = /(19|20)\d{2}/.exec(text);
    return match ? match[0] + '-06' : '';
  }

  /** 读取 v2 单值 key（school / major / degree / education / graduation_year） */
  function legacyEducationValues(resume) {
    function pick(key) {
      return sanitizeText(customFieldValue(resume, key));
    }
    return {
      school: pick('school'),
      major: pick('major'),
      degree: pick('degree') || pick('education'),
      graduationYear: pick('graduation_year')
    };
  }

  function hasLegacyEducation(legacy) {
    return !!(legacy.school || legacy.major || legacy.degree || legacy.graduationYear);
  }

  function buildLegacyEducationRecord(legacy) {
    return {
      id: 'edu-1',
      school: legacy.school,
      major: legacy.major,
      degree: legacy.degree,
      start: '',
      end: yearToMonth(legacy.graduationYear),
      gpa: ''
    };
  }

  function sectionFieldKeys(module) {
    return SECTION_FIELDS[module] || [];
  }

  function nextSectionId(module, usedIds) {
    var prefix = module === 'education' ? 'edu' : module === 'work' ? 'work' : 'proj';
    var n = 1;
    while (Object.prototype.hasOwnProperty.call(usedIds, prefix + '-' + n)) n++;
    return prefix + '-' + n;
  }

  /**
   * 形状归一：只保留本模块字段、补齐稳定 id、截断到 SECTION_MAX_RECORDS 条。
   * 合法性（条数上限、日期格式、字段长度）由 validateSections 负责报错。
   */
  function migrateSectionRecords(module, rawList) {
    var fields = sectionFieldKeys(module);
    var list = Array.isArray(rawList) ? rawList : [];
    var out = [];
    var usedIds = Object.create(null);

    // 先登记已有 id，避免新生成的 id 与已有 id 撞车
    for (var i = 0; i < list.length && i < SECTION_MAX_RECORDS; i++) {
      var item = list[i];
      if (isPlainObject(item) && typeof item.id === 'string') {
        var existingId = sanitizeText(item.id);
        if (existingId) usedIds[existingId] = true;
      }
    }

    for (var j = 0; j < list.length && j < SECTION_MAX_RECORDS; j++) {
      var raw = list[j];
      if (!isPlainObject(raw)) continue;
      var record = { id: typeof raw.id === 'string' ? sanitizeText(raw.id) : '' };
      for (var f = 0; f < fields.length; f++) {
        var key = fields[f];
        var value = raw[key];
        record[key] =
          typeof value === 'string'
            ? sanitizeText(value)
            : typeof value === 'number' && isFinite(value)
              ? String(value)
              : '';
      }
      if (!record.id) record.id = nextSectionId(module, usedIds);
      usedIds[record.id] = true;
      out.push(record);
    }
    return out;
  }

  /**
   * 归一化 sections，并完成 v2 → v3 的 education[0] 播种。
   * 播种只在「从 < v3 版本迁移过来」且 education 为空时发生（幂等）：
   * 已经是 v3 的用户删掉最后一条教育记录后，不会从旧单值字段复活。
   */
  function migrateSections(raw, resume, seedLegacy) {
    var rawSections = isPlainObject(raw) ? raw : {};
    var education = migrateSectionRecords('education', rawSections.education);
    var work = migrateSectionRecords('work', rawSections.work);
    var project = migrateSectionRecords('project', rawSections.project);

    if (resume && education.length === 0 && seedLegacy !== false) {
      var legacy = legacyEducationValues(resume);
      if (hasLegacyEducation(legacy)) {
        education = [buildLegacyEducationRecord(legacy)];
      }
    }

    return { education: education, work: work, project: project };
  }

  /**
   * 容错迁移：把 v1 扁平结构（{name, email, ...}）或残缺结构补成当前 schema。
   * 不做类型校验，校验由 validateResume 负责。
   */
  function migrateResume(raw) {
    var out = createEmptyResume();
    if (!isPlainObject(raw)) return out;

    var basicsSrc = isPlainObject(raw.basics) ? raw.basics : {};
    // v1 兼容：顶层直接放 name/email/phone/...
    var flatAliases = {
      firstName: ['firstName', 'first_name', 'firstname'],
      lastName: ['lastName', 'last_name', 'lastname'],
      fullName: ['fullName', 'full_name', 'name'],
      email: ['email', 'mail'],
      phone: ['phone', 'mobile', 'tel'],
      city: ['city'],
      address: ['address'],
      linkedin: ['linkedin'],
      github: ['github'],
      website: ['website', 'homepage', 'portfolio']
    };

    for (var i = 0; i < BASICS_KEYS.length; i++) {
      var key = BASICS_KEYS[i];
      var aliases = flatAliases[key] || [key];
      var picked = '';
      for (var a = 0; a < aliases.length; a++) {
        var alias = aliases[a];
        if (basicsSrc[alias] !== undefined && basicsSrc[alias] !== null && basicsSrc[alias] !== '') {
          picked = basicsSrc[alias];
          break;
        }
        if (raw[alias] !== undefined && raw[alias] !== null && raw[alias] !== '') {
          picked = raw[alias];
          break;
        }
      }
      // sanitizeText 对 number 会转字符串，对其它类型返回 ''，类型错误由 validateResume 另行报错
      out.basics[key] = sanitizeText(picked);
    }

    for (var t = 0; t < TOP_KEYS.length; t++) {
      var tk = TOP_KEYS[t];
      var tv = raw[tk];
      if (typeof tv === 'string') out[tk] = sanitizeText(tv);
      else if (tv === undefined || tv === null) out[tk] = '';
      else out[tk] = tv; // 保留原始值，交给 validateResume 报错
    }

    out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
    out.customFields = migrateCustomFields(raw.customFields);
    out.fullNameManual = raw.fullNameManual === true;
    out.presetsSeeded = raw.presetsSeeded === true;
    // 只在从 < v3（或没有 version）迁移过来时播种 legacy 教育字段；v3 用户删掉记录后不复活
    var legacySeed = !(typeof raw.version === 'number' && raw.version >= 3);
    out.sections = migrateSections(raw.sections, out, legacySeed);
    return out;
  }

  /* ------------------------------------------------------------ 迭代 9：sections 校验 */

  function validateSectionDate(value, allowPresent) {
    var text = sanitizeText(value);
    if (!text) return true;
    if (allowPresent && text === 'present') return true;
    return SECTION_DATE_RE.test(text);
  }

  /**
   * 严格校验 sections：条数上限、日期格式、字段长度。
   * 只报错不截断（迁移函数已做形状归一），让调用方看到具体是哪一条不合法。
   */
  function validateSections(raw) {
    var errors = [];
    if (raw === undefined || raw === null) return { errors: errors };
    if (!isPlainObject(raw)) {
      errors.push('sections 必须是对象');
      return { errors: errors };
    }

    for (var m = 0; m < SECTION_MODULES.length; m++) {
      var module = SECTION_MODULES[m];
      var label = SECTION_LABELS[module];
      var list = raw[module];
      if (list === undefined || list === null) continue;
      if (!Array.isArray(list)) {
        errors.push('sections.' + module + ' 必须是数组');
        continue;
      }
      if (list.length > SECTION_MAX_RECORDS) {
        errors.push(label + '最多 ' + SECTION_MAX_RECORDS + ' 条，当前 ' + list.length + ' 条');
      }
      var fields = SECTION_FIELDS[module];
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        var where = label + '第 ' + (i + 1) + ' 条';
        if (!isPlainObject(item)) {
          errors.push(where + '不是对象');
          continue;
        }
        for (var f = 0; f < fields.length; f++) {
          var key = fields[f];
          var value = item[key];
          if (value === undefined || value === null) continue;
          if (typeof value !== 'string' && typeof value !== 'number') {
            errors.push(where + '.' + key + ' 必须是字符串');
            continue;
          }
          var text = typeof value === 'number' ? String(value) : value;
          if (key === 'start') {
            if (!validateSectionDate(text, false)) {
              errors.push(where + '.start 需为 YYYY-MM');
            }
          } else if (key === 'end') {
            if (!validateSectionDate(text, true)) {
              errors.push(where + '.end 需为 YYYY-MM 或 present');
            }
          } else if (text.length > SECTION_VALUE_MAX) {
            errors.push(where + '.' + key + ' 不能超过 ' + SECTION_VALUE_MAX + ' 字符');
          }
        }
      }
    }
    return { errors: errors };
  }

  /**
   * 校验并规整简历数据。
   * @returns {{ok: boolean, resume: object, errors: string[], warnings: string[]}}
   */
  function validateResume(raw) {
    var errors = [];
    var warnings = [];

    if (!isPlainObject(raw)) {
      return {
        ok: false,
        resume: createEmptyResume(),
        errors: ['简历数据必须是一个 JSON 对象'],
        warnings: warnings
      };
    }

    if (raw.version !== undefined && raw.version !== null) {
      if (typeof raw.version !== 'number' || !isFinite(raw.version)) {
        errors.push('version 必须是数字');
      } else if (raw.version > RESUME_VERSION) {
        warnings.push('数据版本 ' + raw.version + ' 高于当前支持的 ' + RESUME_VERSION + '，仅导入已知字段');
      }
    }

    if (raw.basics !== undefined && !isPlainObject(raw.basics)) {
      errors.push('basics 必须是对象');
    }
    if (raw.customFields !== undefined && raw.customFields !== null && !Array.isArray(raw.customFields)) {
      errors.push('customFields 必须是数组');
    }

    errors = errors.concat(validateSections(raw.sections).errors);

    var resume = migrateResume(raw);
    var customs = validateCustomFields(raw.customFields);
    resume.customFields = customs.fields;
    warnings = warnings.concat(customs.warnings);

    // 类型复核：迁移过程会把非字符串压平，这里对明显错误的值补报错
    if (isPlainObject(raw.basics)) {
      for (var i = 0; i < BASICS_KEYS.length; i++) {
        var k = BASICS_KEYS[i];
        var v = raw.basics[k];
        if (v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number') {
          errors.push('basics.' + k + ' 必须是字符串');
        }
        if (typeof v === 'string' && v.length > 2000) {
          warnings.push('basics.' + k + ' 过长（' + v.length + ' 字符）已被截断');
          resume.basics[k] = resume.basics[k].slice(0, 2000);
        }
      }
    }
    for (var t = 0; t < TOP_KEYS.length; t++) {
      var tk = TOP_KEYS[t];
      if (raw[tk] !== undefined && raw[tk] !== null && typeof raw[tk] !== 'string') {
        errors.push(tk + ' 必须是字符串');
        resume[tk] = '';
      }
    }

    return { ok: errors.length === 0, resume: resume, errors: errors, warnings: warnings };
  }

  /** 是否存在至少一个可填字段 */
  function hasAnyData(resume) {
    if (!isPlainObject(resume)) return false;
    var keys = getFieldKeys(resume);
    for (var i = 0; i < keys.length; i++) {
      if (resolveValue(resume, keys[i])) return true;
    }
    return false;
  }

  /** 从 customFields 里取某个 key 的原始值（不做别名回落） */
  function customFieldValue(resume, key) {
    if (!isPlainObject(resume) || !Array.isArray(resume.customFields)) return '';
    for (var i = 0; i < resume.customFields.length; i++) {
      var field = resume.customFields[i];
      if (isPlainObject(field) && field.key === key) return field.value;
    }
    return '';
  }

  /** 迭代 9：把单值 key（school / major / degree / education / graduation_year）映射到 education[0].* */
  function sectionAliasValue(resume, fieldKey) {
    var spec = SECTION_ALIASES[fieldKey];
    if (!spec || !isPlainObject(resume) || !isPlainObject(resume.sections)) return '';
    var list = resume.sections[spec.module];
    if (!Array.isArray(list) || !isPlainObject(list[0])) return '';
    return sanitizeText(list[0][spec.field]);
  }

  /** 取某个字段最终要填入的值（含组合/回退规则） */
  function resolveValue(resume, fieldKey) {
    if (!isPlainObject(resume)) return '';
    var basics = isPlainObject(resume.basics) ? resume.basics : {};
    var v = '';
    switch (fieldKey) {
      case 'fullName':
        v = basics.fullName;
        // 用户手改过就不再用「姓 + 名」覆盖，哪怕他手动清空了
        if (!v && resume.fullNameManual !== true) {
          v = composeFullName(basics.firstName, basics.lastName);
        }
        break;
      case 'summary':
        v = resume.summary || resume.experience || '';
        break;
      case 'experience':
        v = resume.experience || resume.summary || '';
        break;
      default:
        // 自定义 key 只从 customFields 取值，绝不回落到 basics 的同名字段
        if (isBuiltinFieldKey(fieldKey)) {
          v = basics[fieldKey];
        } else {
          // 迭代 9：school / major / degree / education / graduation_year 是 education[0].* 的别名
          v = sectionAliasValue(resume, fieldKey);
          if (!v) v = sanitizeText(customFieldValue(resume, fieldKey));
          // 迭代 5：education ↔ degree、experience_years ↔ work_years 双向兼容
          if (!v) {
            var aliases = FIELD_KEY_ALIASES[fieldKey] || [];
            for (var a = 0; a < aliases.length; a++) {
              v = sanitizeText(customFieldValue(resume, aliases[a]));
              if (v) break;
            }
          }
        }
    }
    return sanitizeText(v);
  }

  /** 序列化为可导出的 JSON 文本 */
  function exportJSON(resume) {
    var checked = validateResume(resume);
    var out = checked.resume;
    out.version = RESUME_VERSION;
    out.updatedAt = new Date().toISOString();
    return JSON.stringify(out, null, 2);
  }

  /* ------------------------------------------------------------ 迭代 9：日期字段格式化 */

  /**
   * 把简历里的日期值解析成 {year, month}。
   * 只接受 YYYY-MM；present（至今）与非法值一律返回 null，由调用方决定怎么处理。
   */
  function parseYearMonth(value) {
    var text = sanitizeText(value);
    if (!text || text.toLowerCase() === 'present') return null;
    var match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
    if (!match) return null;
    return { year: match[1], month: match[2] };
  }

  /** 从 placeholder 里识别文本型日期框的格式；不认识返回 null */
  function detectDateFormat(placeholder) {
    var ph = typeof placeholder === 'string' ? placeholder : '';
    if (!ph) return null;
    if (/YYYY\s*年/.test(ph)) return 'YYYY年MM月';
    if (ph.indexOf('YYYY/MM') !== -1 || ph.indexOf('YYYY/M') !== -1) return 'YYYY/MM';
    if (ph.indexOf('YYYY.MM') !== -1 || ph.indexOf('YYYY.M') !== -1) return 'YYYY.MM';
    if (ph.indexOf('YYYY-MM') !== -1) return 'YYYY-MM';
    return null;
  }

  /**
   * 纯函数：按 placeholder 判断文本型日期框的格式，把 YYYY-MM 转成对应写法。
   * 支持 YYYY-MM / YYYY/MM / YYYY.MM / YYYY年MM月；present 或非法值返回空串。
   */
  function formatDateFor(placeholder, value) {
    var parsed = parseYearMonth(value);
    if (!parsed) return '';
    var format = detectDateFormat(placeholder);
    if (format === 'YYYY/MM') return parsed.year + '/' + parsed.month;
    if (format === 'YYYY.MM') return parsed.year + '.' + parsed.month;
    if (format === 'YYYY年MM月') return parsed.year + '年' + parsed.month + '月';
    return parsed.year + '-' + parsed.month;
  }

  /** 原生 type=month / type=date：month 写 YYYY-MM，date 写 YYYY-MM-01 */
  function formatDateForNative(type, value) {
    var parsed = parseYearMonth(value);
    if (!parsed) return '';
    var t = typeof type === 'string' ? type.toLowerCase() : '';
    if (t === 'date') return parsed.year + '-' + parsed.month + '-01';
    return parsed.year + '-' + parsed.month;
  }

  /** placeholder 是否声明了日期格式（用于判断文本框是不是日期框） */
  function isDateFormatPlaceholder(placeholder) {
    return detectDateFormat(placeholder) !== null;
  }

  /** 经历 end 的「至今」：不写值，进待填 */
  function isPresentDate(value) {
    return sanitizeText(value).toLowerCase() === 'present';
  }

  /**
   * 从 JSON 文本导入。
   * @returns {{ok: boolean, resume: object|null, errors: string[], warnings: string[]}}
   */
  function importJSON(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, resume: null, errors: ['内容为空'], warnings: [] };
    }
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return { ok: false, resume: null, errors: ['JSON 解析失败：' + e.message], warnings: [] };
    }
    var checked = validateResume(parsed);
    if (!checked.ok) {
      return { ok: false, resume: checked.resume, errors: checked.errors, warnings: checked.warnings };
    }
    return { ok: true, resume: checked.resume, errors: [], warnings: checked.warnings };
  }

  return {
    RESUME_VERSION: RESUME_VERSION,
    CUSTOM_KEY_MAX: CUSTOM_KEY_MAX,
    CUSTOM_LABEL_MAX: CUSTOM_LABEL_MAX,
    CUSTOM_VALUE_MAX: CUSTOM_VALUE_MAX,
    CUSTOM_KEY_RE: CUSTOM_KEY_RE,
    BASICS_KEYS: BASICS_KEYS,
    TOP_KEYS: TOP_KEYS,
    FIELD_KEYS: FIELD_KEYS,
    FIELD_LABELS: FIELD_LABELS,
    FIELD_KEY_ALIASES: FIELD_KEY_ALIASES,
    FORM_FIELDS: FORM_FIELDS,
    isPlainObject: isPlainObject,
    sanitizeText: sanitizeText,
    isCjkText: isCjkText,
    composeFullName: composeFullName,
    CUSTOM_GROUP_RE: CUSTOM_GROUP_RE,
    DEFAULT_CUSTOM_GROUP: DEFAULT_CUSTOM_GROUP,
    normalizeCustomGroup: normalizeCustomGroup,
    slugifyKey: slugifyKey,
    nextCustomKey: nextCustomKey,
    isBuiltinFieldKey: isBuiltinFieldKey,
    customFieldKeys: customFieldKeys,
    getFieldKeys: getFieldKeys,
    labelFor: labelFor,
    createEmptyResume: createEmptyResume,
    migrateResume: migrateResume,
    validateCustomFields: validateCustomFields,
    validateResume: validateResume,
    SECTION_MODULES: SECTION_MODULES,
    SECTION_MAX_RECORDS: SECTION_MAX_RECORDS,
    SECTION_VALUE_MAX: SECTION_VALUE_MAX,
    SECTION_FIELDS: SECTION_FIELDS,
    SECTION_LABELS: SECTION_LABELS,
    SECTION_FIELD_LABELS: SECTION_FIELD_LABELS,
    SECTION_DATE_RE: SECTION_DATE_RE,
    SECTION_ALIASES: SECTION_ALIASES,
    migrateSections: migrateSections,
    validateSections: validateSections,
    hasAnyData: hasAnyData,
    resolveValue: resolveValue,
    formatDateFor: formatDateFor,
    formatDateForNative: formatDateForNative,
    isDateFormatPlaceholder: isDateFormatPlaceholder,
    isPresentDate: isPresentDate,
    exportJSON: exportJSON,
    importJSON: importJSON
  };
});
