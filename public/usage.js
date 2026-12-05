'use strict';

(function () {
  const C = window.ChatsCharts;
  const A = window.ChatsApp;
  const I = (n, s) => (window.ChatsIcons ? window.ChatsIcons.ic(n, s || 16) : '');
  const esc = (s) => (A && A.esc ? A.esc(s) : String(s == null ? '' : s));

  const INSIGHT_RANGES = [
    { key: 'all', label: 'All' },
    { key: '30d', label: '30d' },
    { key: '7d', label: '7d' },
  ];

  function progressColor(pct, severity) {
    const p = +pct || 0;
    if (document.documentElement.dataset.provider === 'agy') {
      if (severity === 'critical' || severity === 'exceeded' || p >= 90) return '#EA4335';
      if (severity === 'warning' || severity === 'allowed_warning' || p >= 70) return '#F9AB00';
      if (p >= 35) return '#1A73E8';
      return '#34A853';
    }
    const grok = document.documentElement.dataset.provider === 'grok';
    if (grok) {
      if (severity === 'critical' || severity === 'exceeded' || p >= 90) return '#171717';
      if (severity === 'warning' || severity === 'allowed_warning' || p >= 70) return '#525252';
      if (p >= 35) return '#737373';
      return '#d4d4d4';
    }
    if (severity === 'critical' || severity === 'exceeded' || p >= 90) return 'oklch(0.47 0.095 40)';
    if (severity === 'warning' || severity === 'allowed_warning' || p >= 70) return 'oklch(0.56 0.105 42)';
    if (p >= 35) return 'oklch(0.66 0.105 45)';
    return 'oklch(0.72 0.006 60)';
  }
  function sevLabel(s) {
    return { normal: '正常', warning: '偏高', critical: '紧张', exceeded: '已超限' }[s] || '正常';
  }

  function pct1(p) { p = +p || 0; return (Math.round(p * 10) / 10) + '%'; }
  function valueClass(s) {
    return /^[\s$¥€£₹₩₽0-9.,%+\-KMBTs]+$/i.test(String(s || '')) ? ' is-num' : '';
  }

  function fmtInt(n) {
    return Math.max(0, Math.round(+n || 0)).toLocaleString('en-US');
  }

  function fmtModelTokens(n) {
    const value = +n || 0;
    if (Math.abs(value) >= 1e6) return (value / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (Math.abs(value) >= 1e3) return (value / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return fmtInt(value);
  }

  function directTokens(m) {
    return (+((m && m.input) || 0)) + (+((m && m.output) || 0));
  }

  function friendlyModel(model, label) {
    if (label) return label;
    const raw = String(model || 'unknown').replace(/^claude-/, '');
    const hit = raw.match(/^([a-z]+)-(\d+)(?:-(\d+))?$/i);
    if (hit) {
      return hit[1].charAt(0).toUpperCase() + hit[1].slice(1) + ' ' + hit[2] + (hit[3] ? '.' + hit[3] : '');
    }
    return raw.split('-').filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') || 'Unknown';
  }

  function dateKey(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d)) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function shortDate(key) {
    const d = new Date(String(key || '') + 'T00:00:00');
    if (isNaN(d)) return String(key || '');
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function hourLabel(hour) {
    if (hour == null || hour < 0) return '—';
    const h = hour % 12 || 12;
    return h + ' ' + (hour < 12 ? 'AM' : 'PM');
  }

  function resetText(iso) {
    if (!iso) return '';
    const t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    let diff = Math.floor((t - Date.now()) / 1000);
    if (diff <= 0) return '即将重置';
    const d = Math.floor(diff / 86400); diff -= d * 86400;
    const h = Math.floor(diff / 3600); diff -= h * 3600;
    const m = Math.floor(diff / 60);
    const parts = [];
    if (d) parts.push(d + ' 天');
    if (h) parts.push(h + ' 小时');
    if (!d && m) parts.push(m + ' 分');
    const rt = new Date(t);
    if (rt.getSeconds() > 0 || rt.getMilliseconds() > 0) {
      rt.setSeconds(0, 0);
      rt.setMinutes(rt.getMinutes() + 1);
    }
    const clock = ('0' + rt.getHours()).slice(-2) + ':' + ('0' + rt.getMinutes()).slice(-2);
    return (parts.join(' ') || '不到 1 分') + '后重置 · ' + clock;
  }

  let state = {
    usage: null,
    usageError: null,
    usageLoading: false,
    local: null,
    localError: null,
    localLoading: false,
    localRequest: 0,
    profile: null,
    profileRequest: 0,
    loading: false,
    miniEl: null,
    insightView: 'overview',
    insightRange: 'all',
  };
  let mountedEl = null;

  async function fetchJson(url, label) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(label + ' ' + r.status);
    return r.json();
  }

  function fetchUsage() {
    return fetchJson('/api/usage', 'usage');
  }

  async function fetchLocal(range) {
    const params = new URLSearchParams({ range });
    const data = await fetchJson('/api/usage-local?' + params.toString(), 'local usage');
    const overview = data.overview || {};
    overview.favoriteModel = friendlyModel(overview.favoriteModel, overview.favoriteModelLabel);
    return {
      stats: { byModel: data.byModel || [], series: data.series || [] },
      overview,
      startKey: (data.range && data.range.from) || '',
      todayKey: (data.range && data.range.to) || dateKey(new Date()),
    };
  }

  function settled(promise) {
    return promise.then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
  }

  function mount(container) {
    mountedEl = container;
    loadProfile(false);
    if (state.usage || state.local) {
      render();
      reloadAll(false);
    } else {
      renderSkeleton();
      reloadAll(true);
    }
  }

  async function reloadAll(skel) {
    if (state.loading) return;
    loadProfile(!!skel);
    const request = ++state.localRequest;
    state.loading = true;
    state.localLoading = true;
    state.usageError = null;
    state.localError = null;
    if (skel && mountedEl) renderSkeleton();
    else if (mountedEl) render();

    const results = await Promise.all([settled(fetchUsage()), settled(fetchLocal(state.insightRange))]);
    const usageResult = results[0];
    const localResult = results[1];
    state.usage = usageResult.ok ? usageResult.value : null;
    state.usageError = usageResult.ok ? null : usageResult.error;
    state.local = localResult.ok ? localResult.value : null;
    state.localError = localResult.ok ? null : localResult.error;

    if (request === state.localRequest) {
      state.loading = false;
      state.localLoading = false;
      if (mountedEl) render();
      renderMiniFromData(state.miniEl, state.usage);
    }
  }

  async function loadProfile(force) {
    if (!A || !A.getProfile) return;
    const request = ++state.profileRequest;
    try {
      const data = await A.getProfile(force);
      if (request !== state.profileRequest) return;
      state.profile = data;
      if (mountedEl && !state.loading) render();
    } catch (_) {
      if (request !== state.profileRequest) return;
      state.profile = null;
    }
  }

  async function reloadLocal() {
    const request = ++state.localRequest;
    state.localLoading = true;
    state.localError = null;
    markInsightRangeActive();
    try {
      const local = await fetchLocal(state.insightRange);
      if (request !== state.localRequest) return;
      state.local = local;
    } catch (error) {
      if (request !== state.localRequest) return;
      state.local = null;
      state.localError = error;
    }
    state.localLoading = false;
    if (request === state.localRequest) refreshInsights();
  }

  function markInsightRangeActive() {
    if (!mountedEl) return;
    mountedEl.querySelectorAll('[data-insight-range]').forEach((b) => {
      const on = b.dataset.insightRange === state.insightRange;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function refreshInsights() {
    if (!mountedEl) return;
    const host = mountedEl.querySelector('.usg-insights');
    if (!host) { render(); return; }
    host.outerHTML = insightsCard();
    bindInsights();
    paintInsights();
  }

  async function reloadUsage() {
    if (state.usageLoading || state.loading) return;
    state.usageLoading = true;
    try {
      state.usage = await fetchUsage();
      state.usageError = null;
    } catch (error) {
      state.usage = null;
      state.usageError = error;
    }
    state.usageLoading = false;
    renderMiniFromData(state.miniEl, state.usage);
    if (mountedEl) render();
  }

  function head() {
    return '' +
      '<div class="page-head">' +
        '<div class="pt"><h2>额度用量</h2>' +
        '<span class="sub">' + esc(A.provider && A.provider.usageSub ? A.provider.usageSub : 'Anthropic 官方额度与本地对话统计') + '</span></div>' +
        '<button class="dash-refresh' + (state.loading ? ' spinning' : '') + '" id="usgRefresh" type="button"' + (state.loading ? ' disabled' : '') + '>刷新</button>' +
      '</div>';
  }

  function bindHead() {
    const b = document.getElementById('usgRefresh');
    if (b) b.addEventListener('click', () => reloadAll(true));
  }

  function renderSkeleton() {
    if (!mountedEl) return;
    mountedEl.innerHTML = head() + '<div class="dash-loading"><div class="spinner"></div><p class="muted">正在读取额度与本地统计…</p></div>';
    bindHead();
  }

  function quotaErrorCard(d) {
    const reason = d && d.reason ? d.reason : (state.usageError && state.usageError.message) || (A.provider && A.provider.quotaHint) || '请检查 Claude OAuth 凭证或网络连接';
    return '<section class="panel usg-source-error"><div class="dash-empty-mark">' + I('inbox', 36) + '</div><b>官方额度暂不可用</b><span>' + esc(reason) + '</span><button class="ghost-btn" id="usgRetry" type="button">重试</button></section>';
  }

  function gaugeCard(title, win, q) {
    const pct = Math.max(0, Math.min(100, +q.percent || 0));
    const col = progressColor(pct, q.severity);
    const reset = q.resetsAt ? resetText(q.resetsAt) : '';
    return '' +
      '<section class="panel usg-gcard sev-' + esc(q.severity || 'normal') + '" style="--accent:' + col + ';--pct:' + pct + '%">' +
        '<div class="usg-qmeta">' +
          '<div class="usg-qtitle">' + esc(title) + '</div>' +
          '<div class="usg-qwin">' + esc(win) + '</div>' +
          '<div class="usg-qreset"><span class="usg-rico">' + I('clock', 14) + '</span>' + esc(reset) + '</div>' +
        '</div>' +
        '<div class="usg-bar-wrap" role="progressbar" aria-label="' + esc(title) + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '">' +
          '<div class="usg-bar"><span></span></div>' +
        '</div>' +
        '<div class="usg-qreadout">' +
          '<b>' + pct1(pct) + '</b>' +
          '<span>' + esc(sevLabel(q.severity)) + (q.isActive ? ' · 生效中' : '') + '</span>' +
        '</div>' +
      '</section>';
  }

  function heatmapHtml(local) {
    const counts = (local.overview && local.overview.dayCounts) || {};
    const tokens = (local.overview && local.overview.dayTokens) || {};
    const maxCount = Math.max(1, ...Object.values(counts));
    const maxTokens = Math.max(1, ...Object.values(tokens));
    const levelOf = (value, max) => (value > 0 ? Math.max(1, Math.min(4, Math.ceil((value / max) * 4))) : 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const currentWeek = new Date(today);
    currentWeek.setDate(currentWeek.getDate() - currentWeek.getDay());
    const historyStart = local.startKey ? new Date(local.startKey + 'T00:00:00') : new Date(currentWeek);
    historyStart.setDate(historyStart.getDate() - historyStart.getDay());
    const historyWeeks = isNaN(historyStart) ? 1 : Math.round((currentWeek - historyStart) / 604800000) + 1;
    const weekCount = Math.max(80, historyWeeks);
    const start = new Date(currentWeek);
    start.setDate(start.getDate() - (weekCount - 1) * 7);
    const weeks = [];
    for (let week = 0; week < weekCount; week++) {
      const days = [];
      for (let day = 0; day < 7; day++) {
        const current = new Date(start);
        current.setDate(start.getDate() + week * 7 + day);
        const key = dateKey(current);
        const count = counts[key] || 0;
        const tok = tokens[key] || 0;
        const future = key > local.todayKey;
        const out = future || (local.startKey && key < local.startKey);
        const level = Math.max(levelOf(count, maxCount), levelOf(tok, maxTokens));
        const tip = future ? '' : ' data-tip="' + esc(shortDate(key) + ' · ' + count + ' sessions · ' + C.fmtNum(tok) + ' tokens') + '"';
        days.push('<span class="usg-heat-cell level-' + level + (out ? ' out' : '') + '"' + tip + '></span>');
      }
      weeks.push('<span class="usg-heat-week">' + days.join('') + '</span>');
    }
    return '<div class="usg-heat-scroll"><div class="usg-heatmap" role="img" aria-label="本地会话活跃热力图">' + weeks.join('') + '</div></div>';
  }

  function overviewView(local) {
    const o = local.overview || {};
    const metrics = [
      ['Sessions', fmtInt(o.sessions)],
      ['Messages', fmtInt(o.messages)],
      ['Total tokens', C.fmtNum(o.tokens)],
      ['Active days', fmtInt(o.activeDays)],
      ['Current streak', fmtInt(o.currentStreak) + 'd'],
      ['Longest streak', fmtInt(o.longestStreak) + 'd'],
      ['Peak hour', hourLabel(o.peakHour)],
      ['Favorite model', o.favoriteModel || '—'],
    ];
    return '<div class="usg-overview" id="usgOverviewPanel" role="tabpanel" aria-labelledby="usgTabOverview">' +
      '<div class="usg-overview-grid">' + metrics.map((m) => '<div class="usg-overview-stat"><span>' + esc(m[0]) + '</span><b>' + esc(m[1]) + '</b></div>').join('') + '</div>' +
      heatmapHtml(local) +
    '</div>';
  }

  function modelStats(local) {
    const all = (((local || {}).stats || {}).byModel || [])
      .filter((model) => directTokens(model) > 0)
      .slice()
      .sort((a, b) => directTokens(b) - directTokens(a));
    return { models: all.slice(0, 4), total: all.reduce((sum, model) => sum + directTokens(model), 0) };
  }

  function modelsView(local) {
    const info = modelStats(local);
    if (!info.models.length) {
      return '<div class="usg-insight-empty muted" id="usgModelsPanel" role="tabpanel" aria-labelledby="usgTabModels">暂无本地模型数据</div>';
    }
    const rows = info.models.map((model, index) => {
      const total = directTokens(model);
      const pct = info.total ? (total / info.total * 100).toFixed(1) + '%' : '0.0%';
      const palette = C.themePalette ? C.themePalette() : C.PALETTE;
      const color = palette[index % palette.length];
      return '<div class="usg-model-summary">' +
        '<span class="usg-model-name"><i style="background:' + color + '"></i>' + esc(friendlyModel(model.model, model.label)) + '</span>' +
        '<span class="usg-model-io">' + esc(fmtModelTokens(model.input) + ' in · ' + fmtModelTokens(model.output) + ' out') + '</span>' +
        '<b>' + pct + '</b>' +
      '</div>';
    }).join('');
    return '<div class="usg-model-view" id="usgModelsPanel" role="tabpanel" aria-labelledby="usgTabModels">' +
      '<div class="usg-model-chart" id="usgModelChart" role="img" aria-label="每日按模型 Token 用量"></div>' +
      '<div class="usg-model-list">' + rows + '</div>' +
    '</div>';
  }

  function insightsCard() {
    const tabs = [
      { key: 'overview', label: 'Overview', id: 'usgTabOverview', panel: 'usgOverviewPanel' },
      { key: 'models', label: 'Models', id: 'usgTabModels', panel: 'usgModelsPanel' },
    ].map((tab) => '<button class="usg-insight-tab' + (state.insightView === tab.key ? ' active' : '') + '" id="' + tab.id + '" type="button" role="tab" aria-selected="' + (state.insightView === tab.key ? 'true' : 'false') + '" aria-controls="' + tab.panel + '" tabindex="' + (state.insightView === tab.key ? '0' : '-1') + '" data-insight-view="' + tab.key + '">' + tab.label + '</button>').join('');
    const ranges = INSIGHT_RANGES.map((range) => '<button class="usg-insight-range' + (state.insightRange === range.key ? ' active' : '') + '" type="button" aria-pressed="' + (state.insightRange === range.key ? 'true' : 'false') + '" data-insight-range="' + range.key + '"' + (state.localLoading ? ' disabled' : '') + '>' + range.label + '</button>').join('');
    let body;
    if (state.localLoading) {
      body = '<div class="usg-insight-loading"><div class="spinner"></div><span class="muted">正在汇总本地数据…</span></div>';
    } else if (state.localError || !state.local) {
      body = '<div class="usg-insight-empty"><span class="muted">本地统计暂不可用</span><button class="ghost-btn" id="usgLocalRetry" type="button">重试</button></div>';
    } else {
      body = state.insightView === 'models' ? modelsView(state.local) : overviewView(state.local);
    }
    return '<section class="panel usg-insights">' +
      '<div class="usg-insight-head">' +
        '<div class="usg-insight-tabs" role="tablist" aria-label="本地统计视图">' + tabs + '</div>' +
        '<div class="usg-insight-ranges" role="group" aria-label="统计范围">' + ranges + '</div>' +
      '</div>' +
      body +
    '</section>';
  }

  function paintInsights() {
    if (!mountedEl || state.insightView !== 'models' || !state.local || state.localLoading) return;
    const chartEl = mountedEl.querySelector('#usgModelChart');
    if (!chartEl) return;
    const info = modelStats(state.local);
    const series = ((state.local.stats || {}).series || []);
    if (!info.models.length || !series.length) return;
    const labels = series.map((day) => shortDate(day.date));
    const groups = info.models.map((model, index) => ({
      name: friendlyModel(model.model, model.label),
      color: (C.themePalette ? C.themePalette() : C.PALETTE)[index % (C.themePalette ? C.themePalette() : C.PALETTE).length],
      values: series.map((day) => {
        const row = (day.models || []).find((item) => item.model === model.model);
        return directTokens(row);
      }),
    }));
    const canvas = document.createElement('div');
    canvas.className = 'usg-model-chart-canvas';
    canvas.style.width = '100%';
    const chart = C.bars({
      labels,
      groups,
      stacked: true,
      height: 220,
      yFormat: C.fmtNum,
      labelStep: Math.max(1, Math.ceil(series.length / 8)),
    });
    chart.setAttribute('aria-hidden', 'true');
    canvas.appendChild(chart);
    chartEl.innerHTML = '';
    chartEl.appendChild(canvas);
  }

  function setInsightView(view, focus) {
    if (view !== 'overview' && view !== 'models') return;
    state.insightView = view;
    render();
    if (focus) setTimeout(() => {
      const tab = mountedEl && mountedEl.querySelector('[data-insight-view="' + view + '"]');
      if (tab) tab.focus();
    }, 0);
  }

  function bindInsights() {
    if (!mountedEl) return;
    const views = ['overview', 'models'];
    mountedEl.querySelectorAll('[data-insight-view]').forEach((button) => {
      button.addEventListener('click', () => setInsightView(button.dataset.insightView, false));
      button.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const current = views.indexOf(button.dataset.insightView);
        if (event.key === 'Home') setInsightView(views[0], true);
        else if (event.key === 'End') setInsightView(views[views.length - 1], true);
        else {
          const offset = event.key === 'ArrowRight' ? 1 : -1;
          setInsightView(views[(current + offset + views.length) % views.length], true);
        }
      });
    });
    mountedEl.querySelectorAll('[data-insight-range]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.insightRange === state.insightRange) return;
        state.insightRange = button.dataset.insightRange;
        reloadLocal();
      });
    });
    const localRetry = document.getElementById('usgLocalRetry');
    if (localRetry) localRetry.addEventListener('click', reloadLocal);
    const usageRetry = document.getElementById('usgRetry');
    if (usageRetry) usageRetry.addEventListener('click', reloadUsage);
  }

  function modelUsageCard(wm, local) {
    const localModels = local && local.models;
    const useLocal = !!(local && local.available && localModels);
    const dynamic = local && Array.isArray(local.entries) && local.entries.length;
    const items = dynamic
      ? local.entries.slice(0, 6).map((row) => [row.model, fmtModelTokens(row.tokens)])
      : [
      ['Fable 周用量', 'fable'],
      ['Opus 周用量', 'opus'],
      ['Sonnet 周用量', 'sonnet'],
    ].map((item) => {
      const key = item[1];
      const value = useLocal
        ? fmtModelTokens(localModels[key] && localModels[key].tokens)
        : (wm && wm[key] != null ? pct1(wm[key]) : '暂无可用数据');
      return [item[0], value];
    });
    const source = useLocal ? '本地滚动 7 天 Token' : '官方 utilization';
    return '<section class="panel usg-models"><h3 class="section-title"><span class="st-ico">' + I('layers') + '</span>按模型周用量<span class="usg-localtag">' + esc(source) + '</span></h3><div class="usg-modelrow">' +
      items.map((m) => '<div class="usg-modelitem"><span>' + esc(m[0]) + '</span><b class="usg-val' + valueClass(m[1]) + '">' + esc(m[1]) + '</b></div>').join('') +
      '</div></section>';
  }

  function amount(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'object') {
      if (v.amount_minor == null) return null;
      const minor = +v.amount_minor;
      if (!isFinite(minor)) return null;
      return minor / Math.pow(10, v.exponent != null ? +v.exponent || 0 : 2);
    }
    const n = +v;
    return isFinite(n) ? n : null;
  }

  function money(n) {
    const v = amount(n);
    return v == null ? null : '$' + v.toFixed(2);
  }

  function creditsAmount(credits, exponent) {
    const c = +credits;
    if (credits == null || !isFinite(c)) return null;
    const e = isFinite(+exponent) ? +exponent : 2;
    return c / Math.pow(10, e);
  }

  function spendUsageCard(d) {
    const spend = d.spend || {};
    const extra = d.extraUsage || {};
    const acc = extra.accumulated || {};
    const rows = [];
    const kv = (label, value) =>
      '<div class="usg-kv"><span>' + esc(label) + '</span><b class="usg-val' + valueClass(value) + '">' + esc(value) + '</b></div>';

    const push = (label, value) => { if (value != null && value !== '') rows.push(kv(label, value)); };

    push('消费状态', spend.enabled ? '已启用' : '未启用');
    const localReason = state.profile && state.profile.available && state.profile.usage
      ? state.profile.usage.extraUsageDisabledReason
      : null;
    if (spend.enabled === false && localReason) push('未启用原因', localReason.label || localReason.code);
    push('已用', money(spend.usedUsd));
    push('上限', money(spend.limitUsd));
    push('用量比例', spend.percent != null && isFinite(+spend.percent) ? pct1(spend.percent) : null);

    const monthly = money(creditsAmount(extra.monthlyLimit, extra.exponent));
    const current = money(creditsAmount(extra.usedCredits, extra.exponent));
    if (extra.isEnabled) {
      push('本期额外用量', current ? current + (monthly ? ' / ' + monthly : '') : '已启用');
    } else {
      push('本期额外用量', extra.disabledReason ? '未启用：' + extra.disabledReason : '未启用');
    }

    push('累计额外消费', money(acc.totalAmount));
    push('累计额外额度', acc.totalCredits != null && isFinite(+acc.totalCredits)
      ? fmtInt(acc.totalCredits) + ' credits' : null);
    push('已结算周期', acc.periods > 0 ? fmtInt(acc.periods) + ' 期' : null);

    return '' +
      '<section class="panel usg-spend"><h3 class="section-title"><span class="st-ico">' + I('receipt') + '</span>额外用量 / 消费</h3>' +
        rows.join('') +
      '</section>';
  }

  function render() {
    if (!mountedEl) return;
    const d = state.usage;
    const hasOfficial = d && d.source !== 'error';
    const quota = hasOfficial
      ? gaugeCard('会话额度', '5 小时滚动窗口', d.session || {}) + gaugeCard('周额度', '7 天滚动窗口', d.weekly || {})
      : quotaErrorCard(d);
    mountedEl.innerHTML =
      head() +
      '<div class="usg-quota-layout">' +
        '<div class="usg-gauges">' + quota + '</div>' +
        insightsCard() +
      '</div>' +
      modelUsageCard((d && d.weeklyByModel) || {}, d && d.weeklyByModelLocal) +
      (hasOfficial ? spendUsageCard(d) : '');

    bindHead();
    bindInsights();
    paintInsights();
  }

  async function renderMini(el) {
    if (!el) return;
    state.miniEl = el;
    if (state.usage) {
      renderMiniFromData(el, state.usage);
      reloadUsage();
      return;
    }
    await reloadUsage();
  }

  function renderMiniFromData(el, d) {
    if (!el) return;
    if (!d) { el.innerHTML = ''; return; }
    if (d.source === 'error') {
      el.innerHTML =
        '<button class="usg-mini" id="usgMiniBtn">' +
          '<span class="usg-mini-head">' +
            '<span class="usg-mini-label">账户额度</span>' +
            '<span class="usg-mini-tag">暂不可用</span>' +
          '</span>' +
          '<span class="usg-mini-reset">' + esc(d.reason || '额度数据暂不可用') + '</span>' +
        '</button>';
      const eb = document.getElementById('usgMiniBtn');
      if (eb) eb.addEventListener('click', () => { location.hash = '#/usage'; });
      return;
    }
    const sess = d.session || { percent: 0 };
    const wk = d.weekly || { percent: 0 };
    const sessPct = Math.max(0, Math.min(100, +sess.percent || 0));
    const wkPct = Math.max(0, Math.min(100, +wk.percent || 0));
    const col = progressColor(sessPct, sess.severity);
    const wkCol = progressColor(wkPct, wk.severity);
    const tag = '账户额度';
    el.innerHTML =
      '<button class="usg-mini" id="usgMiniBtn" style="--sess-col:' + col + ';--sess-pct:' + sessPct + '%;--week-col:' + wkCol + ';--week-pct:' + wkPct + '%">' +
        '<span class="usg-mini-head">' +
          '<span class="usg-mini-label">本时段额度</span>' +
          '<span class="usg-mini-tag">' + esc(tag) + '</span>' +
        '</span>' +
        '<span class="usg-mini-main">' +
          '<span class="usg-mini-percent"><b>' + pct1(sessPct) + '</b><i>会话</i></span>' +
          '<span class="usg-mini-bars">' +
            '<span class="usg-mini-row"><span>会话</span><em><i></i></em><b>' + pct1(sessPct) + '</b></span>' +
            '<span class="usg-mini-row week"><span>周</span><em><i></i></em><b>' + pct1(wkPct) + '</b></span>' +
          '</span>' +
        '</span>' +
        '<span class="usg-mini-reset">' + (sess.resetsAt ? esc(resetText(sess.resetsAt)) : '') + '</span>' +
      '</button>';
    const btn = document.getElementById('usgMiniBtn');
    if (btn) btn.addEventListener('click', () => { location.hash = '#/usage'; });
  }

  window.addEventListener('chats-provider-change', () => {
    state.loading = false;
    state.usage = null;
    state.local = null;
    state.usageError = null;
    state.localError = null;
    state.profile = null;
    if (mountedEl) reloadAll(true);
    else if (state.miniEl) renderMini(state.miniEl);
  });

  window.ChatsUsage = { mount, renderMini, reload: () => reloadAll(true) };
})();
