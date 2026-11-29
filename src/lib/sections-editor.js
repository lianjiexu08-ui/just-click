/**
 * JustClick — 多段经历编辑的纯逻辑（迭代 9A）
 *
 * options 页「经历」区只用这里的纯函数改简历，再交给 storage.saveResume 落盘，
 * 因此增 / 删 / 上移 / 下移 / 完整度都能在 Node 里直接单测，不碰 DOM、不碰 chrome.*。
 *
 *   - addSectionRecord(resume, module)        添加一条空记录（上限 10 条）
 *   - removeSectionRecord(resume, module, id) 删除指定 id 的记录
 *   - moveSectionRecord(resume, module, id, dir) 上移 / 下移
 *   - sectionCompleteness(sections)           每个模块的字段级完整度
 *
 * UMD 双模导出，禁止 ES module 语法（options 页用经典 <script> 加载）。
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

  var S = null;

  function schema() {
    if (S) return S;
    if (typeof globalThis !== 'undefined' && globalThis.JC && globalThis.JC.migrateResume) {
      S = globalThis.JC;
      return S;
    }
    if (typeof require === 'function') {
      S = require('./resume-schema.js');
      return S;
    }
    throw new Error('resume-schema 未加载');
  }

  function sectionIdPrefix(module) {
    return module === 'education' ? 'edu' : module === 'work' ? 'work' : 'proj';
  }

  /** 生成一个不与现有 id 撞车的稳定 id（edu-N / work-N / proj-N） */
  function newSectionId(module, list) {
    var used = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      if (list[i] && typeof list[i].id === 'string' && list[i].id) used[list[i].id] = true;
    }
    var prefix = sectionIdPrefix(module);
    var n = 1;
    while (Object.prototype.hasOwnProperty.call(used, prefix + '-' + n)) n++;
    return prefix + '-' + n;
  }

  /** 新建一条「字段全为空、带稳定 id」的记录 */
  function emptyRecord(module, list) {
    var S2 = schema();
    var fields = S2.SECTION_FIELDS[module] || [];
    var record = { id: newSectionId(module, list) };
    for (var i = 0; i < fields.length; i++) record[fields[i]] = '';
    return record;
  }

  /**
   * 添加一条记录。
   * @returns {{ok:boolean, resume:object, record:object|null, error:string|null}}
   */
  function addSectionRecord(resume, module) {
    var S2 = schema();
    if (S2.SECTION_MODULES.indexOf(module) === -1) {
      return { ok: false, resume: resume, record: null, error: '未知模块：' + module };
    }
    var base = S2.migrateResume(resume);
    if (!Array.isArray(base.sections[module])) base.sections[module] = [];
    if (base.sections[module].length >= S2.SECTION_MAX_RECORDS) {
      return {
        ok: false,
        resume: base,
        record: null,
        error: S2.SECTION_LABELS[module] + '最多 ' + S2.SECTION_MAX_RECORDS + ' 条'
      };
    }
    var record = emptyRecord(module, base.sections[module]);
    base.sections[module].push(record);
    return { ok: true, resume: base, record: record, error: null };
  }

  /**
   * 删除指定 id 的记录。
   * @returns {{ok:boolean, resume:object, removed:boolean, error:string|null}}
   */
  function removeSectionRecord(resume, module, id) {
    var S2 = schema();
    if (S2.SECTION_MODULES.indexOf(module) === -1) {
      return { ok: false, resume: resume, removed: false, error: '未知模块：' + module };
    }
    var base = S2.migrateResume(resume);
    var list = base.sections[module] || [];
    var next = [];
    var removed = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) {
        removed = true;
        continue;
      }
      next.push(list[i]);
    }
    if (!removed) {
      return { ok: false, resume: base, removed: false, error: '记录不存在：' + id };
    }
    base.sections[module] = next;
    return { ok: true, resume: base, removed: true, error: null };
  }

  /**
   * 上移 / 下移一条记录。dir 只接受 'up' | 'down'。
   * @returns {{ok:boolean, resume:object, moved:boolean, error:string|null}}
   */
  function moveSectionRecord(resume, module, id, dir) {
    var S2 = schema();
    if (S2.SECTION_MODULES.indexOf(module) === -1) {
      return { ok: false, resume: resume, moved: false, error: '未知模块：' + module };
    }
    if (dir !== 'up' && dir !== 'down') {
      return { ok: false, resume: resume, moved: false, error: '移动方向必须是 up 或 down' };
    }
    var base = S2.migrateResume(resume);
    var list = base.sections[module] || [];
    var index = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) {
        index = i;
        break;
      }
    }
    if (index === -1) {
      return { ok: false, resume: base, moved: false, error: '记录不存在：' + id };
    }
    var target = dir === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= list.length) {
      // 已经在最上 / 最下：不算错误，只是没得移
      return { ok: true, resume: base, moved: false, error: null };
    }
    var tmp = list[index];
    list[index] = list[target];
    list[target] = tmp;
    return { ok: true, resume: base, moved: true, error: null };
  }

  /**
   * sections 的字段级完整度：每个模块统计「记录数 × 每记录字段数」。
   * 空模块 total=0，不计入总进度（只有真正添加了记录才占位）。
   */
  function sectionCompleteness(sections) {
    var S2 = schema();
    var raw = S2.isPlainObject(sections) ? sections : { education: [], work: [], project: [] };
    var total = 0;
    var filled = 0;
    var detail = [];

    for (var m = 0; m < S2.SECTION_MODULES.length; m++) {
      var module = S2.SECTION_MODULES[m];
      var fields = S2.SECTION_FIELDS[module] || [];
      var list = Array.isArray(raw[module]) ? raw[module] : [];
      var moduleTotal = list.length * fields.length;
      var moduleFilled = 0;
      for (var r = 0; r < list.length; r++) {
        var record = list[r];
        if (!S2.isPlainObject(record)) continue;
        for (var f = 0; f < fields.length; f++) {
          if (S2.sanitizeText(record[fields[f]])) moduleFilled++;
        }
      }
      total += moduleTotal;
      filled += moduleFilled;
      detail.push({
        module: module,
        label: S2.SECTION_LABELS[module],
        records: list.length,
        total: moduleTotal,
        filled: moduleFilled,
        percent: moduleTotal ? Math.round((moduleFilled / moduleTotal) * 100) : 0
      });
    }

    return {
      total: total,
      filled: filled,
      missing: total - filled,
      percent: total ? Math.round((filled / total) * 100) : 0,
      modules: detail
    };
  }

  return {
    sectionIdPrefix: sectionIdPrefix,
    newSectionId: newSectionId,
    emptyRecord: emptyRecord,
    addSectionRecord: addSectionRecord,
    removeSectionRecord: removeSectionRecord,
    moveSectionRecord: moveSectionRecord,
    sectionCompleteness: sectionCompleteness
  };
});
