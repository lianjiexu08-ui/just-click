/**
 * JustClick — popup
 *
 * 迭代 3 起 popup 有两条主线：
 *   1. 一键填充 → 渲染「填充报告」三区块（已填 / 待填 / 未匹配）
 *   2. 待填项：当场内联补填（写存储 + 只填这一个框，绝不提交表单），或者挂到 pendingItems 里跨页携带
 * 迭代 2 的「从当前页学习」保持不变。
 */
(function () {
  'use strict';

  var els = {
    fillBtn: document.getElementById('fill-btn'),
    learnBtn: document.getElementById('learn-btn'),
    learnPanel: document.getElementById('learn-panel'),
    learnList: document.getElementById('learn-list'),
    learnScope: document.getElementById('learn-scope'),
    learnScopeLabel: document.getElementById('learn-scope-label'),
    learnSave: document.getElementById('learn-save'),
    learnStatus: document.getElementById('learn-status'),
    learnClose: document.getElementById('learn-close'),
    result: document.getElementById('result'),
    completeness: document.getElementById('completeness'),
    completenessBar: document.getElementById('completeness-bar'),
    profileName: document.getElementById('profile-name'),
    missingChips: document.getElementById('missing-chips'),
    updatedAt: document.getElementById('updated-at'),
    optionsBtn: document.getElementById('options-btn'),
    refreshBtn: document.getElementById('refresh-btn'),

    // 待填横幅
    pendingBanner: document.getElementById('pending-banner'),
    pendingTitle: document.getElementById('pending-title'),
    pendingToggle: document.getElementById('pending-toggle'),
    pendingClear: document.getElementById('pending-clear'),
    pendingList: document.getElementById('pending-list'),

    // 报告
    report: document.getElementById('report'),
    reportTitle: document.getElementById('report-title'),
    reportTime: document.getElementById('report-time'),
    blockFilled: document.getElementById('block-filled'),
    filledTitle: document.getElementById('filled-title'),
    filledList: document.getElementById('filled-list'),
    blockMissing: document.getElementById('block-missing'),
    missingTitle: document.getElementById('missing-title'),
    missingList: document.getElementById('missing-list'),
    blockManual: document.getElementById('block-manual'),
    manualTitle: document.getElementById('manual-title'),
    manualList: document.getElementById('manual-list'),
    blockUnmatched: document.getElementById('block-unmatched'),
    unmatchedTitle: document.getElementById('unmatched-title'),
    unmatchedList: document.getElementById('unmatched-list'),
    blockSlots: document.getElementById('block-slots'),
    slotsList: document.getElementById('slots-list'),
    copyReport: document.getElementById('copy-report'),
    copyStatus: document.getElementById('copy-status'),

    // 迭代 7：填充预览 + 成功率
    previewPanel: document.getElementById('preview-panel'),
    previewList: document.getElementById('preview-list'),
    previewConfirm: document.getElementById('preview-confirm'),
    previewCancel: document.getElementById('preview-cancel'),
    reportRate: document.getElementById('report-rate'),

    // 迭代 8：开放问题 AI 起草
    oqPanel: document.getElementById('oq-panel'),
    oqList: document.getElementById('oq-list')
  };

  var resume = null;
  var busy = false;
  var learnEntries = [];
  var learnHost = '';
  var pendingItems = [];
  var lastReport = null;
  var activeTabId = null;
  var activeUrl = '';
  var appSettings = { previewBeforeFill: false };
  var previewRows = [];
  var oqItems = [];

  /* ---------------------------------------------------------------- 小工具 */

  function fieldKeys() {
    if (window.JC && typeof window.JC.getFieldKeys === 'function') return window.JC.getFieldKeys(resume);
    return (window.JC && window.JC.FIELD_KEYS) || [];
  }

  function fieldLabel(key) {
    if (window.JC && typeof window.JC.labelFor === 'function') return window.JC.labelFor(resume, key);
    return (window.JC && window.JC.FIELD_LABELS && window.JC.FIELD_LABELS[key]) || key;
  }

  function filledFieldKeys() {
    var keys = fieldKeys();
    var ready = [];
    for (var i = 0; i < keys.length; i++) {
      if (window.JC.resolveValue(resume, keys[i])) ready.push(keys[i]);
    }
    return ready;
  }

  function hostOf(url) {
    try {
      return new URL(url).host;
    } catch (e) {
      return '';
    }
  }

  function setText(node, value) {
    if (node) node.textContent = value;
  }

  /* ------------------------------------------------------------ 简历概况 */

  function renderProfile() {
    var keys = fieldKeys();
    var ready = filledFieldKeys();
    els.completeness.textContent = ready.length + ' / ' + keys.length;
    els.completenessBar.style.width = keys.length ? Math.round((ready.length / keys.length) * 100) + '%' : '0%';

    var name = window.JC.resolveValue(resume, 'fullName');
    els.profileName.textContent = name ? name : '尚未填写简历';

    els.missingChips.innerHTML = '';
    keys.forEach(function (key) {
      if (ready.indexOf(key) !== -1) return;
      var chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = fieldLabel(key);
      els.missingChips.appendChild(chip);
    });

    if (resume && resume.updatedAt) {
      var d = new Date(resume.updatedAt);
      els.updatedAt.textContent = '更新于 ' + (isNaN(d.getTime()) ? resume.updatedAt : d.toLocaleString('zh-CN'));
    } else {
      els.updatedAt.textContent = '还没有保存过简历';
    }

    els.fillBtn.disabled = ready.length === 0;
    els.fillBtn.textContent = ready.length === 0 ? '先填写简历' : '一键填充当前页面';
  }

  function showResult(kind, title, sub) {
    els.result.hidden = false;
    els.result.className = 'result' + (kind === 'error' ? ' error' : '');
    els.result.innerHTML = '';
    var t = document.createElement('div');
    t.className = 'result-title';
    t.textContent = title;
    els.result.appendChild(t);
    if (sub) {
      var s = document.createElement('div');
      s.className = 'result-sub';
      s.textContent = sub;
      els.result.appendChild(s);
    }
  }

  function showLearnStatus(text, kind) {
    els.learnStatus.textContent = text;
    els.learnStatus.className = 'learn-status' + (kind ? ' ' + kind : '');
  }

  /* -------------------------------------------------------- content 注入 */

  /**
   * 与 manifest.content_scripts[0].js 严格同序（新注入时按依赖顺序加载）。
   * 迭代 5 新增 select-match / shadow / frames 三个 lib。
   */
  var CONTENT_FILES = [
    'lib/resume-schema.js',
    'lib/sections.js',
    'lib/rules.js',
    'lib/field-matcher.js',
    'lib/select-match.js',
    'lib/shadow.js',
    'lib/frames.js',
    'lib/learner.js',
    'lib/preview.js',
    'content/content.js'
  ];

  async function ensureContentScript(tabId) {
    try {
      var pong = await chrome.tabs.sendMessage(tabId, { type: 'JC_PING' });
      if (pong && pong.ok) return true;
    } catch (e) {
      /* 未注入，继续尝试注入 */
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: CONTENT_FILES.slice()
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * 取当前标签页所有可注入的 frame：{frameId, url}。
   * executeScript(allFrames) 返回 [{frameId, result}]，result 是各 frame 的 location.href。
   * about:blank / data: 这类 frame 过滤掉；整体失败时回退到主 frame，仍然走广播流程。
   */
  async function frameTargets(tabId) {
    var list = [];
    try {
      var injected = await chrome.scripting.executeScript({
        target: { tabId: tabId, allFrames: true },
        func: function () {
          return location.href;
        }
      });
      var seen = {};
      for (var i = 0; i < (injected || []).length; i++) {
        var item = injected[i] || {};
        var url = typeof item.result === 'string' ? item.result : '';
        if (!isInjectableUrl(url)) continue;
        if (seen[item.frameId]) continue;
        seen[item.frameId] = true;
        list.push({ frameId: typeof item.frameId === 'number' ? item.frameId : 0, url: url });
      }
    } catch (e) {
      list = [];
    }
    if (list.length) return list;
    return [{ frameId: 0, url: activeUrl || '' }];
  }

  /**
   * 向指定 frame 发消息；抛错（content script 没注入到该 frame）时补注入一次再重试。
   * 仍失败则返回 {ok:false, error}，由 mergeFrameResults 标为该 frame failed，不影响整体。
   */
  async function sendToFrame(tabId, frameId, message) {
    try {
      return await chrome.tabs.sendMessage(tabId, message, { frameId: frameId });
    } catch (e) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tabId, frameIds: [frameId] },
          files: CONTENT_FILES.slice()
        });
        return await chrome.tabs.sendMessage(tabId, message, { frameId: frameId });
      } catch (e2) {
        return { ok: false, error: String((e2 && e2.message) || e2 || e) };
      }
    }
  }

  async function currentTab() {
    var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs[0] ? tabs[0] : null;
  }

  function isInjectableUrl(url) {
    return typeof url === 'string' && /^https?:/i.test(url);
  }

  async function prepareTab() {
    var tab = await currentTab();
    if (!tab || !tab.id) {
      showResult('error', '拿不到当前标签页', '请在一个普通网页上重试。');
      return null;
    }
    if (!isInjectableUrl(tab.url)) {
      showResult('error', '这个页面不能操作', 'Chrome 内部页面和扩展商店页面无法注入脚本。');
      return null;
    }
    var ready = await ensureContentScript(tab.id);
    if (!ready) {
      showResult('error', '注入失败', '请刷新目标页面后重试，或检查是否被浏览器策略拦截。');
      return null;
    }
    activeTabId = tab.id;
    activeUrl = tab.url || '';
    return tab;
  }

  /* -------------------------------------------------------------- 报告渲染 */

  function renderFilledList(report) {
    els.filledList.innerHTML = '';
    var list = report.filled || [];
    if (!list.length) {
      var empty = document.createElement('li');
      empty.className = 'report-empty';
      empty.textContent = '这一页没有可填的字段';
      els.filledList.appendChild(empty);
    }
    list.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'report-item';
      var key = document.createElement('span');
      key.className = 'ri-key';
      key.textContent = item.label;
      li.appendChild(key);
      li.appendChild(document.createTextNode(' = '));
      var value = document.createElement('span');
      value.className = 'ri-value';
      value.textContent = item.display || item.value || '';
      li.appendChild(value);

      if (item.truncated) {
        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'link tiny';
        toggle.textContent = '展开';
        toggle.addEventListener('click', function () {
          var expanded = toggle.getAttribute('data-expanded') === '1';
          value.textContent = expanded ? item.display : item.value;
          toggle.textContent = expanded ? '展开' : '收起';
          toggle.setAttribute('data-expanded', expanded ? '0' : '1');
        });
        li.appendChild(toggle);
      }
      // 迭代 5：来自 Shadow DOM 的命中给一个纯文案角标
      if (item.shadow) {
        var badge = document.createElement('span');
        badge.className = 'ri-tag';
        badge.textContent = 'shadow';
        li.appendChild(badge);
      }
      els.filledList.appendChild(li);
    });
    setText(els.filledTitle, '已填 ' + list.length + ' 项');
  }

  function renderMissingList(report) {
    els.missingList.innerHTML = '';
    var list = report.missing || [];
    els.blockMissing.hidden = list.length === 0;
    setText(els.missingTitle, '待填 ' + list.length + ' 项');

    list.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'missing-row';
      row.setAttribute('data-missing-key', item.key);

      var label = document.createElement('span');
      label.className = 'mr-label';
      label.textContent = item.label;
      row.appendChild(label);

      // 跨 frame 同 key 只显示一次，但标出来自哪些 frame
      if (item.frames && item.frames.length > 1) {
        var fromFrames = document.createElement('span');
        fromFrames.className = 'mr-frames';
        fromFrames.textContent = '（' + item.frames.join('、') + '）';
        row.appendChild(fromFrames);
      }

      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'mr-input';
      input.placeholder = '补上「' + item.label + '」';
      input.autocomplete = 'off';
      row.appendChild(input);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'primary small';
      btn.textContent = '补填';
      row.appendChild(btn);

      var status = document.createElement('span');
      status.className = 'mr-status';
      row.appendChild(status);

      function submit() {
        var value = input.value;
        btn.disabled = true;
        status.className = 'mr-status';
        status.textContent = '填充中…';
        supplementValue(item.key, item.label, value).then(function (result) {
          btn.disabled = false;
          if (!result.ok) {
            status.className = 'mr-status warn';
            status.textContent = result.error;
            return;
          }
          row.remove();
          var left = els.missingList.querySelectorAll('.missing-row').length;
          setText(els.missingTitle, '待填 ' + left + ' 项');
          if (!left) els.blockMissing.hidden = true;
          if (result.pageFilled === false) {
            showResult('error', '已存进简历，但页面没填上', result.error || '可以刷新页面后再点一次填充。');
          } else {
            showResult('ok', '已补填 1 项：' + item.label, '值已保存，页面上这个框已填好（未提交表单）。');
          }
        });
      }

      btn.addEventListener('click', submit);
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          submit();
        }
      });
      els.missingList.appendChild(row);
    });
  }

  function renderUnmatchedList(report) {
    els.unmatchedList.innerHTML = '';
    var list = report.unmatched || [];
    els.blockUnmatched.hidden = list.length === 0;
    setText(els.unmatchedTitle, '未匹配 ' + list.length + ' 项（简历有值、页面没有对应输入框）');
    list.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'report-item muted';
      var key = document.createElement('span');
      key.className = 'ri-key';
      key.textContent = item.label;
      li.appendChild(key);
      if (item.value) {
        li.appendChild(document.createTextNode(' = '));
        var value = document.createElement('span');
        value.className = 'ri-value';
        value.textContent = item.display || item.value;
        li.appendChild(value);
      }
      els.unmatchedList.appendChild(li);
    });
  }

  function renderManualList(report) {
    els.manualList.innerHTML = '';
    var list = report.manual || [];
    els.blockManual.hidden = list.length === 0;
    setText(els.manualTitle, '需手动 ' + list.length + ' 项');
    list.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'report-item muted';
      var key = document.createElement('span');
      key.className = 'ri-key';
      key.textContent = item.label;
      li.appendChild(key);
      if (item.frames && item.frames.length > 1) {
        var fromFrames = document.createElement('span');
        fromFrames.className = 'mr-frames';
        fromFrames.textContent = '（' + item.frames.join('、') + '）';
        li.appendChild(fromFrames);
      }
      els.manualList.appendChild(li);
    });
  }

  function renderReport(report) {
    if (!report) return;
    lastReport = report;
    els.report.hidden = false;
    var counts = report.counts || { filled: 0, missing: 0, unmatched: 0 };
    setText(
      els.reportTitle,
      '填充报告：已填 ' + counts.filled + ' · 待填 ' + counts.missing + ' · 未匹配 ' + counts.unmatched
    );
    var when = report.at ? new Date(report.at) : null;
    setText(els.reportTime, when && !isNaN(when.getTime()) ? when.toLocaleTimeString('zh-CN') : '');
    els.copyStatus.textContent = '';
    renderFilledList(report);
    renderMissingList(report);
    renderManualList(report);
    renderUnmatchedList(report);
    renderSlotsList(report);
  }

  /** 迭代 9：槽位不足提示（只提示，不自动点「添加」） */
  function renderSlotsList(report) {
    if (!els.blockSlots || !els.slotsList) return;
    var list = (report && Array.isArray(report.sectionNotFilled)) ? report.sectionNotFilled : [];
    if (!list.length) {
      els.blockSlots.hidden = true;
      els.slotsList.innerHTML = '';
      return;
    }
    els.blockSlots.hidden = false;
    els.slotsList.innerHTML = '';
    for (var i = 0; i < list.length; i++) {
      var li = document.createElement('li');
      li.className = 'report-item muted';
      li.textContent = list[i].message || (list[i].label + '还有 ' + list[i].unfilled + ' 条未填');
      els.slotsList.appendChild(li);
    }
  }

  /* ---------------------------------------------------------- 待填横幅 */

  function renderPending() {
    var summary = window.JC.summary(pendingItems);
    if (!summary.count) {
      els.pendingBanner.hidden = true;
      els.pendingList.hidden = true;
      els.pendingToggle.textContent = '展开';
      return;
    }
    els.pendingBanner.hidden = false;
    els.pendingTitle.textContent = summary.label;
    els.pendingClear.hidden = false;
    renderPendingList();
  }

  function renderPendingList() {
    els.pendingList.innerHTML = '';
    pendingItems.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'pending-row';
      row.setAttribute('data-pending-key', item.key);

      var label = document.createElement('span');
      label.className = 'mr-label';
      label.textContent = item.label;
      row.appendChild(label);

      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'mr-input';
      input.placeholder = '补上「' + item.label + '」';
      input.autocomplete = 'off';
      row.appendChild(input);

      var fill = document.createElement('button');
      fill.type = 'button';
      fill.className = 'primary small';
      fill.textContent = '补填';
      row.appendChild(fill);

      var ignore = document.createElement('button');
      ignore.type = 'button';
      ignore.className = 'link tiny';
      ignore.textContent = '忽略';
      row.appendChild(ignore);

      var status = document.createElement('span');
      status.className = 'mr-status';
      row.appendChild(status);

      fill.addEventListener('click', function () {
        fill.disabled = true;
        status.textContent = '填充中…';
        supplementValue(item.key, item.label, input.value).then(function (result) {
          fill.disabled = false;
          if (!result.ok) {
            status.className = 'mr-status warn';
            status.textContent = result.error;
            return;
          }
          status.className = 'mr-status';
          status.textContent = result.pageFilled === false ? '已存简历，页面未填上' : '已补填 ✓';
          if (result.pageFilled === false) {
            showResult('error', '已存进简历，但页面没填上', result.error || '可以刷新页面后再点一次填充。');
          }
        });
      });

      ignore.addEventListener('click', function () {
        window.JC.removePendingItem(item.key).then(function () {
          refreshPending();
        });
      });

      els.pendingList.appendChild(row);
    });
  }

  async function refreshPending() {
    try {
      var bag = await window.JC.getPendingItems();
      pendingItems = bag.items || [];
    } catch (e) {
      pendingItems = [];
    }
    renderPending();
  }

  /* ---------------------------------------------------------- 内联补填 */

  /**
   * 补填一个字段：写简历存储 → 生成增量指令 → 交给 content script 只填这一个框。
   * 无论页面填充是否成功，值都已经存下来了；页面失败只提示，不假装成功。
   */
  async function supplementValue(key, label, value) {
    var applied = window.JC.applySupplement(resume, key, value, { label: label, group: 'extra' });
    if (!applied.ok) {
      return { ok: false, error: (applied.errors || ['补填失败']).join('；') };
    }

    var saved = await window.JC.saveResume(applied.resume);
    if (!saved.ok) {
      return { ok: false, error: '保存失败：' + (saved.errors || []).join('；') };
    }
    resume = saved.resume;
    renderProfile();

    var instruction = window.JC.buildFillOneInstruction({
      key: applied.key,
      value: value,
      label: applied.label,
      url: activeUrl
    });
    if (!window.JC.isNonSubmittingInstruction(instruction)) {
      return { ok: false, error: '增量指令异常，已中止（不会提交表单）' };
    }

    await window.JC.removePendingItem(applied.key);
    await refreshPending();
    moveReportItemToFilled(applied.key, applied.label, value);

    if (!activeTabId) {
      var tab = await currentTab();
      if (tab && tab.id) {
        activeTabId = tab.id;
        activeUrl = tab.url || activeUrl;
      }
    }
    if (!activeTabId) {
      return { ok: true, pageFilled: false, error: '已保存到简历，但没有可填充的标签页' };
    }

    // 迭代 5：多 frame 页面里字段可能在任意 iframe，逐个试，第一个成功即止
    var targets = await frameTargets(activeTabId);
    var lastError = '';
    for (var i = 0; i < targets.length; i++) {
      var res = await sendToFrame(activeTabId, targets[i].frameId, instruction);
      if (res && res.ok) return { ok: true, pageFilled: true };
      lastError = (res && res.error) || lastError;
    }
    return {
      ok: true,
      pageFilled: false,
      error: '已保存到简历，页面填充失败：' + (lastError || '所有 frame 都没有找到这个字段')
    };
  }

  /** 补填成功后把报告里的这一项从「待填」挪到「已填」 */
  function moveReportItemToFilled(key, label, value) {
    if (!lastReport) return;
    var missing = [];
    for (var i = 0; i < (lastReport.missing || []).length; i++) {
      if (lastReport.missing[i].key !== key) missing.push(lastReport.missing[i]);
    }
    var cut = window.JC.truncateValue(value, window.JC.MAX_VALUE_LEN);
    lastReport.filled = (lastReport.filled || []).concat([
      { key: key, label: label, value: value, display: cut.display, truncated: cut.truncated }
    ]);
    lastReport.missing = missing;
    lastReport.counts = {
      filled: lastReport.filled.length,
      missing: missing.length,
      unmatched: (lastReport.unmatched || []).length
    };
    renderFilledList(lastReport);
  }

  /* -------------------------------------------------------------- 一键填充 */

  /** 简历 key → 值，交给 buildReportFromPlan 渲染「未匹配」区块的值 */
  function buildResumeValueMap() {
    var map = {};
    var keys = fieldKeys();
    for (var i = 0; i < keys.length; i++) {
      map[keys[i]] = window.JC.resolveValue(resume, keys[i]);
    }
    return map;
  }

  /**
   * 逐 frame 发送 JC_FILL 并合并结果；extra 可带 {dryRun:true} / {excludeKeys:[...]}。
   * 单个 frame 失败只标 failed，不影响其它 frame。
   */
  async function fillAcrossFrames(tab, extra) {
    var rulesBag = await window.JC.getRules();
    var targets = await frameTargets(tab.id);
    var results = [];
    var ruleHits = [];
    var shadowTotal = 0;

    for (var i = 0; i < targets.length; i++) {
      var message = {
        type: 'JC_FILL',
        resume: resume,
        rules: rulesBag.fieldRules || [],
        url: tab.url
      };
      if (extra) {
        for (var k in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, k)) message[k] = extra[k];
        }
      }
      var res = await sendToFrame(tab.id, targets[i].frameId, message);
      results.push({ frameId: targets[i].frameId, url: targets[i].url, result: res });
      if (res && Array.isArray(res.ruleHits)) {
        for (var h = 0; h < res.ruleHits.length; h++) {
          if (ruleHits.indexOf(res.ruleHits[h]) === -1) ruleHits.push(res.ruleHits[h]);
        }
      }
      if (res && typeof res.shadowFields === 'number' && isFinite(res.shadowFields)) {
        shadowTotal += res.shadowFields;
      }
    }

    var merged = window.JC.mergeFrameResults(results, {});
    return { merged: merged, ruleHits: ruleHits, shadowTotal: shadowTotal };
  }

  /** 真实填充完成后的公共收尾：报告 + 命中计数 + 本地度量 + pending + 开放问题扫描 */
  async function finishFill(tab, pack) {
    var merged = pack.merged;
    var okFrames = merged.frames.filter(function (frame) {
      return frame.ok;
    });
    if (!okFrames.length) {
      showResult('error', '填充失败', '所有 frame 都没有响应，请刷新页面后重试。');
      return;
    }

    // popup 负责落盘命中计数，content script 不直接碰存储
    if (pack.ruleHits.length) {
      try {
        await window.JC.bumpRuleHits(pack.ruleHits);
      } catch (e) {
        /* 计数失败不影响本次填充结果 */
      }
    }

    var report = window.JC.buildReportFromPlan(merged, buildResumeValueMap(), {
      url: tab.url,
      scanned: merged.scanned
    });
    renderReport(report);

    var frameText = '扫描 ' + merged.frames.length + ' 个 frame';
    if (merged.empty) {
      showResult('error', '未发现可填字段', frameText + '（主页面 + iframe），没有找到可见可填的输入框。');
    } else {
      showResult(
        'ok',
        '已填 ' + report.counts.filled + ' 项 · ' + frameText,
        report.counts.missing || report.counts.unmatched
          ? '待填 ' + report.counts.missing + ' 项、未匹配 ' + report.counts.unmatched + ' 项，见下方报告。'
          : '简历里的字段这一页都填上了。'
      );
    }

    var host = hostOf(tab.url);

    // 迭代 7：本地度量（只计数、不含任何字段值；失败静默，绝不影响填充主流程）
    try {
      await window.JC.appendStats({
        host: host,
        filled: report.counts.filled,
        missing: report.counts.missing,
        notFound: report.counts.unmatched,
        frames: merged.frames.length,
        shadowFields: pack.shadowTotal
      });
    } catch (e) {
      /* 度量失败静默 */
    }
    renderRateLine(host);

    // 没当场补的待填项挂到 pendingItems，跨页面/跨会话携带
    if (report.missing.length) {
      await window.JC.addPendingItems(
        report.missing.map(function (item) {
          return { key: item.key, label: item.label, host: host, source: 'fill-report' };
        }),
        { host: host, url: tab.url }
      );
      await refreshPending();
    }

    // 迭代 8：填充完成后扫一遍开放问题，有就给「AI 起草」入口
    if (!merged.empty) {
      scanOpenQuestions(tab).catch(function () {
        /* 扫描失败只是没有这个入口，不影响填充结果 */
      });
    }
  }

  /** 迭代 7：报告底部的站点历史成功率行 */
  async function renderRateLine(host) {
    if (!els.reportRate || typeof window.JC.loadStats !== 'function') return;
    try {
      var bag = await window.JC.loadStats();
      var rate = window.JC.rateForHost(bag.entries, host);
      if (!rate.count) {
        els.reportRate.hidden = false;
        els.reportRate.textContent = '该站点是第一次填充（历史成功率将在累计后显示）';
        return;
      }
      els.reportRate.hidden = false;
      els.reportRate.textContent =
        rate.successRate === null
          ? '该站点历史填充 ' + rate.count + ' 次（页面没有可匹配字段，暂无法计算成功率）'
          : '该站点历史成功率 ' + Math.round(rate.successRate * 100) + '%（' + rate.count + ' 次填充，含本次）';
    } catch (e) {
      els.reportRate.hidden = true;
    }
  }

  async function handleFill() {
    if (busy) return;
    if (!window.JC.hasAnyData(resume)) {
      showResult('error', '简历还是空的', '点下面的「编辑简历」填几个字段再来。');
      return;
    }

    busy = true;
    els.fillBtn.disabled = true;
    els.fillBtn.textContent = '填充中…';

    try {
      var tab = await prepareTab();
      if (!tab) return;

      // 迭代 7：开了「填充前先预览」就先干跑，计划渲染成可勾选的表，确认后才写值
      if (appSettings.previewBeforeFill) {
        var dry = await fillAcrossFrames(tab, { dryRun: true });
        var rows = window.JC.buildPreviewRows(dry.merged.assignments);
        if (!rows.length) {
          showResult(
            'error',
            '预览为空',
            '扫描 ' + dry.merged.frames.length + ' 个 frame，引擎没有匹配到任何可填字段。'
          );
          return;
        }
        previewRows = rows;
        renderPreviewPanel(rows, dry.merged);
        showResult('ok', '预览就绪：将填 ' + rows.length + ' 项', '取消勾选可跳过单项，点「确认填充」才写入页面。');
        return;
      }

      var pack = await fillAcrossFrames(tab, null);
      await finishFill(tab, pack);
    } catch (e) {
      showResult('error', '出错了', String((e && e.message) || e));
    } finally {
      busy = false;
      renderProfile();
    }
  }

  /* ------------------------------------------------------------ 填充预览（迭代 7） */

  function hidePreview() {
    previewRows = [];
    els.previewPanel.hidden = true;
    els.previewList.innerHTML = '';
  }

  function renderPreviewPanel(rows, merged) {
    els.previewList.innerHTML = '';
    var frameCount = merged && Array.isArray(merged.frames) ? merged.frames.length : 0;
    var head = els.previewPanel.querySelector('.preview-sub');
    if (head && frameCount) {
      head.textContent = '扫描 ' + frameCount + ' 个 frame；取消勾选不想填的项，确认后才写入页面（不会提交表单）';
    }
    rows.forEach(function (row) {
      var item = document.createElement('label');
      item.className = 'preview-row';

      var box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = row.checked;
      box.setAttribute('data-preview-key', row.key);
      item.appendChild(box);

      var text = document.createElement('span');
      text.className = 'pr-text';
      text.textContent = row.label + ' = ' + (row.display || row.value || '（空）');
      item.appendChild(text);

      if (row.shadow) {
        var badge = document.createElement('span');
        badge.className = 'ri-tag';
        badge.textContent = 'shadow';
        item.appendChild(badge);
      }
      els.previewList.appendChild(item);
    });
    els.previewPanel.hidden = false;
  }

  /** 从 DOM 读勾选状态回写 previewRows，再算 excludeKeys */
  function syncPreviewChecks() {
    var boxes = els.previewList.querySelectorAll('input[data-preview-key]');
    var state = {};
    for (var i = 0; i < boxes.length; i++) {
      state[boxes[i].getAttribute('data-preview-key')] = boxes[i].checked;
    }
    previewRows.forEach(function (row) {
      if (typeof state[row.key] === 'boolean') row.checked = state[row.key];
    });
  }

  async function confirmPreview() {
    if (busy) return;
    busy = true;
    els.previewConfirm.disabled = true;
    try {
      var tab = await currentTab();
      if (!tab || !tab.id) {
        showResult('error', '拿不到当前标签页', '请回到目标页面后重试。');
        return;
      }
      activeTabId = tab.id;
      activeUrl = tab.url || activeUrl;
      syncPreviewChecks();
      var excludeKeys = window.JC.excludedKeysFromRows(previewRows);
      var pack = await fillAcrossFrames(tab, { excludeKeys: excludeKeys });
      hidePreview();
      await finishFill(tab, pack);
    } catch (e) {
      showResult('error', '出错了', String((e && e.message) || e));
    } finally {
      busy = false;
      els.previewConfirm.disabled = false;
      renderProfile();
    }
  }

  /* -------------------------------------------------------- 开放问题 AI 起草（迭代 8） */

  /** 简历快照：label + value 列表，给起草提示词用（只带已有值的字段） */
  function resumeSnapshot() {
    var keys = fieldKeys();
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var value = window.JC.resolveValue(resume, keys[i]);
      if (value) out.push({ label: fieldLabel(keys[i]), value: value });
    }
    return out;
  }

  async function scanOpenQuestions(tab) {
    var targets = await frameTargets(tab.id);
    var tagged = [];
    for (var i = 0; i < targets.length; i++) {
      var res = await sendToFrame(tab.id, targets[i].frameId, { type: 'JC_SCAN_FIELDS' });
      if (!res || !res.ok || !Array.isArray(res.entries) || !res.entries.length) continue;
      var label = window.JC.frameLabel(res.frameUrl || res.url || targets[i].url);
      var entries = window.JC.tagEntriesWithFrame(res.entries, label);
      for (var j = 0; j < entries.length; j++) {
        entries[j].frameId = targets[i].frameId;
        tagged.push(entries[j]);
      }
    }
    oqItems = window.JC.detectOpenQuestions(tagged);
    renderOpenQuestions();
  }

  function renderOpenQuestions() {
    els.oqList.innerHTML = '';
    els.oqPanel.hidden = oqItems.length === 0;
    oqItems.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'oq-row';

      var head = document.createElement('div');
      head.className = 'oq-row-head';
      var q = document.createElement('span');
      q.className = 'oq-question';
      q.textContent = (item.frameLabel ? item.frameLabel + ' · ' : '') + item.question;
      head.appendChild(q);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'secondary small';
      btn.textContent = 'AI 起草';
      head.appendChild(btn);
      row.appendChild(head);

      var status = document.createElement('span');
      status.className = 'oq-status';
      row.appendChild(status);

      var body = document.createElement('div');
      body.className = 'oq-body';
      row.appendChild(body);

      btn.addEventListener('click', function () {
        draftOpenQuestion(item, { btn: btn, status: status, body: body });
      });

      els.oqList.appendChild(row);
    });
  }

  /** 起草：BYOK 配置检查 → 拼提示词 → callChat → 放进可编辑 textarea 等人检查 */
  async function draftOpenQuestion(item, ui) {
    ui.btn.disabled = true;
    ui.status.textContent = '起草中…';
    try {
      var settingsBag = await window.JC.loadAiSettings();
      if (!settingsBag.configured) {
        ui.status.textContent = '先在「编辑简历 → AI 简历导入」里配置接口地址 + API Key';
        return;
      }
      var s = settingsBag.settings;
      var prompt = window.JC.buildAnswerPrompt(item.question, resumeSnapshot());
      var result = await window.JC.callChat({
        baseURL: s.baseURL,
        apiKey: s.apiKey,
        model: s.model,
        messages: prompt.messages,
        responseFormat: false,
        maxTokens: 800
      });
      if (!result.ok) {
        ui.status.textContent = result.message || '起草失败，请稍后重试';
        return;
      }
      var parsed = window.JC.parseAnswer(result.content);
      if (!parsed.ok) {
        ui.status.textContent = 'AI 返回了空内容，请重试';
        return;
      }
      ui.status.textContent = '';
      showDraftEditor(item, ui, parsed.text);
    } catch (e) {
      ui.status.textContent = String((e && e.message) || e);
    } finally {
      ui.btn.disabled = false;
    }
  }

  /** 人检查环节：草稿进可编辑 textarea，点「填入」才写页面 */
  function showDraftEditor(item, ui, draft) {
    ui.body.innerHTML = '';

    var area = document.createElement('textarea');
    area.className = 'oq-draft';
    area.rows = 6;
    area.value = draft;
    ui.body.appendChild(area);

    var actions = document.createElement('div');
    actions.className = 'oq-actions';

    var fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = 'primary small';
    fillBtn.textContent = '填入此框';
    actions.appendChild(fillBtn);

    var redraft = document.createElement('button');
    redraft.type = 'button';
    redraft.className = 'link tiny';
    redraft.textContent = '重新起草';
    actions.appendChild(redraft);

    var discard = document.createElement('button');
    discard.type = 'button';
    discard.className = 'link tiny';
    discard.textContent = '放弃';
    actions.appendChild(discard);

    ui.body.appendChild(actions);

    fillBtn.addEventListener('click', function () {
      fillOpenQuestion(item, area.value, ui, fillBtn);
    });
    redraft.addEventListener('click', function () {
      ui.body.innerHTML = '';
      draftOpenQuestion(item, ui);
    });
    discard.addEventListener('click', function () {
      ui.body.innerHTML = '';
      ui.status.textContent = '已放弃，未写入页面。';
    });
  }

  /** 填入：只走 JC_FILL_ONE 写值，不提交表单 */
  async function fillOpenQuestion(item, value, ui, fillBtn) {
    var text = typeof value === 'string' ? value.trim() : '';
    if (!text) {
      ui.status.textContent = '内容是空的，没有写入。';
      return;
    }
    if (!activeTabId) {
      var tab = await currentTab();
      if (tab && tab.id) {
        activeTabId = tab.id;
        activeUrl = tab.url || activeUrl;
      }
    }
    if (!activeTabId) {
      ui.status.textContent = '没有可填充的标签页。';
      return;
    }
    fillBtn.disabled = true;
    ui.status.textContent = '填入中…';
    try {
      var res = await sendToFrame(activeTabId, item.frameId || 0, {
        type: 'JC_FILL_ONE',
        key: 'open_question',
        value: text,
        label: item.question.slice(0, 40),
        selector: item.selector
      });
      if (res && res.ok) {
        ui.body.innerHTML = '';
        ui.status.textContent = '已填入 ✓（只写值，未提交表单）';
      } else {
        ui.status.textContent = '填入失败：' + ((res && res.error) || '页面上找不到这个框，可刷新后重试');
      }
    } catch (e) {
      ui.status.textContent = String((e && e.message) || e);
    } finally {
      fillBtn.disabled = false;
    }
  }

  async function copyReport() {
    if (!lastReport) return;
    var text = window.JC.reportToText(lastReport, { url: activeUrl });
    try {
      await navigator.clipboard.writeText(text);
      els.copyStatus.textContent = '已复制';
    } catch (e) {
      els.copyStatus.textContent = '复制失败，请手动选中';
    }
  }

  /* -------------------------------------------------------------- 学习流 */

  function attrSample(entry) {
    var attrs = entry.attrs || {};
    var parts = [];
    ['id', 'name', 'placeholder', 'ariaLabel'].forEach(function (key) {
      if (attrs[key]) parts.push(key + '=' + String(attrs[key]).slice(0, 60));
    });
    return parts.join(' · ') || '（无可匹配属性）';
  }

  function fieldChoices() {
    var keys = fieldKeys();
    var out = [];
    for (var i = 0; i < keys.length; i++) out.push({ key: keys[i], label: fieldLabel(keys[i]) });
    return out;
  }

  function renderLearnList() {
    els.learnList.innerHTML = '';
    var choices = fieldChoices();
    var keys = choices.map(function (c) { return c.key; });

    learnEntries.forEach(function (entry) {
      var item = document.createElement('div');
      item.className = 'learn-item';

      var label = document.createElement('div');
      label.className = 'li-label';
      var prefix = entry.frameLabel ? entry.frameLabel + ' · ' : '';
      label.textContent = prefix + (entry.label || entry.selector || '（无标签字段）');
      item.appendChild(label);

      var meta = document.createElement('div');
      meta.className = 'li-meta';
      meta.appendChild(document.createTextNode(attrSample(entry) + ' → '));
      var selector = document.createElement('span');
      selector.className = 'li-selector';
      selector.textContent = entry.selector;
      meta.appendChild(selector);
      item.appendChild(meta);

      var select = document.createElement('select');
      select.setAttribute('data-learn-index', String(entry.index));

      var ignore = document.createElement('option');
      ignore.value = '__ignore__';
      ignore.textContent = '忽略（不生成规则）';
      select.appendChild(ignore);

      choices.forEach(function (choice) {
        var option = document.createElement('option');
        option.value = choice.key;
        option.textContent = choice.label + ' · ' + choice.key;
        select.appendChild(option);
      });

      select.value = entry.suggestedKey && keys.indexOf(entry.suggestedKey) !== -1 ? entry.suggestedKey : '__ignore__';
      item.appendChild(select);
      els.learnList.appendChild(item);
    });
  }

  async function handleLearn() {
    if (busy) return;
    busy = true;
    els.learnBtn.disabled = true;
    showResult('ok', '正在扫描当前页…', '只列出可见、可填的 input / textarea / select（含 iframe / Shadow DOM）。');

    try {
      var tab = await prepareTab();
      if (!tab) return;

      var targets = await frameTargets(tab.id);
      learnEntries = [];
      var framesWithFields = 0;

      // 迭代 5：逐 frame 扫描，每个 frame 的 entries 打上 frameLabel 后合并
      for (var i = 0; i < targets.length; i++) {
        var res = await sendToFrame(tab.id, targets[i].frameId, { type: 'JC_SCAN_FIELDS' });
        if (!res || !res.ok || !Array.isArray(res.entries) || !res.entries.length) continue;
        framesWithFields++;
        var label = window.JC.frameLabel(res.frameUrl || res.url || targets[i].url);
        var tagged = window.JC.tagEntriesWithFrame(res.entries, label);
        learnEntries = learnEntries.concat(tagged);
      }

      // 保存规则仍用主 frame 的 host 作 sitePattern（子 frame 多为第三方域名）
      learnHost = hostOf(tab.url);

      if (!learnEntries.length) {
        els.learnPanel.hidden = true;
        showResult('error', '没有可学习的字段', '这个页面（含 iframe）没有可见的 input / textarea / select。');
        return;
      }

      els.learnScopeLabel.textContent = learnHost ? '只在此站点生效（' + learnHost + '）' : '只在此站点生效';
      els.learnScope.checked = Boolean(learnHost);
      renderLearnList();
      els.learnPanel.hidden = false;

      if (framesWithFields > 1) {
        showLearnStatus(
          '共 ' + framesWithFields + ' 个 frame、' + learnEntries.length + ' 个字段，选好后点「保存规则」。'
        );
        showResult(
          'ok',
          '扫描到 ' + learnEntries.length + ' 个字段（' + framesWithFields + ' 个 frame）',
          '列表里每项都标了来源 frame；在下方给每个字段选目标，或保持「忽略」。'
        );
      } else {
        showLearnStatus('扫描到 ' + learnEntries.length + ' 个字段，选好后点「保存规则」。');
        showResult('ok', '扫描到 ' + learnEntries.length + ' 个字段', '在下方给每个字段选目标，或保持「忽略」。');
      }
    } catch (e) {
      showResult('error', '扫描出错', String((e && e.message) || e));
    } finally {
      busy = false;
      els.learnBtn.disabled = false;
    }
  }

  async function saveLearnedRules() {
    var selects = els.learnList.querySelectorAll('select[data-learn-index]');
    var selection = {};
    for (var i = 0; i < selects.length; i++) {
      selection[selects[i].getAttribute('data-learn-index')] = selects[i].value;
    }

    var sitePattern = els.learnScope.checked ? learnHost : '';
    var rules = window.JC.buildRulesFromSelection(learnEntries, selection, { sitePattern: sitePattern });
    if (!rules.length) {
      showLearnStatus('没有选中任何字段，先给至少一个字段选目标。', 'warn');
      return;
    }

    els.learnSave.disabled = true;
    var saved = 0;
    var errors = [];
    try {
      for (var r = 0; r < rules.length; r++) {
        var result = await window.JC.addRule(rules[r]);
        if (result.ok) saved++;
        else errors.push((result.errors || []).join('；'));
      }
      if (saved) {
        showLearnStatus('已保存 ' + saved + ' 条规则' + (errors.length ? '，' + errors.length + ' 条失败' : '') + '。', errors.length ? 'warn' : '');
        showResult('ok', '已学习 ' + saved + ' 条规则', sitePattern ? '仅对 ' + sitePattern + ' 生效。' : '对所有站点生效。');
      } else {
        showLearnStatus('规则没有保存成功：' + errors.join('；'), 'warn');
      }
    } finally {
      els.learnSave.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- 启动 */

  async function boot() {
    resume = await window.JC.getResume();
    renderProfile();
    if (typeof window.JC.loadSettings === 'function') {
      try {
        var settingsBag = await window.JC.loadSettings();
        appSettings = settingsBag.settings || appSettings;
      } catch (e) {
        /* 读取失败就保持默认（不预览直接填） */
      }
    }
    await refreshPending();
    window.JC.onResumeChanged(function (next) {
      resume = next;
      renderProfile();
    });
  }

  els.fillBtn.addEventListener('click', handleFill);
  els.learnBtn.addEventListener('click', handleLearn);
  els.learnSave.addEventListener('click', saveLearnedRules);
  els.learnClose.addEventListener('click', function () {
    els.learnPanel.hidden = true;
  });
  els.copyReport.addEventListener('click', copyReport);
  els.previewConfirm.addEventListener('click', confirmPreview);
  els.previewCancel.addEventListener('click', function () {
    hidePreview();
    showResult('ok', '已取消预览', '页面没有被写入任何内容。');
  });
  els.pendingToggle.addEventListener('click', function () {
    var hidden = els.pendingList.hidden;
    els.pendingList.hidden = !hidden;
    els.pendingToggle.textContent = hidden ? '收起' : '展开';
  });
  els.pendingClear.addEventListener('click', function () {
    window.JC.clearPendingItems().then(function () {
      refreshPending();
    });
  });
  els.refreshBtn.addEventListener('click', boot);
  els.optionsBtn.addEventListener('click', function () {
    chrome.runtime.openOptionsPage();
  });

  boot().catch(function (e) {
    showResult('error', '读取简历失败', String((e && e.message) || e));
  });
})();
