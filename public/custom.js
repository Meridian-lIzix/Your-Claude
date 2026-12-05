(function () {
  'use strict';

  var I = function (name, size) {
    return window.ChatsIcons ? window.ChatsIcons.ic(name, size || 16) : '';
  };

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtPrice(n) {
    return Number(n).toFixed(4);
  }

  function unitLabel() {
    return (state.currency || '$') + '/M';
  }

  var DEFAULT_MULTS = { cacheRead: 0.10, write5m: 1.25, write1h: 2.0 };

  var state = {
    builtin: [],
    custom: {},
    inventory: [],
    enabled: false,
    builtinOverrides: {},
    multipliers: { cacheRead: 0.10, write5m: 1.25, write1h: 2.0 },
    updatedAt: null,
    version: 0,
    currency: '$',
    showUsagePanel: true,
    template: null,
    hasTemplate: false
  };

  var work = {
    customRows: []
  };

  var el = null;
  var saveBtn = null;

  function shortModelName(id) {
    if (!id) return '';
    if (id.length <= 32) return id;
    var parts = id.split('/');
    var model = parts[parts.length - 1];
    if (model.length <= 32) return (parts.length > 1 ? '…/' : '') + model;
    return model.slice(0, 18) + '…' + model.slice(-14);
  }

  function applyData(data) {
    state.builtin = data.builtin || [];
    state.custom = data.custom || {};
    state.inventory = data.inventory || [];
    state.enabled = !!data.enabled;
    var m = data.multipliers || {};
    state.multipliers = {
      cacheRead: m.cacheRead != null ? m.cacheRead : (m.read != null ? m.read : DEFAULT_MULTS.cacheRead),
      write5m: m.write5m != null ? m.write5m : DEFAULT_MULTS.write5m,
      write1h: m.write1h != null ? m.write1h : DEFAULT_MULTS.write1h
    };
    state.updatedAt = data.updatedAt || null;
    state.version = data.version || 0;
    state.currency = data.currency || '$';
    state.showUsagePanel = data.showUsagePanel !== false;
    if (window.ChatsCharts && window.ChatsCharts.setCurrency) window.ChatsCharts.setCurrency(state.currency);
    if (window.ChatsApp && window.ChatsApp.setUsagePanelVisible) window.ChatsApp.setUsagePanelVisible(state.showUsagePanel);
    state.template = data.template || null;
    state.hasTemplate = !!data.hasTemplate;

    state.builtinOverrides = {};
    var mults = state.multipliers;
    state.builtin.forEach(function (b) {
      var ov = (state.custom && state.custom[b.model]) || {};
      state.builtinOverrides[b.model] = {
        input: ov.input != null ? ov.input : b.input,
        output: ov.output != null ? ov.output : b.output,
        cacheRead: ov.cacheRead != null ? ov.cacheRead : null,
        cacheWrite: ov.cacheWrite != null ? ov.cacheWrite : null
      };
    });

    work.customRows = [];
    var builtinSet = new Set(state.builtin.map(function (b) { return b.model; }));
    if (state.custom) {
      Object.keys(state.custom).forEach(function (key) {
        if (!builtinSet.has(key)) {
          var v = state.custom[key];
          work.customRows.push({
            id: key,
            label: v.label || '',
            input: v.input != null ? v.input : 0,
            output: v.output != null ? v.output : 0,
            cacheRead: v.cacheRead != null ? v.cacheRead : null,
            cacheWrite: v.cacheWrite != null ? v.cacheWrite : null,
            showCache: (v.cacheRead != null || v.cacheWrite != null)
          });
        }
      });
    }
  }

  function renderPage() {
    if (!el) return;
    var unpricedInv = state.inventory.filter(function (item) { return !item.priced; });
    var pricedInv = state.inventory.filter(function (item) { return item.priced; });

    var headHtml = '<div class="page-head">'
      + '<div class="pt"><h2>设置</h2>'
      + '<span class="sub">配置计费、货币与额度面板</span></div>'
      + '</div>';

    var toggleHtml = '<div class="pp-toggle-panel">'
      + '<div class="pp-toggle-row">'
      + '<div class="pp-toggle-info">'
      + '<div class="pp-toggle-title">启用自定义计费</div>'
      + '<div class="pp-toggle-sub">开启后，下方配置将覆盖内置定价用于费用统计</div>'
      + '</div>'
      + '<label class="pp-switch"><input type="checkbox" id="ppToggle"' + (state.enabled ? ' checked' : '') + '>'
      + '<span class="pp-switch-track"><span class="pp-switch-thumb"></span></span></label>'
      + '</div>'
      + '<div class="pp-toggle-row pp-toggle-divided">'
      + '<div class="pp-toggle-info">'
      + '<div class="pp-toggle-title">显示额度面板</div>'
      + '<div class="pp-toggle-sub">关闭后将隐藏侧栏额度卡片与「额度」页面（接入 API、无订阅额度时建议关闭）</div>'
      + '</div>'
      + '<label class="pp-switch"><input type="checkbox" id="usgPanelToggle"' + (state.showUsagePanel !== false ? ' checked' : '') + '>'
      + '<span class="pp-switch-track"><span class="pp-switch-thumb"></span></span></label>'
      + '</div>'
      + '<div class="pp-toggle-row pp-toggle-divided">'
      + '<div class="pp-toggle-info">'
      + '<div class="pp-toggle-title">货币</div>'
      + '<div class="pp-toggle-sub">用于费用显示的货币符号</div>'
      + '</div>'
      + '<div class="pp-currency-field">'
      + '<input class="pp-text pp-currency-input" type="text" id="ppCurrency" maxlength="8" value="' + esc(state.currency || '$') + '">'
      + '</div>'
      + '</div>'
      + '</div>';

    var footerHtml = '<div class="pp-footer">'
      + '<button class="pp-save-btn solid" id="ppSave">保存设置</button>'
      + (state.updatedAt
        ? '<span class="pp-updated-at muted">' + esc(new Date(state.updatedAt).toLocaleString()) + '</span>'
        : '')
      + '</div>';

    var mainColHtml = '<div class="pp-main-col">'
      + toggleHtml
      + renderBuiltinSection()
      + renderCustomSection()
      + footerHtml
      + '</div>';

    var sidebarColHtml = '<div class="pp-sidebar-col">'
      + renderTemplatePanel()
      + renderInventorySection(unpricedInv, pricedInv)
      + '</div>';

    el.innerHTML = '<div class="pricing-page">'
      + headHtml
      + '<div class="pp-layout">'
      + mainColHtml
      + sidebarColHtml
      + '</div>'
      + '</div>';

    wireEvents();
  }

  function renderBuiltinSection() {
    var rows = state.builtin.map(function (b) {
      var ov = state.builtinOverrides[b.model] || {};
      var inputVal = ov.input != null ? ov.input : b.input;
      var outputVal = ov.output != null ? ov.output : b.output;
      var isOverridden = (
        ov.input != null && ov.input !== b.input ||
        ov.output != null && ov.output !== b.output ||
        ov.cacheRead != null ||
        ov.cacheWrite != null
      );
      var cacheReadVal = ov.cacheRead != null ? ov.cacheRead : '';
      var cacheWriteVal = ov.cacheWrite != null ? ov.cacheWrite : '';
      var defCacheRead = fmtPrice(b.input * state.multipliers.cacheRead);
      var defCacheWrite = fmtPrice(b.input * state.multipliers.write5m);

      return '<div class="pp-model-row" data-model="' + esc(b.model) + '">'
        + '<div class="pp-model-id">'
        + '<span class="pp-model-name pp-mono" data-tip="' + esc(b.model) + '">' + esc(shortModelName(b.model)) + '</span>'
        + (isOverridden ? '<span class="pp-override-badge">已覆盖</span>' : '')
        + '</div>'
        + '<div class="pp-model-fields">'
        + '<div class="pp-field-group">'
        + '<label class="el-label" data-pp-unit="输入" for="pp-bi-in-' + esc(b.model) + '">输入 ' + esc(unitLabel()) + '</label>'
        + '<input class="pp-num" type="number" min="0" step="0.01" id="pp-bi-in-' + esc(b.model) + '"'
        + ' data-model="' + esc(b.model) + '" data-field="input"'
        + ' data-default="' + esc(fmtPrice(b.input)) + '"'
        + ' value="' + esc(fmtPrice(inputVal)) + '">'
        + '</div>'
        + '<div class="pp-field-group">'
        + '<label class="el-label" data-pp-unit="输出" for="pp-bi-out-' + esc(b.model) + '">输出 ' + esc(unitLabel()) + '</label>'
        + '<input class="pp-num" type="number" min="0" step="0.01" id="pp-bi-out-' + esc(b.model) + '"'
        + ' data-model="' + esc(b.model) + '" data-field="output"'
        + ' data-default="' + esc(fmtPrice(b.output)) + '"'
        + ' value="' + esc(fmtPrice(outputVal)) + '">'
        + '</div>'
        + '<div class="pp-field-group">'
        + '<label class="el-label" data-pp-unit="缓存读">缓存读 ' + esc(unitLabel()) + '</label>'
        + '<input class="pp-num" type="number" min="0" step="0.01"'
        + ' data-model="' + esc(b.model) + '" data-field="cacheRead"'
        + ' placeholder="' + esc(defCacheRead) + '"'
        + ' value="' + esc(cacheReadVal) + '">'
        + '</div>'
        + '<div class="pp-field-group">'
        + '<label class="el-label" data-pp-unit="缓存写">缓存写 ' + esc(unitLabel()) + '</label>'
        + '<input class="pp-num" type="number" min="0" step="0.01"'
        + ' data-model="' + esc(b.model) + '" data-field="cacheWrite"'
        + ' placeholder="' + esc(defCacheWrite) + '"'
        + ' value="' + esc(cacheWriteVal) + '">'
        + '</div>'
        + '</div>'
        + '<button class="ghost-btn pp-reset-btn" data-model="' + esc(b.model) + '"'
        + ' data-def-in="' + esc(fmtPrice(b.input)) + '" data-def-out="' + esc(fmtPrice(b.output)) + '"'
        + (isOverridden ? '' : ' disabled') + '>重置</button>'
        + '</div>';
    });

    return '<div class="pp-section">'
      + '<h3 class="section-title">内置模型</h3>'
      + '<p class="pp-section-hint muted">修改内置模型的每百万 Token 价格。留空缓存字段将使用乘数自动推算。</p>'
      + '<div class="pp-builtin-list" id="ppBuiltinList">'
      + rows.join('')
      + '</div>'
      + '</div>';
  }

  function renderCustomSection() {
    var rowsHtml = work.customRows.map(function (row, i) {
      return renderCustomRow(row, i);
    }).join('');

    return '<div class="pp-section">'
      + '<h3 class="section-title">自定义模型</h3>'
      + '<p class="pp-section-hint muted">为第三方或代理模型添加自定义计费条目，模型 ID 需与对话记录中一致。</p>'
      + '<div class="pp-custom-list" id="ppCustomList">'
      + rowsHtml
      + (work.customRows.length === 0 ? '<p class="pp-empty muted">暂无自定义模型</p>' : '')
      + '</div>'
      + '<button class="ghost-btn pp-add-btn" id="ppAddCustom">' + I('plus', 16) + '添加模型</button>'
      + '</div>';
  }

  function renderCustomRow(row, i) {
    return '<div class="pp-custom-row" data-row="' + i + '">'
      + '<div class="pp-custom-main">'
      + '<div class="pp-field-group pp-field-id">'
      + '<label class="el-label">模型 ID</label>'
      + '<input class="pp-text pp-mono" type="text" placeholder="deepseek-chat"'
      + ' data-row="' + i + '" data-field="id"'
      + ' value="' + esc(row.id) + '">'
      + '</div>'
      + '<div class="pp-field-group">'
      + '<label class="el-label">显示名</label>'
      + '<input class="pp-text" type="text" data-row="' + i + '" data-field="label"'
      + ' placeholder="DeepSeek"'
      + ' value="' + esc(row.label) + '">'
      + '</div>'
      + '<div class="pp-field-group">'
      + '<label class="el-label" data-pp-unit="输入">输入 ' + esc(unitLabel()) + '</label>'
      + '<input class="pp-num" type="number" min="0" step="0.01"'
      + ' data-row="' + i + '" data-field="input"'
      + ' value="' + esc(fmtPrice(row.input)) + '">'
      + '</div>'
      + '<div class="pp-field-group">'
      + '<label class="el-label" data-pp-unit="输出">输出 ' + esc(unitLabel()) + '</label>'
      + '<input class="pp-num" type="number" min="0" step="0.01"'
      + ' data-row="' + i + '" data-field="output"'
      + ' value="' + esc(fmtPrice(row.output)) + '">'
      + '</div>'
      + '<div class="pp-custom-actions">'
      + '<button class="ghost-btn pp-cache-toggle-btn" data-row="' + i + '">'
      + (row.showCache ? '收起缓存' : '高级/缓存')
      + '</button>'
      + '<button class="ghost-btn pp-remove-btn" data-row="' + i + '">' + I('trash', 16) + '删除</button>'
      + '</div>'
      + '</div>'
      + (row.showCache
        ? '<div class="pp-cache-fields">'
          + '<div class="pp-field-group">'
          + '<label class="el-label" data-pp-unit="缓存读">缓存读 ' + esc(unitLabel()) + '</label>'
          + '<input class="pp-num" type="number" min="0" step="0.01"'
          + ' data-row="' + i + '" data-field="cacheRead"'
          + ' placeholder="自动推算"'
          + ' value="' + (row.cacheRead != null ? esc(fmtPrice(row.cacheRead)) : '') + '">'
          + '</div>'
          + '<div class="pp-field-group">'
          + '<label class="el-label" data-pp-unit="缓存写">缓存写 ' + esc(unitLabel()) + '</label>'
          + '<input class="pp-num" type="number" min="0" step="0.01"'
          + ' data-row="' + i + '" data-field="cacheWrite"'
          + ' placeholder="自动推算"'
          + ' value="' + (row.cacheWrite != null ? esc(fmtPrice(row.cacheWrite)) : '') + '">'
          + '</div>'
          + '</div>'
        : '')
      + '</div>';
  }

  function renderTemplatePanel() {
    var factoryName = window.ChatsApp && window.ChatsApp.provider ? window.ChatsApp.provider.factory : 'Claude';
    var statusText = state.hasTemplate ? '默认模板：自定义' : '默认模板：' + factoryName + ' 出厂值';
    return '<div class="pp-section pp-template-panel">'
      + '<h3 class="section-title">默认模板</h3>'
      + '<p class="pp-template-status muted">' + esc(statusText) + '</p>'
      + '<div class="pp-template-actions">'
      + '<button class="ghost-btn pp-tpl-restore-btn" id="ppTplRestore">恢复默认</button>'
      + '<button class="ghost-btn pp-tpl-save-btn" id="ppTplSave">存为默认模板</button>'
      + '<button class="ghost-btn pp-tpl-factory-btn" id="ppTplFactory">恢复出厂 (' + esc(factoryName) + ')</button>'
      + '</div>'
      + '</div>';
  }

  function renderInventorySection(unpricedInv, pricedInv) {
    var items = (unpricedInv || []).concat(pricedInv || []);
    var builtinSet = new Set(state.builtin.map(function (b) { return b.model; }));

    var rowsHtml = items.map(function (item) {
      var isUnpriced = !item.priced;
      var alreadyCustom = work.customRows.some(function (r) { return r.id === item.model; });
      var canAdd = !builtinSet.has(item.model) && !alreadyCustom;

      return '<div class="pp-inv-row">'
        + '<div class="pp-inv-head">'
        + '<span class="pp-inv-name pp-mono" data-tip="' + esc(item.model) + '">' + esc(item.model) + '</span>'
        + (isUnpriced ? '<span class="pp-badge pp-warn">未计价</span>' : '<span class="pp-badge pp-ok">已计价</span>')
        + '</div>'
        + '<div class="pp-inv-foot">'
        + (item.tokens != null ? '<span class="pp-inv-tok"><span class="num">' + esc(Number(item.tokens).toLocaleString()) + '</span> tok</span>' : '<span class="pp-inv-tok muted"><span class="num">—</span> tok</span>')
        + (canAdd
          ? '<button class="ghost-btn pp-inv-add-btn" data-model="' + esc(item.model) + '">添加</button>'
          : '')
        + '</div>'
        + '</div>';
    }).join('');

    return '<div class="pp-section">'
      + '<h3 class="section-title">检测到的模型</h3>'
      + (items.length === 0
        ? '<p class="pp-empty muted">暂无模型记录</p>'
        : '<div class="pp-inv-list">' + rowsHtml + '</div>')
      + '</div>';
  }

  function collectBody() {
    var toggleEl = document.getElementById('ppToggle');
    var enabled = toggleEl ? toggleEl.checked : state.enabled;
    var currencyEl = document.getElementById('ppCurrency');
    var currency = currencyEl && currencyEl.value.trim() ? currencyEl.value.trim() : '$';

    var models = {};

    var builtinList = document.getElementById('ppBuiltinList');
    if (builtinList) {
      state.builtin.forEach(function (b) {
        var row = builtinList.querySelector('.pp-model-row[data-model="' + b.model + '"]');
        if (!row) return;
        var inpIn = row.querySelector('[data-field="input"]');
        var inpOut = row.querySelector('[data-field="output"]');
        var inpCR = row.querySelector('[data-field="cacheRead"]');
        var inpCW = row.querySelector('[data-field="cacheWrite"]');
        var inputVal = inpIn ? parseFloat(inpIn.value) : b.input;
        var outputVal = inpOut ? parseFloat(inpOut.value) : b.output;
        var crVal = inpCR && inpCR.value !== '' ? parseFloat(inpCR.value) : null;
        var cwVal = inpCW && inpCW.value !== '' ? parseFloat(inpCW.value) : null;

        var isOverride = (
          Math.abs(inputVal - b.input) > 1e-9 ||
          Math.abs(outputVal - b.output) > 1e-9 ||
          crVal != null ||
          cwVal != null
        );

        if (isOverride) {
          var entry = { input: inputVal, output: outputVal };
          if (crVal != null) entry.cacheRead = crVal;
          if (cwVal != null) entry.cacheWrite = cwVal;
          models[b.model] = entry;
        }
      });
    }

    work.customRows.forEach(function (row) {
      if (!row.id) return;
      var entry = { input: row.input || 0, output: row.output || 0 };
      if (row.label) entry.label = row.label;
      if (row.cacheRead != null) entry.cacheRead = row.cacheRead;
      if (row.cacheWrite != null) entry.cacheWrite = row.cacheWrite;
      models[row.id] = entry;
    });

    return { enabled: enabled, models: models, currency: currency, showUsagePanel: state.showUsagePanel !== false };
  }

  function wireEvents() {
    var toggle = document.getElementById('ppToggle');
    if (toggle) {
      toggle.addEventListener('change', function () {
        state.enabled = toggle.checked;
      });
    }

    var currencyInput = document.getElementById('ppCurrency');
    if (currencyInput) {
      currencyInput.addEventListener('input', function () {
        state.currency = currencyInput.value.trim() || '$';
        document.querySelectorAll('[data-pp-unit]').forEach(function (node) {
          node.textContent = node.getAttribute('data-pp-unit') + ' ' + unitLabel();
        });
      });
    }

    var usageToggle = document.getElementById('usgPanelToggle');
    if (usageToggle) {
      usageToggle.addEventListener('change', function () {
        state.showUsagePanel = usageToggle.checked;
        if (window.ChatsApp && window.ChatsApp.setUsagePanelVisible) window.ChatsApp.setUsagePanelVisible(usageToggle.checked);
      });
    }

    var builtinList = document.getElementById('ppBuiltinList');
    if (builtinList) {
      builtinList.addEventListener('input', function (e) {
        var inp = e.target;
        if (!inp.dataset.model) return;
        var modelId = inp.dataset.model;
        var field = inp.dataset.field;
        var builtin = state.builtin.find(function (b) { return b.model === modelId; });
        if (!builtin) return;
        if (!state.builtinOverrides[modelId]) {
          state.builtinOverrides[modelId] = { input: builtin.input, output: builtin.output, cacheRead: null, cacheWrite: null };
        }
        var val = inp.value === '' ? null : parseFloat(inp.value);
        state.builtinOverrides[modelId][field] = val;

        var ov = state.builtinOverrides[modelId];
        var isOverridden = (
          ov.input != null && Math.abs(ov.input - builtin.input) > 1e-9 ||
          ov.output != null && Math.abs(ov.output - builtin.output) > 1e-9 ||
          ov.cacheRead != null ||
          ov.cacheWrite != null
        );
        var resetBtn = builtinList.querySelector('.pp-reset-btn[data-model="' + modelId + '"]');
        if (resetBtn) resetBtn.disabled = !isOverridden;
        var badge = builtinList.querySelector('.pp-model-row[data-model="' + modelId + '"] .pp-override-badge');
        if (badge) badge.style.display = isOverridden ? '' : 'none';
      });

      builtinList.addEventListener('click', function (e) {
        var btn = e.target.closest('.pp-reset-btn');
        if (!btn) return;
        var modelId = btn.dataset.model;
        var defIn = parseFloat(btn.dataset.defIn);
        var defOut = parseFloat(btn.dataset.defOut);
        state.builtinOverrides[modelId] = { input: defIn, output: defOut, cacheRead: null, cacheWrite: null };
        var row = builtinList.querySelector('.pp-model-row[data-model="' + modelId + '"]');
        if (row) {
          var inpIn = row.querySelector('[data-field="input"]');
          var inpOut = row.querySelector('[data-field="output"]');
          var inpCR = row.querySelector('[data-field="cacheRead"]');
          var inpCW = row.querySelector('[data-field="cacheWrite"]');
          if (inpIn) inpIn.value = defIn;
          if (inpOut) inpOut.value = defOut;
          if (inpCR) inpCR.value = '';
          if (inpCW) inpCW.value = '';
          var badge = row.querySelector('.pp-override-badge');
          if (badge) badge.style.display = 'none';
        }
        btn.disabled = true;
      });
    }

    var customList = document.getElementById('ppCustomList');
    if (customList) {
      customList.addEventListener('input', function (e) {
        var inp = e.target;
        var idx = parseInt(inp.dataset.row, 10);
        var field = inp.dataset.field;
        if (isNaN(idx) || !field) return;
        var val = inp.value;
        if (field === 'id' || field === 'label') {
          work.customRows[idx][field] = val;
        } else {
          work.customRows[idx][field] = val === '' ? null : parseFloat(val);
        }
      });

      customList.addEventListener('click', function (e) {
        var cacheBtn = e.target.closest('.pp-cache-toggle-btn');
        if (cacheBtn) {
          var idx = parseInt(cacheBtn.dataset.row, 10);
          if (!isNaN(idx)) {
            work.customRows[idx].showCache = !work.customRows[idx].showCache;
            reRenderCustomList();
          }
          return;
        }
        var removeBtn = e.target.closest('.pp-remove-btn');
        if (removeBtn) {
          var ridx = parseInt(removeBtn.dataset.row, 10);
          if (!isNaN(ridx)) {
            work.customRows.splice(ridx, 1);
            reRenderCustomList();
          }
          return;
        }
      });
    }

    var addBtn = document.getElementById('ppAddCustom');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        work.customRows.push({ id: '', label: '', input: 0, output: 0, cacheRead: null, cacheWrite: null, showCache: false });
        reRenderCustomList();
        var list = document.getElementById('ppCustomList');
        if (list) {
          var newRow = list.lastElementChild;
          if (newRow) {
            var inp = newRow.querySelector('.pp-text');
            if (inp) inp.focus();
          }
        }
      });
    }

    var invList = document.querySelector('.pp-inv-list');
    if (invList) {
      invList.addEventListener('click', function (e) {
        var btn = e.target.closest('.pp-inv-add-btn');
        if (!btn) return;
        var modelId = btn.dataset.model;
        work.customRows.push({ id: modelId, label: '', input: 0, output: 0, cacheRead: null, cacheWrite: null, showCache: false });
        reRenderCustomList();
        var list = document.getElementById('ppCustomList');
        if (list) {
          var newRow = list.querySelector('[data-row="' + (work.customRows.length - 1) + '"]');
          if (newRow) {
            var inp = newRow.querySelector('[data-field="input"]');
            if (inp) inp.focus();
          }
        }
      });
    }

    saveBtn = document.getElementById('ppSave');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        doSave(collectBody(), null, function () {
          window.ChatsApp && window.ChatsApp.toast && window.ChatsApp.toast('设置已保存');
        }).finally(function () {
          window.location.reload();
        });
      });
    }

    var tplRestoreBtn = document.getElementById('ppTplRestore');
    if (tplRestoreBtn) {
      tplRestoreBtn.addEventListener('click', function () {
        if (!confirm('恢复到默认模板？当前编辑将被覆盖。')) return;
        var tplEnabled, tplModels;
        if (state.hasTemplate && state.template) {
          tplEnabled = !!state.template.enabled;
          tplModels = state.template.models || {};
        } else {
          tplEnabled = false;
          tplModels = {};
        }
        var body = { enabled: tplEnabled, models: tplModels };
        doSave(body, null, function () {
          window.ChatsApp && window.ChatsApp.toast && window.ChatsApp.toast('已恢复默认模板');
        });
      });
    }

    var tplSaveBtn = document.getElementById('ppTplSave');
    if (tplSaveBtn) {
      tplSaveBtn.addEventListener('click', function () {
        var body = collectBody();
        body.saveAsTemplate = true;
        doSave(body, null, function () {
          window.ChatsApp && window.ChatsApp.toast && window.ChatsApp.toast('已存为默认模板');
        });
      });
    }

    var tplFactoryBtn = document.getElementById('ppTplFactory');
    if (tplFactoryBtn) {
      tplFactoryBtn.addEventListener('click', function () {
        if (!confirm('恢复出厂设置？将清除所有自定义计费并重置模板。')) return;
        var body = { enabled: false, models: {}, template: null };
        doSave(body, null, function () {
          var factoryName = window.ChatsApp && window.ChatsApp.provider ? window.ChatsApp.provider.factory : 'Claude';
          window.ChatsApp && window.ChatsApp.toast && window.ChatsApp.toast('已恢复 ' + factoryName + ' 出厂设置');
        });
      });
    }
  }

  function reRenderCustomList() {
    var list = document.getElementById('ppCustomList');
    if (!list) return;
    list.innerHTML = work.customRows.map(function (row, i) {
      return renderCustomRow(row, i);
    }).join('') + (work.customRows.length === 0 ? '<p class="pp-empty muted">暂无自定义模型</p>' : '');
  }

  function doSave(body, extraFields, onDone) {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
    }
    return fetch('/api/pricing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.error) throw new Error(j.error);
        applyData(j);
        renderPage();
        if (window.ChatsApp && window.ChatsApp.applyUsagePanelPref) window.ChatsApp.applyUsagePanelPref();
        if (onDone) onDone();
      })
      .catch(function (e) {
        window.ChatsApp && window.ChatsApp.toast && window.ChatsApp.toast('保存失败：' + String(e && e.message || e));
      })
      .finally(function () {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.innerHTML = '保存设置';
        }
      });
  }

  function renderError(msg) {
    if (!el) return;
    el.innerHTML = '<div class="pp-loading"><p class="muted">' + esc(msg) + '</p>'
      + '<button class="ghost-btn" id="ppRetry">重试</button></div>';
    var retryBtn = document.getElementById('ppRetry');
    if (retryBtn) {
      retryBtn.addEventListener('click', function () { loadData(); });
    }
  }

  function renderSkeleton() {
    if (!el) return;
    el.innerHTML = '<div class="pp-loading"><div class="spinner"></div><span class="muted">加载计费配置…</span></div>';
  }

  function loadData() {
    renderSkeleton();
    fetch('/api/pricing')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        applyData(data);
        renderPage();
      })
      .catch(function (e) {
        renderError(String(e && e.message || e));
      });
  }

  function mount(container) {
    el = container;
    loadData();
  }

  window.addEventListener('chats-provider-change', function () {
    if (el) loadData();
  });

  window.ChatsCustom = { mount: mount };
})();
