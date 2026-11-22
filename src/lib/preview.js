/**
 * JustClick — 填充前预览（迭代 7）
 *
 * 「填充前先预览」开启后，popup 先发 dryRun 的 JC_FILL（content 只算计划不写值），
 * 把计划渲染成逐行可取消勾选的表；用户点「确认填充」后，把**取消勾选的那些 key**
 * 作为 excludeKeys 随正式 JC_FILL 发回，content 自己重新跑匹配引擎、只是跳过这些 key。
 *
 * 关键约束（PRD）：预览计划只做展示，不作为填充输入——确认路径与正常填充完全
 * 是同一条匹配管线，防止「计划被篡改后绕过引擎」。
 *
 * 纯函数，不碰 DOM / chrome.*。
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

  function reportModule() {
    if (typeof globalThis !== 'undefined' && globalThis.JC && globalThis.JC.truncateValue) {
      return globalThis.JC;
    }
    if (typeof require === 'function') {
      try {
        return require('./report.js');
      } catch (e) {
        /* ignore */
      }
    }
    return { truncateValue: function (v) { return { display: String(v == null ? '' : v), truncated: false }; } };
  }

  function isPlainObject(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  function keySet(keys) {
    var set = Object.create(null);
    if (Array.isArray(keys)) {
      for (var i = 0; i < keys.length; i++) {
        if (typeof keys[i] === 'string' && keys[i]) set[keys[i]] = true;
      }
    }
    return set;
  }

  /**
   * 计划 → 预览行（默认全部勾选）。
   * @param {Array} assignments mergeFrameResults 合并后的 assignments
   * @returns {Array<{key,label,value,display,truncated,shadow,checked}>}
   */
  function buildPreviewRows(assignments) {
    var R = reportModule();
    var list = Array.isArray(assignments) ? assignments : [];
    var rows = [];
    var seen = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!isPlainObject(a) || typeof a.key !== 'string' || !a.key) continue;
      if (seen[a.key]) continue;
      seen[a.key] = true;
      var cut = R.truncateValue(a.value);
      rows.push({
        key: a.key,
        label: typeof a.label === 'string' && a.label ? a.label : a.key,
        value: typeof a.value === 'string' ? a.value : '',
        display: cut.display,
        truncated: cut.truncated,
        shadow: a.shadow === true,
        checked: true
      });
    }
    return rows;
  }

  /** 行 → 被取消勾选的 key 列表（随正式 JC_FILL 发给 content） */
  function excludedKeysFromRows(rows) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (row && typeof row.key === 'string' && row.key && row.checked === false) out.push(row.key);
    }
    return out;
  }

  /**
   * 从计划里剔除 excludeKeys（纯函数版，供 content 写值前过滤与单测）。
   * 返回新数组，不改入参。
   */
  function filterAssignments(assignments, excludeKeys) {
    var banned = keySet(excludeKeys);
    var list = Array.isArray(assignments) ? assignments : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || typeof a.key !== 'string') continue;
      if (banned[a.key]) continue;
      out.push(a);
    }
    return out;
  }

  return {
    buildPreviewRows: buildPreviewRows,
    excludedKeysFromRows: excludedKeysFromRows,
    filterAssignments: filterAssignments
  };
});
