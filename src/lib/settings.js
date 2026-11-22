/**
 * JustClick — 全局开关设置（迭代 7）
 *
 * 存储键 jc.settings，与简历（jc.resume）、规则（jc.rules）、AI 配置（jc.aiSettings）
 * 互相独立。目前只有一个开关：
 *
 *   previewBeforeFill：填充前先预览（干跑 → 计划表逐行确认 → 才写值），默认关。
 *
 * 纯函数归一化/校验 + 两个碰 chrome.storage.local 的读写函数。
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

  var SETTINGS_KEY = 'jc.settings';
  var SETTINGS_VERSION = 1;

  var DEFAULTS = { previewBeforeFill: false };

  /** 归一化：只认识 DEFAULTS 里的布尔开关，未知 key 丢弃，非布尔回默认 */
  function normalizeSettings(raw) {
    var out = {};
    for (var k in DEFAULTS) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULTS, k)) continue;
      out[k] =
        raw && typeof raw === 'object' && typeof raw[k] === 'boolean' ? raw[k] : DEFAULTS[k];
    }
    return out;
  }

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function loadSettings() {
    if (!hasChromeStorage()) return Promise.resolve({ ok: true, settings: normalizeSettings(null) });
    return chrome.storage.local
      .get(SETTINGS_KEY)
      .then(function (bag) {
        var raw = bag ? bag[SETTINGS_KEY] : null;
        return { ok: true, settings: normalizeSettings(raw) };
      })
      .catch(function () {
        return { ok: true, settings: normalizeSettings(null) };
      });
  }

  /** 局部更新：saveSettings({previewBeforeFill: true}) 只动这一个开关 */
  function saveSettings(patch) {
    var p = patch && typeof patch === 'object' ? patch : {};
    return loadSettings().then(function (loaded) {
      var next = loaded.settings;
      for (var k in DEFAULTS) {
        if (Object.prototype.hasOwnProperty.call(DEFAULTS, k) && typeof p[k] === 'boolean') {
          next[k] = p[k];
        }
      }
      if (!hasChromeStorage()) return { ok: false, settings: next, error: 'chrome.storage.local 不可用' };
      var bag = {};
      bag[SETTINGS_KEY] = { schemaVersion: SETTINGS_VERSION, previewBeforeFill: next.previewBeforeFill };
      return chrome.storage.local.set(bag).then(function () {
        return { ok: true, settings: next };
      });
    });
  }

  return {
    SETTINGS_KEY: SETTINGS_KEY,
    SETTINGS_VERSION: SETTINGS_VERSION,
    DEFAULTS: DEFAULTS,
    normalizeSettings: normalizeSettings,
    loadSettings: loadSettings,
    saveSettings: saveSettings
  };
});
