/**
 * JustClick — 本地填充度量（迭代 7）
 *
 * 动机：零遥测是隐私红线（不联网、不上报），但「反过拟合」需要数据闭环。
 * 因此每次填充在本地 chrome.storage.local 记一条**只含计数、不含任何字段值**的记录，
 * 聚合出按站点的成功率与近 30 天趋势，全部留在本机，导出需用户显式点按钮。
 *
 * 隐私红线（tests/stats.test.js 有断言）：
 *   - 记录只允许 {ts, host, filled, missing, notFound, shadowFields, frames, dryRun}；
 *   - 绝不出现字段 key 的值、label 文本、完整 URL（只存 host）。
 *
 * 纯函数为主，只有 loadStats/appendStats/clearStats 碰 chrome.storage.local。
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

  var STATS_KEY = 'jc.stats';
  var STATS_VERSION = 1;
  var MAX_ENTRIES = 500;
  var TREND_DAYS = 30;

  /** 允许落盘的字段白名单——多一个 key 都不带，防止顺手把字段值塞进去 */
  var ALLOWED_KEYS = ['ts', 'host', 'filled', 'missing', 'notFound', 'shadowFields', 'frames', 'dryRun'];

  function isPlainObject(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  function toCount(value) {
    var n = typeof value === 'number' && isFinite(value) ? Math.floor(value) : 0;
    return n > 0 ? n : 0;
  }

  /** host 归一化：小写、去端口、去末尾点；非法输入回空串 */
  function normalizeHost(host) {
    if (typeof host !== 'string') return '';
    var h = host.trim().toLowerCase();
    if (!h) return '';
    h = h.replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/\.+$/, '');
    return h.slice(0, 120);
  }

  /**
   * 归一化一条记录：只保留白名单字段，计数取非负整数。
   * dryRun（预览干跑）默认不计入——干跑不代表真实填充质量。
   */
  function normalizeEntry(raw) {
    if (!isPlainObject(raw)) return null;
    var entry = {};
    for (var i = 0; i < ALLOWED_KEYS.length; i++) {
      var k = ALLOWED_KEYS[i];
      if (raw[k] === undefined) continue;
      if (k === 'ts') {
        var t = typeof raw.ts === 'string' ? raw.ts : '';
        var d = new Date(t);
        entry.ts = t && !isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString();
      } else if (k === 'host') {
        entry.host = normalizeHost(raw.host);
      } else if (k === 'dryRun') {
        entry.dryRun = raw.dryRun === true;
      } else {
        entry[k] = toCount(raw[k]);
      }
    }
    if (!entry.ts) entry.ts = new Date().toISOString();
    if (typeof entry.host !== 'string') entry.host = '';
    if (entry.dryRun === undefined) entry.dryRun = false;
    return entry;
  }

  /**
   * 追加一条记录（纯函数）：返回新数组，超过 MAX_ENTRIES 从头部裁剪（旧的丢弃）。
   * @param {Array} list 既有记录
   * @param {object} raw 新记录
   */
  function recordFill(list, raw) {
    var base = Array.isArray(list) ? list.slice() : [];
    var entry = normalizeEntry(raw);
    if (!entry) return base;
    base.push(entry);
    if (base.length > MAX_ENTRIES) base = base.slice(base.length - MAX_ENTRIES);
    return base;
  }

  /** 真实填充记录（过滤干跑） */
  function realEntries(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var e = normalizeEntry(list[i]);
      if (e && !e.dryRun) out.push(e);
    }
    return out;
  }

  /**
   * 按站点聚合：{host, count, filled, missing, notFound, successRate, lastAt}。
   * successRate = filled / (filled + missing)，两者皆为 0（页面无可填）时不计率（null）。
   */
  function aggregateByHost(list) {
    var entries = realEntries(list);
    var byHost = Object.create(null);
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var host = e.host || '（未知站点）';
      if (!byHost[host]) {
        byHost[host] = { host: host, count: 0, filled: 0, missing: 0, notFound: 0, shadowFields: 0, lastAt: '' };
      }
      var row = byHost[host];
      row.count++;
      row.filled += e.filled || 0;
      row.missing += e.missing || 0;
      row.notFound += e.notFound || 0;
      row.shadowFields += e.shadowFields || 0;
      if (e.ts > row.lastAt) row.lastAt = e.ts;
    }
    var out = [];
    for (var h in byHost) {
      if (!Object.prototype.hasOwnProperty.call(byHost, h)) continue;
      var r = byHost[h];
      var denom = r.filled + r.missing;
      r.successRate = denom > 0 ? r.filled / denom : null;
      out.push(r);
    }
    out.sort(function (a, b) {
      return b.count - a.count || (a.host < b.host ? -1 : 1);
    });
    return out;
  }

  /** 单个站点的历史成功率（popup 报告底部那行用） */
  function rateForHost(list, host) {
    var target = normalizeHost(host);
    if (!target) return { host: '', count: 0, successRate: null };
    var rows = aggregateByHost(list);
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].host === target) {
        return { host: target, count: rows[i].count, successRate: rows[i].successRate };
      }
    }
    return { host: target, count: 0, successRate: null };
  }

  /**
   * 近 N 天趋势：返回长度 days 的数组 [{day:'MM-DD', filled, missing}]，旧→新。
   * @param {Array} list
   * @param {{now?:Date, days?:number}} [options]
   */
  function trend(list, options) {
    var opts = options || {};
    var days = typeof opts.days === 'number' && opts.days > 0 ? Math.floor(opts.days) : TREND_DAYS;
    var now = opts.now instanceof Date && !isNaN(opts.now.getTime()) ? opts.now : new Date();
    var dayMs = 24 * 60 * 60 * 1000;
    var start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - (days - 1) * dayMs;

    var buckets = [];
    for (var i = 0; i < days; i++) {
      var d = new Date(start + i * dayMs);
      buckets.push({
        day: String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
        filled: 0,
        missing: 0
      });
    }
    var entries = realEntries(list);
    for (var j = 0; j < entries.length; j++) {
      var t = new Date(entries[j].ts).getTime();
      if (isNaN(t)) continue;
      var idx = Math.floor((t - start) / dayMs);
      if (idx < 0 || idx >= days) continue;
      buckets[idx].filled += entries[j].filled || 0;
      buckets[idx].missing += entries[j].missing || 0;
    }
    return buckets;
  }

  /** 纯文本柱状图（options 用，不引入图表库）：'##..' 形式，宽度 width 格 */
  function trendBars(buckets, width) {
    var w = typeof width === 'number' && width > 0 ? Math.floor(width) : 10;
    var list = Array.isArray(buckets) ? buckets : [];
    var max = 0;
    for (var i = 0; i < list.length; i++) {
      var total = (list[i].filled || 0) + (list[i].missing || 0);
      if (total > max) max = total;
    }
    return list.map(function (b) {
      var total = (b.filled || 0) + (b.missing || 0);
      var len = max > 0 ? Math.round((total / max) * w) : 0;
      return { day: b.day, total: total, bar: '#'.repeat(len) + '.'.repeat(w - len) };
    });
  }

  /**
   * options「填充统计」区的渲染模型（纯函数，UI 只负责画）。
   * @returns {{total:number, hosts:Array, bars:Array, empty:boolean}}
   */
  function statsViewModel(list, options) {
    var entries = realEntries(list);
    var hosts = aggregateByHost(entries);
    var buckets = trend(entries, options);
    return {
      total: entries.length,
      hosts: hosts,
      bars: trendBars(buckets, options && options.barWidth),
      empty: entries.length === 0
    };
  }

  /** 导出用：只含计数的安全 JSON（再次过滤白名单，双保险） */
  function exportStats(list) {
    var entries = realEntries(list).map(function (e) {
      return normalizeEntry(e);
    });
    return { schemaVersion: STATS_VERSION, exportedAt: new Date().toISOString(), entries: entries };
  }

  /* ------------------------------------------------------------ 存储封装 */

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function loadStats() {
    if (!hasChromeStorage()) return Promise.resolve({ ok: true, entries: [] });
    return chrome.storage.local
      .get(STATS_KEY)
      .then(function (bag) {
        var raw = bag ? bag[STATS_KEY] : null;
        var list = raw && Array.isArray(raw.entries) ? raw.entries : [];
        var out = [];
        for (var i = 0; i < list.length; i++) {
          var e = normalizeEntry(list[i]);
          if (e) out.push(e);
        }
        return { ok: true, entries: out };
      })
      .catch(function () {
        return { ok: true, entries: [] };
      });
  }

  function saveEntries(entries) {
    if (!hasChromeStorage()) return Promise.resolve({ ok: false, error: 'chrome.storage.local 不可用' });
    var bag = {};
    bag[STATS_KEY] = { schemaVersion: STATS_VERSION, entries: entries };
    return chrome.storage.local.set(bag).then(function () {
      return { ok: true, entries: entries };
    });
  }

  /** 填充完成后追加一条（popup 调用）；失败静默，绝不影响填充主流程 */
  function appendStats(raw) {
    return loadStats()
      .then(function (loaded) {
        return saveEntries(recordFill(loaded.entries, raw));
      })
      .catch(function () {
        return { ok: false };
      });
  }

  function clearStats() {
    return saveEntries([]);
  }

  return {
    STATS_KEY: STATS_KEY,
    STATS_VERSION: STATS_VERSION,
    MAX_ENTRIES: MAX_ENTRIES,
    TREND_DAYS: TREND_DAYS,
    ALLOWED_KEYS: ALLOWED_KEYS,
    normalizeHost: normalizeHost,
    normalizeEntry: normalizeEntry,
    recordFill: recordFill,
    aggregateByHost: aggregateByHost,
    rateForHost: rateForHost,
    trend: trend,
    trendBars: trendBars,
    statsViewModel: statsViewModel,
    exportStats: exportStats,
    loadStats: loadStats,
    appendStats: appendStats,
    clearStats: clearStats
  };
});
