/**
 * JustClick — options（迭代 3：简历模板重构）
 *
 * 页面结构：工具条（导出/导入/清空）→ 完整度 → 三组模板 → 待填清单 → 映射规则。
 * 交互原则：每一项失焦即保存（防抖 400ms，可注入计时器，逻辑在 lib/template.js），
 * 没有「保存」按钮；内置字段不可删只能清空，自定义项可删。
 */
(function () {
  'use strict';

  var els = {
    template: document.getElementById('template'),
    completenessTotal: document.getElementById('completeness-total'),
    completenessBar: document.getElementById('completeness-bar'),
    exportBtn: document.getElementById('export-btn'),
    importBtn: document.getElementById('import-btn'),
    importInput: document.getElementById('import-input'),
    clearBtn: document.getElementById('clear-btn'),
    saveHint: document.getElementById('save-hint'),
    status: document.getElementById('status'),
    errors: document.getElementById('errors'),
    pendingList: document.getElementById('pending-list'),
    pendingRefresh: document.getElementById('pending-refresh'),
    pendingStatus: document.getElementById('pending-status'),
    rulesList: document.getElementById('rules-list'),
    addRuleBtn: document.getElementById('add-rule-btn'),
    reloadRulesBtn: document.getElementById('reload-rules-btn'),
    rulesStatus: document.getElementById('rules-status'),
    aiBaseUrl: document.getElementById('ai-base-url'),
    aiApiKey: document.getElementById('ai-api-key'),
    aiKeyClear: document.getElementById('ai-key-clear'),
    aiModel: document.getElementById('ai-model'),
    aiTest: document.getElementById('ai-test'),
    aiTestStatus: document.getElementById('ai-test-status'),
    aiConfigBadge: document.getElementById('ai-config-badge'),
    aiDrop: document.getElementById('ai-drop'),
    aiFileBtn: document.getElementById('ai-file-btn'),
    aiFile: document.getElementById('ai-file'),
    aiPaste: document.getElementById('ai-paste'),
    aiParse: document.getElementById('ai-parse'),
    aiReset: document.getElementById('ai-reset'),
    aiTextMeta: document.getElementById('ai-text-meta'),
    aiStatus: document.getElementById('ai-status'),
    aiPreview: document.getElementById('ai-preview'),
    aiPreviewBody: document.getElementById('ai-preview-body'),
    aiPreviewCount: document.getElementById('ai-preview-count'),
    aiApply: document.getElementById('ai-apply'),
    aiCancel: document.getElementById('ai-cancel'),
    previewBeforeFill: document.getElementById('preview-before-fill'),
    prefsStatus: document.getElementById('prefs-status'),
    statsBody: document.getElementById('stats-body'),
    statsExport: document.getElementById('stats-export'),
    statsClear: document.getElementById('stats-clear'),
    statsRefresh: document.getElementById('stats-refresh'),
    statsStatus: document.getElementById('stats-status'),
    sectionsBody: document.getElementById('sections-body'),
    sectionsCount: document.getElementById('sections-count')
  };

  var model = null;
  var groups = [];
  var rulesState = [];

  var saver = window.JC.createDebouncedSaver({
    delay: window.JC.SAVE_DELAY,
    save: function () {
      return persist();
    }
  });

  /* ---------------------------------------------------------------- 提示 */

  function setStatus(text, kind) {
    els.status.textContent = text;
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function setPendingStatus(text, kind) {
    els.pendingStatus.textContent = text;
    els.pendingStatus.className = 'status' + (kind ? ' ' + kind : '');
  }

  function setRulesStatus(text, kind) {
    els.rulesStatus.textContent = text;
    els.rulesStatus.className = 'status' + (kind ? ' ' + kind : '');
  }

  function showErrors(list, kind) {
    els.errors.className = 'errors' + (kind ? ' ' + kind : '');
    if (!list || !list.length) {
      els.errors.hidden = true;
      els.errors.textContent = '';
      return;
    }
    els.errors.hidden = false;
    els.errors.textContent = list.join('\n');
  }

  /* -------------------------------------------------------------- 数据层 */

  /** 把一行输入写回 model（不做 trim，避免打字过程中光标乱跳） */
  function setValue(target, key, raw) {
    if (key === 'summary' || key === 'experience') {
      target.summary = raw;
      target.experience = raw;
      return;
    }
    if (key === 'fullName') {
      // 全名特殊：等于「姓 + 名」自动拼接结果时不留值（保持自动），
      // 只有用户真的写了别的内容（或手动清空）才记成手动并冻结自动拼接
      var trimmed = typeof raw === 'string' ? raw.trim() : '';
      var composed = window.JC.composeFullName(target.basics.firstName, target.basics.lastName);
      if (trimmed && trimmed !== composed) {
        target.basics.fullName = raw;
        target.fullNameManual = true;
      } else if (!trimmed && composed) {
        target.basics.fullName = '';
        target.fullNameManual = true;
      } else {
        target.basics.fullName = '';
        target.fullNameManual = false;
      }
      return;
    }
    if (window.JC.isBuiltinFieldKey(key)) {
      target.basics[key] = raw;
      return;
    }
    for (var i = 0; i < target.customFields.length; i++) {
      if (target.customFields[i].key === key) {
        target.customFields[i].value = raw;
        return;
      }
    }
  }

  function currentValue(key) {
    if (key === 'summary' || key === 'experience') return model.summary || '';
    if (window.JC.isBuiltinFieldKey(key)) return model.basics[key] || '';
    for (var i = 0; i < model.customFields.length; i++) {
      if (model.customFields[i].key === key) return model.customFields[i].value || '';
    }
    return '';
  }

  function persist() {
    return window.JC.saveResume(model).then(function (result) {
      if (!result.ok) {
        showErrors(result.errors);
        setStatus('保存失败，请检查提示项', 'warn');
        return result;
      }
      model = result.resume;
      showErrors(result.warnings && result.warnings.length ? result.warnings : null, 'warn');
      var d = new Date(result.resume.updatedAt);
      els.saveHint.textContent = '已保存 ✓ ' + (isNaN(d.getTime()) ? '' : d.toLocaleTimeString('zh-CN'));
      setStatus('本地已保存（' + model.customFields.length + ' 个自定义项）');
      updateCompleteness();
      return result;
    }).catch(function (error) {
      setStatus('保存失败：' + ((error && error.message) || error), 'warn');
      return { ok: false };
    });
  }

  /* ---------------------------------------------------------- 完整度 */

  function updateCompleteness() {
    groups = window.JC.templatesFor(model, { seed: false });
    var stats = window.JC.computeCompleteness(groups, model);
    var sstats = window.JC.sectionCompleteness(model.sections);
    var total = stats.total + sstats.total;
    var filled = stats.filled + sstats.filled;
    els.completenessTotal.textContent = filled + ' / ' + total;
    els.completenessBar.style.width = (total ? Math.round((filled / total) * 100) : 0) + '%';

    for (var i = 0; i < stats.groups.length; i++) {
      var detail = stats.groups[i];
      var count = document.querySelector('[data-group-count="' + detail.id + '"]');
      if (count) count.textContent = '已填 ' + detail.filled + ' / ' + detail.total;
      var bar = document.querySelector('[data-group-bar="' + detail.id + '"] i');
      if (bar) bar.style.width = detail.percent + '%';
    }
    updateSectionCompleteness();
    return stats;
  }

  /* ------------------------------------------------------------ 模板渲染 */

  function composedNamePreview() {
    var composed = window.JC.composeFullName(model.basics.firstName, model.basics.lastName);
    if (!composed) return '';
    if (model.fullNameManual === true) return '';
    return '留空自动拼接：' + composed;
  }

  function fieldInput(row) {
    var input = document.createElement(row.multiline ? 'textarea' : 'input');
    input.id = 'f-' + row.key;
    input.setAttribute('data-field-key', row.key);
    input.setAttribute('data-group', row.group);
    input.autocomplete = 'off';
    if (row.multiline) {
      input.rows = 4;
      input.placeholder = row.placeholder || '';
    } else {
      input.type = row.type || 'text';
      input.placeholder = row.placeholder || '';
    }
    input.value = row.value || '';
    if (row.autoCompose) {
      var preview = composedNamePreview();
      if (preview) input.placeholder = preview;
    }

    input.addEventListener('input', function () {
      setValue(model, row.key, input.value);
      saver.push(model);
      updateCompleteness();
    });
    input.addEventListener('blur', function () {
      setValue(model, row.key, input.value);
      saver.push(model);
      saver.flush();
    });
    return input;
  }

  function createRow(row) {
    var wrap = document.createElement('div');
    wrap.className = 'tpl-row' + (row.multiline ? ' wide' : '') + (row.kind === 'custom' ? ' custom' : '');
    wrap.setAttribute('data-tpl-row', '');
    wrap.setAttribute('data-key', row.key);

    var label = document.createElement('label');
    label.className = 'tpl-label';
    label.setAttribute('for', 'f-' + row.key);
    label.textContent = row.label;
    wrap.appendChild(label);

    var body = document.createElement('div');
    body.className = 'tpl-body';
    body.appendChild(fieldInput(row));
    wrap.appendChild(body);

    if (row.kind === 'custom') {
      var key = document.createElement('code');
      key.className = 'tpl-key';
      key.textContent = row.key;
      key.title = '存储用 key（自定义项）';
      wrap.appendChild(key);

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'danger small';
      remove.textContent = '删除';
      remove.addEventListener('click', function () {
        var result = window.JC.removeCustomField(model, row.key);
        if (!result.ok) {
          showErrors([result.error], 'warn');
          return;
        }
        model = result.resume;
        persist().then(function () {
          renderGroups();
          renderPending();
        });
      });
      wrap.appendChild(remove);
    }

    return wrap;
  }

  function startDraft(groupId) {
    var rowsHost = document.querySelector('[data-group-rows="' + groupId + '"]');
    if (!rowsHost || rowsHost.querySelector('[data-draft]')) return;

    var draft = document.createElement('div');
    draft.className = 'tpl-row draft';
    draft.setAttribute('data-draft', '');

    var labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.placeholder = '新字段名，如 期望薪资 / portfolio';
    labelInput.autocomplete = 'off';
    labelInput.className = 'draft-label';

    var hint = document.createElement('span');
    hint.className = 'draft-hint';
    hint.textContent = '写名字后回车或点「添加」，key 会自动生成（同一个名字不会重复创建）';

    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'primary small';
    add.textContent = '添加';

    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ghost small';
    cancel.textContent = '取消';

    function commit() {
      var result = window.JC.addCustomField(model, labelInput.value, groupId);
      if (!result.ok) {
        hint.textContent = result.error || '添加失败';
        hint.className = 'draft-hint warn';
        return;
      }
      model = result.resume;
      persist().then(function () {
        renderGroups();
        var input = document.querySelector('[data-field-key="' + result.field.key + '"]');
        if (input) input.focus();
      });
    }

    add.addEventListener('click', commit);
    cancel.addEventListener('click', function () {
      draft.remove();
    });
    labelInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      }
    });

    draft.appendChild(labelInput);
    draft.appendChild(hint);
    draft.appendChild(add);
    draft.appendChild(cancel);
    rowsHost.appendChild(draft);
    labelInput.focus();
  }

  function renderGroups() {
    els.template.innerHTML = '';
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];

      var section = document.createElement('section');
      section.className = 'card group';
      section.setAttribute('data-group', group.id);

      var head = document.createElement('div');
      head.className = 'group-head';
      var title = document.createElement('h2');
      title.textContent = group.title;
      head.appendChild(title);
      var count = document.createElement('span');
      count.className = 'group-count';
      count.setAttribute('data-group-count', group.id);
      count.textContent = '已填 0 / 0';
      head.appendChild(count);
      section.appendChild(head);

      var bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('data-group-bar', group.id);
      bar.appendChild(document.createElement('i'));
      section.appendChild(bar);

      if (group.hint) {
        var hint = document.createElement('p');
        hint.className = 'section-hint';
        hint.textContent = group.hint;
        section.appendChild(hint);
      }

      var rowsHost = document.createElement('div');
      rowsHost.className = 'tpl-rows';
      rowsHost.setAttribute('data-group-rows', group.id);
      for (var r = 0; r < group.rows.length; r++) rowsHost.appendChild(createRow(group.rows[r]));
      section.appendChild(rowsHost);

      var actions = document.createElement('div');
      actions.className = 'actions';
      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ghost small';
      addBtn.textContent = '+ 添加自定义项';
      addBtn.addEventListener('click', function (groupId) {
        return function () {
          startDraft(groupId);
        };
      }(group.id));
      actions.appendChild(addBtn);
      section.appendChild(actions);

      els.template.appendChild(section);
    }
    updateCompleteness();
  }

  /* ------------------------------------------------------------ 经历区（迭代 9A） */

  function sectionFieldMeta(module) {
    return {
      label: window.JC.SECTION_LABELS[module],
      fields: window.JC.SECTION_FIELDS[module] || [],
      labels: window.JC.SECTION_FIELD_LABELS[module] || {}
    };
  }

  function setSectionField(module, id, field, raw) {
    var list = model.sections && model.sections[module];
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) {
        list[i][field] = raw;
        return;
      }
    }
  }

  function sectionFieldInput(module, record, field, label) {
    var multiline = field === 'description';
    var isDate = field === 'start' || field === 'end';
    var input = document.createElement(multiline ? 'textarea' : 'input');
    input.id = 'sec-' + module + '-' + record.id + '-' + field;
    input.setAttribute('data-module', module);
    input.setAttribute('data-record-id', record.id);
    input.setAttribute('data-section-field', field);
    input.autocomplete = 'off';
    if (multiline) {
      input.rows = 3;
      input.placeholder = '简要描述职责与产出';
    } else {
      input.type = 'text';
      if (field === 'start') input.placeholder = 'YYYY-MM';
      else if (field === 'end') input.placeholder = 'YYYY-MM 或 present';
      else input.placeholder = label;
    }
    input.value = record[field] || '';

    var wrap = document.createElement('div');
    wrap.className = 'field' + (multiline ? ' wide' : '');
    var labelEl = document.createElement('label');
    labelEl.textContent = label;
    labelEl.setAttribute('for', input.id);
    wrap.appendChild(labelEl);
    wrap.appendChild(input);

    if (isDate) {
      // 日期框：输入过程不落盘（避免 400ms 防抖把半截日期存成非法值），失焦归一后再存。
      var hint = document.createElement('span');
      hint.className = 'field-error';
      hint.hidden = true;
      wrap.appendChild(hint);

      input.addEventListener('input', function () {
        hint.hidden = true;
        input.classList.remove('invalid');
      });
      input.addEventListener('blur', function () {
        var raw = input.value;
        if (!raw.trim()) {
          setSectionField(module, record.id, field, '');
          saver.push(model);
          saver.flush();
          return;
        }
        var normalized = window.JC.normalizeSectionDate(raw, field === 'end');
        if (normalized) {
          input.value = normalized;
          setSectionField(module, record.id, field, normalized);
          saver.push(model);
          saver.flush();
        } else {
          hint.textContent = '需为 YYYY-MM' + (field === 'end' ? ' 或 present' : '');
          hint.hidden = false;
          input.classList.add('invalid');
          // 不把非法值写进 model / 不落盘，避免整份简历存不进
        }
      });
    } else {
      input.addEventListener('input', function () {
        setSectionField(module, record.id, field, input.value);
        saver.push(model);
        updateSectionCompleteness();
      });
      input.addEventListener('blur', function () {
        setSectionField(module, record.id, field, input.value);
        saver.push(model);
        saver.flush();
      });
    }

    return wrap;
  }

  function sectionRecordCard(module, record, index, total) {
    var meta = sectionFieldMeta(module);
    var card = document.createElement('div');
    card.className = 'section-record';
    card.setAttribute('data-module', module);
    card.setAttribute('data-record-id', record.id);

    var head = document.createElement('div');
    head.className = 'section-record-head';
    var title = document.createElement('strong');
    title.textContent = meta.label + ' › 第 ' + (index + 1) + ' 条';
    head.appendChild(title);

    var actions = document.createElement('div');
    actions.className = 'section-record-actions';

    var up = document.createElement('button');
    up.type = 'button';
    up.className = 'ghost small';
    up.textContent = '上移';
    up.disabled = index === 0;
    up.addEventListener('click', function () {
      var result = window.JC.moveSectionRecord(model, module, record.id, 'up');
      if (!result.ok) {
        showErrors([result.error], 'warn');
        return;
      }
      model = result.resume;
      persist().then(renderSections);
    });
    actions.appendChild(up);

    var down = document.createElement('button');
    down.type = 'button';
    down.className = 'ghost small';
    down.textContent = '下移';
    down.disabled = index === total - 1;
    down.addEventListener('click', function () {
      var result = window.JC.moveSectionRecord(model, module, record.id, 'down');
      if (!result.ok) {
        showErrors([result.error], 'warn');
        return;
      }
      model = result.resume;
      persist().then(renderSections);
    });
    actions.appendChild(down);

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger small';
    del.textContent = '删除';
    del.addEventListener('click', function () {
      if (!window.confirm('确定删除这条' + meta.label + '？记录里的内容会被清掉。')) return;
      var result = window.JC.removeSectionRecord(model, module, record.id);
      if (!result.ok) {
        showErrors([result.error], 'warn');
        return;
      }
      model = result.resume;
      persist().then(renderSections);
    });
    actions.appendChild(del);

    head.appendChild(actions);
    card.appendChild(head);

    var grid = document.createElement('div');
    grid.className = 'section-fields';
    for (var f = 0; f < meta.fields.length; f++) {
      var field = meta.fields[f];
      grid.appendChild(sectionFieldInput(module, record, field, meta.labels[field] || field));
    }
    card.appendChild(grid);
    return card;
  }

  function renderSectionModule(module) {
    var meta = sectionFieldMeta(module);
    var list = (model.sections && model.sections[module]) || [];

    var block = document.createElement('div');
    block.className = 'section-module';
    block.setAttribute('data-section-module', module);

    var head = document.createElement('div');
    head.className = 'section-module-head';
    var title = document.createElement('h3');
    title.textContent = meta.label;
    head.appendChild(title);
    var count = document.createElement('span');
    count.className = 'group-count';
    count.setAttribute('data-section-count', module);
    head.appendChild(count);
    block.appendChild(head);

    var bar = document.createElement('div');
    bar.className = 'bar';
    bar.setAttribute('data-section-bar', module);
    bar.appendChild(document.createElement('i'));
    block.appendChild(bar);

    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'section-empty';
      var p = document.createElement('p');
      p.textContent = '还没有' + meta.label + '，点「添加一条」开始填写。';
      empty.appendChild(p);
      block.appendChild(empty);
    } else {
      var records = document.createElement('div');
      records.className = 'section-records';
      for (var r = 0; r < list.length; r++) {
        records.appendChild(sectionRecordCard(module, list[r], r, list.length));
      }
      block.appendChild(records);
    }

    var footer = document.createElement('div');
    footer.className = 'actions';
    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'ghost small';
    addBtn.textContent = '+ 添加一条';
    addBtn.addEventListener('click', function () {
      var result = window.JC.addSectionRecord(model, module);
      if (!result.ok) {
        showErrors([result.error], 'warn');
        return;
      }
      model = result.resume;
      persist().then(function () {
        renderSections();
        var first = document.querySelector(
          '[data-module="' + module + '"][data-record-id="' + result.record.id + '"] input, ' +
          '[data-module="' + module + '"][data-record-id="' + result.record.id + '"] textarea'
        );
        if (first) first.focus();
      });
    });
    footer.appendChild(addBtn);
    block.appendChild(footer);

    return block;
  }

  function renderSections() {
    els.sectionsBody.innerHTML = '';
    var modules = window.JC.SECTION_MODULES || ['education', 'work', 'project'];
    for (var m = 0; m < modules.length; m++) {
      els.sectionsBody.appendChild(renderSectionModule(modules[m]));
    }
    updateSectionCompleteness();
  }

  function updateSectionCompleteness() {
    var stats = window.JC.sectionCompleteness(model.sections);
    els.sectionsCount.textContent = '已填 ' + stats.filled + ' / ' + stats.total;
    for (var i = 0; i < stats.modules.length; i++) {
      var m = stats.modules[i];
      var count = document.querySelector('[data-section-count="' + m.module + '"]');
      if (count) count.textContent = m.records + ' 条 · 已填 ' + m.filled + ' / ' + m.total;
      var bar = document.querySelector('[data-section-bar="' + m.module + '"] i');
      if (bar) bar.style.width = m.percent + '%';
    }
    return stats;
  }

  /* ------------------------------------------------------------ 待填清单 */

  function focusField(key, label) {
    var input = document.querySelector('[data-field-key="' + key + '"]');
    if (input) {
      input.focus();
      input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return true;
    }
    // 模板里还没有这个字段：作为自定义项补进第三组
    var added = window.JC.addCustomField(model, label || key, 'extra');
    if (!added.ok) return false;
    model = added.resume;
    return persist().then(function () {
      renderGroups();
      var next = document.querySelector('[data-field-key="' + added.field.key + '"]');
      if (next) {
        next.focus();
        next.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    });
  }

  async function renderPending() {
    try {
      var bag = await window.JC.getPendingItems();
      var items = bag.items || [];
      els.pendingList.innerHTML = '';

      if (!items.length) {
        var empty = document.createElement('p');
        empty.className = 'empty';
        empty.textContent = '没有待填项。填充时表单认出来但简历没值的字段会出现在这里。';
        els.pendingList.appendChild(empty);
        setPendingStatus('');
        return;
      }

      items.forEach(function (item) {
        var row = document.createElement('div');
        row.className = 'pending-row';
        row.setAttribute('data-pending-key', item.key);

        var label = document.createElement('span');
        label.className = 'pending-label';
        label.textContent = item.label;
        row.appendChild(label);

        var meta = document.createElement('span');
        meta.className = 'pending-meta';
        var when = item.at ? new Date(item.at) : null;
        meta.textContent =
          (item.host || '未知站点') +
          (when && !isNaN(when.getTime()) ? ' · ' + when.toLocaleString('zh-CN') : '');
        row.appendChild(meta);

        var go = document.createElement('button');
        go.type = 'button';
        go.className = 'ghost small';
        go.textContent = '去填写';
        go.addEventListener('click', function () {
          focusField(item.key, item.label);
        });
        row.appendChild(go);

        var ignore = document.createElement('button');
        ignore.type = 'button';
        ignore.className = 'link small';
        ignore.textContent = '忽略';
        ignore.addEventListener('click', function () {
          window.JC.removePendingItem(item.key).then(function () {
            renderPending();
          });
        });
        row.appendChild(ignore);

        els.pendingList.appendChild(row);
      });

      setPendingStatus('共 ' + items.length + ' 个待填项', 'ok');
    } catch (error) {
      setPendingStatus('读取待填清单失败：' + ((error && error.message) || error), 'warn');
    }
  }

  /* -------------------------------------------------------------- 规则表 */

  function currentFields() {
    var keys = window.JC.getFieldKeys(model);
    return keys.map(function (key) {
      return { key: key, label: window.JC.labelFor(model, key) };
    });
  }

  function fieldSelect(selected) {
    var select = document.createElement('select');
    var fields = currentFields();
    var found = false;
    fields.forEach(function (field) {
      var option = document.createElement('option');
      option.value = field.key;
      option.textContent = field.label + ' · ' + field.key;
      if (field.key === selected) {
        option.selected = true;
        found = true;
      }
      select.appendChild(option);
    });
    if (!found && selected) {
      var option = document.createElement('option');
      option.value = selected;
      option.textContent = selected;
      option.selected = true;
      select.appendChild(option);
    }
    return select;
  }

  function labeledField(text, control) {
    var wrap = document.createElement('div');
    wrap.className = 'field';
    var label = document.createElement('label');
    label.textContent = text;
    wrap.appendChild(label);
    wrap.appendChild(control);
    return wrap;
  }

  function rulePatch(rule, patch) {
    window.JC.updateRule(rule.id, patch).then(function (result) {
      if (!result.ok) {
        showErrors(result.errors);
        setRulesStatus('规则未保存：' + result.errors.join('；'), 'warn');
        return;
      }
      showErrors(null);
      setRulesStatus('已保存规则 ' + result.rule.match.pattern, 'ok');
      for (var i = 0; i < rulesState.length; i++) {
        if (rulesState[i].id === result.rule.id) rulesState[i] = result.rule;
      }
    }).catch(function (error) {
      setRulesStatus('规则保存失败：' + ((error && error.message) || error), 'warn');
    });
  }

  function createRuleCard(rule, index) {
    var card = document.createElement('div');
    card.className = 'rule';
    card.setAttribute('data-rule-id', rule.id);

    var head = document.createElement('div');
    head.className = 'rule-head';
    var title = document.createElement('div');
    title.className = 'rule-title';

    var enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = rule.enabled !== false;
    enabled.addEventListener('change', function () {
      rulePatch(rule, { enabled: enabled.checked });
    });
    title.appendChild(enabled);

    var titleText = document.createElement('span');
    titleText.textContent = '规则 ' + (index + 1) + (rule.enabled === false ? '（已禁用）' : '');
    title.appendChild(titleText);
    head.appendChild(title);

    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger small';
    remove.textContent = '删除';
    remove.addEventListener('click', function () {
      window.JC.deleteRule(rule.id).then(function (result) {
        if (!result.ok) {
          setRulesStatus('删除失败：' + (result.errors || []).join('；'), 'warn');
          return;
        }
        setRulesStatus('已删除规则', 'ok');
        loadRules();
      });
    });
    head.appendChild(remove);
    card.appendChild(head);

    var grid = document.createElement('div');
    grid.className = 'rule-grid';

    var target = fieldSelect(rule.target);
    target.addEventListener('change', function () {
      rulePatch(rule, { target: target.value });
    });
    grid.appendChild(labeledField('目标字段', target));

    var matchType = document.createElement('select');
    window.JC.MATCH_TYPES.forEach(function (type) {
      var option = document.createElement('option');
      option.value = type;
      option.textContent = type;
      if (type === rule.match.matchType) option.selected = true;
      matchType.appendChild(option);
    });
    matchType.addEventListener('change', function () {
      rulePatch(rule, { match: { matchType: matchType.value } });
    });
    grid.appendChild(labeledField('匹配方式', matchType));

    var pattern = document.createElement('input');
    pattern.type = 'text';
    pattern.value = rule.match.pattern;
    pattern.placeholder = 'expected_salary';
    pattern.addEventListener('change', function () {
      rulePatch(rule, { match: { pattern: pattern.value } });
    });
    grid.appendChild(labeledField('匹配文本', pattern));

    var site = document.createElement('input');
    site.type = 'text';
    site.value = rule.scope && rule.scope.sitePattern ? rule.scope.sitePattern : '';
    site.placeholder = '空 = 全站，如 jobs.example.com';
    site.addEventListener('change', function () {
      rulePatch(rule, { scope: { sitePattern: site.value } });
    });
    grid.appendChild(labeledField('站点限制', site));

    card.appendChild(grid);

    var attrsRow = document.createElement('div');
    attrsRow.className = 'rule-attrs';
    window.JC.ALLOWED_ATTRS.forEach(function (attr) {
      var label = document.createElement('label');
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.value = attr;
      box.checked = rule.match.attrs.indexOf(attr) !== -1;
      box.addEventListener('change', function () {
        var attrs = [];
        var boxes = attrsRow.querySelectorAll('input[type="checkbox"]');
        for (var i = 0; i < boxes.length; i++) {
          if (boxes[i].checked) attrs.push(boxes[i].value);
        }
        rulePatch(rule, { match: { attrs: attrs } });
      });
      label.appendChild(box);
      label.appendChild(document.createTextNode(attr));
      attrsRow.appendChild(label);
    });
    card.appendChild(attrsRow);

    var foot = document.createElement('div');
    foot.className = 'rule-foot';
    var meta = document.createElement('span');
    meta.className = 'rule-meta';
    meta.textContent =
      '来源 ' + (rule.source || 'manual') + ' · 命中 ' + (rule.hitCount || 0) + ' 次 · ' + (rule.createdAt || '');
    foot.appendChild(meta);
    card.appendChild(foot);

    return card;
  }

  function renderRules(rules) {
    els.rulesList.innerHTML = '';
    if (!rules.length) {
      var empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = '还没有映射规则。可以在 popup 里点「从当前页学习」，或点下方「新增规则」手写一条。';
      els.rulesList.appendChild(empty);
      return;
    }
    for (var i = 0; i < rules.length; i++) els.rulesList.appendChild(createRuleCard(rules[i], i));
  }

  async function loadRules() {
    try {
      var bag = await window.JC.getRules();
      rulesState = bag.fieldRules || [];
      renderRules(rulesState);
      setRulesStatus('共 ' + rulesState.length + ' 条规则，修改后自动保存', 'ok');
    } catch (error) {
      setRulesStatus('读取规则失败：' + ((error && error.message) || error), 'warn');
    }
  }

  async function addRule() {
    var fields = currentFields();
    var target = fields.length ? fields[0].key : 'fullName';
    var rule = window.JC.createRule({
      match: { attrs: ['name'], pattern: target, matchType: 'contains' },
      target: target,
      scope: { sitePattern: '' },
      source: 'manual'
    });
    var result = await window.JC.addRule(rule);
    if (!result.ok) {
      showErrors(result.errors);
      setRulesStatus('新增规则失败：' + result.errors.join('；'), 'warn');
      return;
    }
    showErrors(null);
    await loadRules();
    setRulesStatus('已新增规则：name 包含 ' + target + ' → ' + target, 'ok');
  }

  /* -------------------------------------------------------------- 数据管理 */

  function exportJson() {
    var text = window.JC.exportJSON(model);
    var blob = new Blob([text], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'justclick-resume.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    setStatus('已导出 justclick-resume.json（含自定义字段与分组）', 'ok');
  }

  function importJson(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = async function () {
      var parsed = window.JC.importJSON(String(reader.result || ''));
      if (!parsed.ok) {
        showErrors(parsed.errors);
        setStatus('导入失败：JSON 结构不合法', 'warn');
        return;
      }
      var ok = window.confirm('导入会覆盖当前模板内容（含自定义字段），确定继续？');
      if (!ok) {
        setStatus('已取消导入');
        return;
      }
      var saved = await window.JC.saveResume(parsed.resume);
      if (!saved.ok) {
        showErrors(saved.errors);
        setStatus('导入内容校验通过，但保存失败', 'warn');
        return;
      }
      model = saved.resume;
      renderGroups();
      renderSections();
      renderPending();
      await loadRules();
      var notices = (parsed.warnings || []).concat(saved.warnings || []);
      showErrors(notices, notices.length ? 'warn' : null);
      setStatus('已导入并保存', 'ok');
    };
    reader.onerror = function () {
      setStatus('文件读取失败', 'warn');
    };
    reader.readAsText(file);
  }

  async function clearAll() {
    if (!window.confirm('确定清空本机保存的简历数据？此操作不可撤销。')) return;
    await window.JC.clearResume();
    var loaded = await window.JC.getResume();
    var seeded = window.JC.seedTemplateResume(loaded, { force: true });
    model = seeded.resume;
    await persist();
    renderGroups();
    renderSections();
    showErrors(null);
    setStatus('已清空', 'ok');
  }

  /* ---------------------------------------------------------- AI 简历导入 */

  var aiState = { settings: null, text: '', textSource: '', rows: [], busy: false };

  function setAiStatus(text, kind) {
    els.aiStatus.textContent = text;
    els.aiStatus.className = 'status' + (kind ? ' ' + kind : '');
  }

  function setAiTestStatus(text, kind) {
    els.aiTestStatus.textContent = text;
    els.aiTestStatus.className = 'status' + (kind ? ' ' + kind : '');
  }

  function aiSettingsFromForm() {
    return {
      baseURL: els.aiBaseUrl.value,
      apiKey: els.aiApiKey.value,
      model: els.aiModel.value
    };
  }

  function refreshAiBadge() {
    var configured = window.JC.isConfigured(aiState.settings);
    els.aiConfigBadge.textContent = configured ? '已配置' : '未配置';
    els.aiConfigBadge.className = 'badge' + (configured ? ' ok' : '');
  }

  async function loadAi() {
    try {
      var bag = await window.JC.loadAiSettings();
      aiState.settings = bag.settings;
      els.aiBaseUrl.value = bag.settings.baseURL || '';
      els.aiModel.value = bag.settings.model || '';
      // password 型输入框显示为 ●●●；点「清除」才真的删掉
      els.aiApiKey.value = bag.settings.apiKey || '';
      refreshAiBadge();
      if (bag.configured) {
        setAiStatus('已载入 AI 配置（' + bag.settings.model + '），可以上传简历了', 'ok');
      } else {
        setAiStatus('还没有配好 AI 接口：填 baseURL / API Key / 模型，点「测试连接」确认。没有 key 也能用上面的模板手填。');
      }
    } catch (error) {
      setAiStatus('读取 AI 设置失败：' + ((error && error.message) || error), 'warn');
    }
  }

  function saveAiField() {
    return window.JC.saveAiSettings(aiSettingsFromForm())
      .then(function (saved) {
        if (!saved.ok) {
          setAiStatus('设置未保存：' + saved.errors.join('；'), 'warn');
          return saved;
        }
        aiState.settings = saved.settings;
        refreshAiBadge();
        setAiStatus('AI 设置已保存（只存在本机，不随简历 JSON 导出）', 'ok');
        return saved;
      })
      .catch(function (error) {
        setAiStatus('设置保存失败：' + ((error && error.message) || error), 'warn');
        return { ok: false };
      });
  }

  async function testAiConnection() {
    var payload = aiSettingsFromForm();
    els.aiTest.disabled = true;
    setAiTestStatus('测试中…（最多 2 秒）');
    try {
      await saveAiField();
      var result = await window.JC.testConnection({
        baseURL: payload.baseURL,
        apiKey: payload.apiKey,
        model: payload.model
      });
      if (result.ok) {
        setAiTestStatus('✓ ' + (result.model || payload.model) + '（' + result.ms + 'ms）', 'ok');
      } else {
        setAiTestStatus('✗ ' + result.message, 'warn');
      }
    } catch (error) {
      setAiTestStatus('✗ ' + ((error && error.message) || error), 'warn');
    } finally {
      els.aiTest.disabled = false;
    }
  }

  function aiTextMeta(text, source) {
    if (!text) {
      els.aiTextMeta.textContent = '';
      return;
    }
    var chunk = window.JC.chunkText(text, window.JC.AI_TEXT_LIMIT);
    els.aiTextMeta.textContent =
      (source ? source + '：' : '') +
      chunk.originalLength +
      ' 字符' +
      (chunk.truncated ? '（超过 ' + chunk.limit + '，解析时只发前 ' + chunk.limit + ' 字符）' : '');
  }

  async function handleAiFile(file) {
    if (!file) return;
    if (!window.JC.isPdfFile(file.name) && !window.JC.isTextFile(file.name)) {
      setAiStatus('只支持 .pdf 与 .txt 文件', 'warn');
      return;
    }
    setAiStatus('读取文件：' + file.name + '…');
    els.aiTextMeta.textContent = '';
    try {
      var result = await window.JC.extractTextFromFile(file, {
        onProgress: function (done, total) {
          setAiStatus('提取 PDF 文本：' + done + ' / ' + total + ' 页…');
        }
      });
      if (!result.ok) {
        setAiStatus(result.error, 'warn');
        return;
      }
      aiState.text = result.text;
      aiState.textSource = file.name;
      aiTextMeta(result.text, file.name);
      setAiStatus('已读取 ' + file.name + '，点「开始解析」让 AI 抽取字段', 'ok');
    } catch (error) {
      setAiStatus('文件处理失败：' + ((error && error.message) || error), 'warn');
    }
  }

  function renderAiPreview(meta) {
    var rows = aiState.rows;
    els.aiPreviewBody.innerHTML = '';
    var lastGroup = null;

    for (var i = 0; i < rows.length; i++) {
      (function (row) {
        if (row.groupLabel) {
          if (row.groupLabel !== lastGroup) {
            lastGroup = row.groupLabel;
            var headTr = document.createElement('tr');
            headTr.className = 'ai-group-head';
            var headTd = document.createElement('td');
            headTd.colSpan = 5;
            headTd.textContent = row.groupLabel;
            headTr.appendChild(headTd);
            els.aiPreviewBody.appendChild(headTr);
          }
        } else {
          lastGroup = null;
        }

        var tr = document.createElement('tr');
        tr.setAttribute('data-ai-row', row.key);
        if (row.conflict) tr.className = 'conflict';

        var tdSkip = document.createElement('td');
        var skip = document.createElement('input');
        skip.type = 'checkbox';
        skip.checked = row.skip === true;
        skip.addEventListener('change', function () {
          row.skip = skip.checked;
          tr.className = (row.conflict ? 'conflict' : '') + (skip.checked ? ' skipped' : '');
        });
        tdSkip.appendChild(skip);
        tr.appendChild(tdSkip);

        var tdLabel = document.createElement('td');
        var name = document.createElement('strong');
        name.textContent = row.label;
        tdLabel.appendChild(name);
        var key = document.createElement('code');
        key.className = 'tpl-key';
        key.textContent = row.key;
        tdLabel.appendChild(key);
        tr.appendChild(tdLabel);

        var tdValue = document.createElement('td');
        var multiline = row.value.length > 60;
        var input = document.createElement(multiline ? 'textarea' : 'input');
        if (multiline) input.rows = 2;
        else input.type = 'text';
        input.value = row.value;
        input.setAttribute('data-ai-value', row.key);
        input.addEventListener('input', function () {
          row.value = input.value;
        });
        tdValue.appendChild(input);
        tr.appendChild(tdValue);

        var tdOver = document.createElement('td');
        var over = document.createElement('input');
        over.type = 'checkbox';
        over.checked = row.overwrite === true;
        over.disabled = !row.conflict;
        over.title = row.conflict ? '勾选后替换已有值' : '这个字段还没有值，直接新增';
        over.addEventListener('change', function () {
          row.overwrite = over.checked;
        });
        tdOver.appendChild(over);
        tr.appendChild(tdOver);

        var tdNote = document.createElement('td');
        tdNote.className = 'ai-note';
        if (row.conflict) {
          var existing = row.existing.length > 20 ? row.existing.slice(0, 20) + '…' : row.existing;
          tdNote.textContent = '已有：' + existing + '（默认保留）';
        } else {
          tdNote.textContent = '新增';
        }
        tr.appendChild(tdNote);

        els.aiPreviewBody.appendChild(tr);
      })(aiState.rows[i]);
    }

    var conflicts = 0;
    for (var c = 0; c < rows.length; c++) if (rows[c].conflict) conflicts++;
    els.aiPreviewCount.textContent =
      rows.length + ' 行' + (conflicts ? ' · ' + conflicts + ' 行已有值（默认不覆盖）' : '') + (meta && meta.degraded ? ' · 已降级重试' : '');
    els.aiPreview.hidden = false;
  }

  async function parseWithAi() {
    if (aiState.busy) return;
    var payload = aiSettingsFromForm();
    if (!window.JC.isConfigured(payload)) {
      setAiStatus('先完成上面的 AI 设置：填 baseURL / API Key / 模型，点「测试连接」验证通过后再解析。', 'warn');
      return;
    }
    var pasted = els.aiPaste.value.trim();
    var text = pasted || aiState.text;
    if (!text) {
      setAiStatus('先上传 PDF / TXT，或把简历文本粘贴到下面的框里', 'warn');
      return;
    }

    aiState.busy = true;
    els.aiParse.disabled = true;
    els.aiPreview.hidden = true;
    setAiStatus('AI 正在解析，最长 60 秒…（简历文本只发往 ' + payload.baseURL + '）');
    try {
      var specs = window.JC.buildFieldSpecs(model);
      var result = await window.JC.extractResume({
        baseURL: payload.baseURL,
        apiKey: payload.apiKey,
        model: payload.model,
        fieldSpecs: specs,
        text: text
      });
      if (!result.ok) {
        setAiStatus('解析失败：' + result.message, 'warn');
        return;
      }
      var sectionRows = window.JC.previewSectionRows(result.sections, model);
      aiState.rows = window.JC.previewRows(result.fields, model, specs).concat(sectionRows);
      renderAiPreview(result);
      var ignored = result.ignored && result.ignored.length ? '，忽略 ' + result.ignored.length + ' 个未知 key' : '';
      setAiStatus(
        'AI 抽到 ' + aiState.rows.length + ' 个字段' + ignored + '。核对下面的预览，确认后才写入。',
        'ok'
      );
    } catch (error) {
      setAiStatus('解析异常：' + ((error && error.message) || error), 'warn');
    } finally {
      aiState.busy = false;
      els.aiParse.disabled = false;
    }
  }

  async function applyAiPreview() {
    var result = window.JC.applyAiRows(model, aiState.rows, {});
    if (!result.ok) {
      setAiStatus('没有写入：' + (result.errors || []).join('；'), 'warn');
      return;
    }
    var saved = await window.JC.saveResume(result.resume);
    if (!saved.ok) {
      setAiStatus('AI 结果校验通过，但保存失败：' + saved.errors.join('；'), 'warn');
      return;
    }
    model = saved.resume;
    // 先重算模板分组（新字段要出现在第三组），再重绘
    updateCompleteness();
    renderGroups();
    renderSections();
    renderPending();
    els.aiPreview.hidden = true;
    aiState.rows = [];
    var parts = ['已写入 ' + result.applied.length + ' 项'];
    if (result.kept.length) parts.push('保留原值 ' + result.kept.length + ' 项');
    if (result.skipped.length) parts.push('跳过 ' + result.skipped.length + ' 项');
    setAiStatus(parts.join('，') + '。可到任意申请页点 JustClick 一键填充（不会自动打开页面）。', 'ok');
  }

  function resetAiInput() {
    aiState.text = '';
    aiState.textSource = '';
    aiState.rows = [];
    els.aiPaste.value = '';
    els.aiFile.value = '';
    els.aiTextMeta.textContent = '';
    els.aiPreview.hidden = true;
    els.aiPreviewBody.innerHTML = '';
    setAiStatus('已清空输入', '');
  }

  function initAiEvents() {
    els.aiTest.addEventListener('click', testAiConnection);
    els.aiKeyClear.addEventListener('click', function () {
      window.JC.clearApiKey().then(function (result) {
        if (!result.ok) {
          setAiStatus('清除失败：' + (result.errors || []).join('；'), 'warn');
          return;
        }
        aiState.settings = result.settings;
        els.aiApiKey.value = '';
        refreshAiBadge();
        setAiTestStatus('');
        setAiStatus('API Key 已清除（baseURL 与模型保留）', 'ok');
      });
    });

    [els.aiBaseUrl, els.aiApiKey, els.aiModel].forEach(function (input) {
      input.addEventListener('blur', saveAiField);
    });

    els.aiFileBtn.addEventListener('click', function () {
      els.aiFile.click();
    });
    els.aiFile.addEventListener('change', function () {
      handleAiFile(els.aiFile.files && els.aiFile.files[0]);
      els.aiFile.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (type) {
      els.aiDrop.addEventListener(type, function (event) {
        event.preventDefault();
        els.aiDrop.classList.add('over');
      });
    });
    ['dragleave', 'drop'].forEach(function (type) {
      els.aiDrop.addEventListener(type, function (event) {
        event.preventDefault();
        els.aiDrop.classList.remove('over');
      });
    });
    els.aiDrop.addEventListener('drop', function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      handleAiFile(files && files[0]);
    });

    els.aiPaste.addEventListener('input', function () {
      aiTextMeta(els.aiPaste.value.trim(), '粘贴文本');
    });
    els.aiParse.addEventListener('click', parseWithAi);
    els.aiReset.addEventListener('click', resetAiInput);
    els.aiApply.addEventListener('click', applyAiPreview);
    els.aiCancel.addEventListener('click', function () {
      els.aiPreview.hidden = true;
      aiState.rows = [];
      setAiStatus('已取消，没有写入任何内容');
    });
  }

  /* ---------------------------------------------------------------- 启动 */

  async function load() {
    try {
      var loaded = await window.JC.getResume();
      var seeded = window.JC.seedTemplateResume(loaded);
      model = seeded.resume;
      if (seeded.changed) {
        // 预置项只在第一次播种；播种后立刻落盘，避免每次刷新都重算
        var saved = await window.JC.saveResume(model);
        if (saved.ok) model = saved.resume;
      }
      renderGroups();
      renderSections();
      applyLoadedStatus();
      showErrors(null);
    } catch (e) {
      setStatus('读取失败：' + ((e && e.message) || e), 'warn');
    }
    await loadAi();
    await loadRules();
    await renderPending();
  }

  function applyLoadedStatus() {
    if (model.updatedAt) {
      var d = new Date(model.updatedAt);
      setStatus('已载入本地简历（更新于 ' + (isNaN(d.getTime()) ? model.updatedAt : d.toLocaleString('zh-CN')) + '）');
    } else {
      setStatus('模板已就绪，开始填写即可（自动保存）');
    }
  }

  els.exportBtn.addEventListener('click', exportJson);
  els.importBtn.addEventListener('click', function () {
    els.importInput.click();
  });
  els.importInput.addEventListener('change', function () {
    importJson(els.importInput.files && els.importInput.files[0]);
    els.importInput.value = '';
  });
  els.clearBtn.addEventListener('click', clearAll);
  els.pendingRefresh.addEventListener('click', renderPending);
  els.addRuleBtn.addEventListener('click', addRule);
  els.reloadRulesBtn.addEventListener('click', loadRules);
  initAiEvents();

  /* ------------------------------------------------------------ 填充偏好 + 统计（迭代 7） */

  async function loadPrefs() {
    if (typeof window.JC.loadSettings !== 'function') return;
    var bag = await window.JC.loadSettings();
    els.previewBeforeFill.checked = bag.settings.previewBeforeFill === true;
  }

  async function savePrefs() {
    var saved = await window.JC.saveSettings({ previewBeforeFill: els.previewBeforeFill.checked });
    els.prefsStatus.textContent = saved.ok ? '已保存 ✓' : '保存失败：' + (saved.error || '');
    setTimeout(function () {
      els.prefsStatus.textContent = '';
    }, 2000);
  }

  function renderStats(vm) {
    els.statsBody.innerHTML = '';
    if (!vm || vm.empty) {
      var empty = document.createElement('p');
      empty.className = 'section-hint';
      empty.textContent = '还没有填充记录。到任意申请页点一次「一键填充」，这里就会出现按站点的成功率。';
      els.statsBody.appendChild(empty);
      return;
    }

    var total = document.createElement('p');
    total.className = 'stats-total';
    total.textContent = '累计填充 ' + vm.total + ' 次';
    els.statsBody.appendChild(total);

    var table = document.createElement('table');
    table.className = 'stats-table';
    table.innerHTML = '<thead><tr><th>站点</th><th>次数</th><th>成功率</th><th>已填</th><th>待填</th><th>未匹配</th></tr></thead>';
    var tbody = document.createElement('tbody');
    vm.hosts.forEach(function (row) {
      var tr = document.createElement('tr');
      var cells = [
        row.host,
        String(row.count),
        row.successRate === null ? '—' : Math.round(row.successRate * 100) + '%',
        String(row.filled),
        String(row.missing),
        String(row.notFound)
      ];
      cells.forEach(function (value, idx) {
        var td = document.createElement('td');
        td.textContent = value;
        if (idx === 2 && row.successRate !== null && row.successRate < 0.5) td.className = 'warn';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    els.statsBody.appendChild(table);

    var recent = vm.bars.slice(-14);
    if (recent.some(function (b) { return b.total > 0; })) {
      var trend = document.createElement('pre');
      trend.className = 'stats-trend';
      trend.textContent =
        '近 14 天（# = 当天填充字段数）\n' +
        recent.map(function (b) { return b.day + ' ' + b.bar + ' ' + b.total; }).join('\n');
      els.statsBody.appendChild(trend);
    }
  }

  async function loadStatsView() {
    if (typeof window.JC.loadStats !== 'function') return;
    var bag = await window.JC.loadStats();
    renderStats(window.JC.statsViewModel(bag.entries));
  }

  async function exportStats() {
    var bag = await window.JC.loadStats();
    var payload = window.JC.exportStats(bag.entries);
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'justclick-stats.json';
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    els.statsStatus.textContent = '已导出（只含计数，不含字段值）';
  }

  async function clearStatsView() {
    if (!window.confirm('确定清空全部填充统计？（不影响简历、规则与 AI 设置）')) return;
    await window.JC.clearStats();
    await loadStatsView();
    els.statsStatus.textContent = '已清空';
  }

  els.previewBeforeFill.addEventListener('change', savePrefs);
  els.statsExport.addEventListener('click', exportStats);
  els.statsClear.addEventListener('click', clearStatsView);
  els.statsRefresh.addEventListener('click', loadStatsView);

  window.addEventListener('beforeunload', function () {
    if (saver.isPending()) saver.flush();
  });

  loadPrefs();
  loadStatsView();
  load();
})();
