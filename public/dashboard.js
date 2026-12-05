'use strict';

(function () {
  const C = window.ChatsCharts;
  const A = window.ChatsApp;
  const I = (n, s) => (window.ChatsIcons ? window.ChatsIcons.ic(n, s || 16) : '');

  const RANGES = [
    { key: 'all', label: '全部' },
    { key: '7', label: '近 7 天' },
    { key: '14', label: '近 14 天' },
    { key: '30', label: '近 30 天' },
  ];

  let state = { range: 'all', customFrom: '', customTo: '', data: null, profile: null, live: null, loading: false, reqSeq: 0, profileSeq: 0 };
  let mountedEl = null;
  let liveUnsubscribe = null;

  function esc(s) { return A && A.esc ? A.esc(s) : String(s == null ? '' : s); }

  function mmdd(iso) {
    if (!iso) return '';
    const p = String(iso).split('-');
    return p.length >= 3 ? p[1] + '-' + p[2] : String(iso);
  }

  function isSynthetic(m) { return m === '<synthetic>'; }
  function modelLabel(m) { return isSynthetic(m) ? '其它' : m; }

  function isFullRange() {
    return state.range === 'all' && !state.customFrom && !state.customTo;
  }

  async function fetchStats(range) {
    const params = new URLSearchParams();
    if (state.customFrom && state.customTo) {
      params.set('from', state.customFrom);
      params.set('to', state.customTo);
    } else {
      params.set('range', range);
    }
    const r = await fetch('/api/stats?' + params.toString(), { cache: 'no-store' });
    if (!r.ok) throw new Error('stats ' + r.status);
    return r.json();
  }

  function mount(container) {
    if (mountedEl === container && liveUnsubscribe) return;
    if (mountedEl && mountedEl !== container) unmount();
    mountedEl = container;
    if (window.ChatsLive) {
      liveUnsubscribe = window.ChatsLive.subscribe((data) => {
        state.live = data;
        updateLivePanel();
      });
      window.ChatsLive.startPolling();
    }
    loadProfile(false);
    if (state.data) {
      render();
      reload(false);
    } else {
      renderSkeleton();
      reload(true);
    }
  }

  function unmount() {
    state.reqSeq++;
    state.profileSeq++;
    if (liveUnsubscribe) liveUnsubscribe();
    liveUnsubscribe = null;
    if (window.ChatsLive) window.ChatsLive.stopPolling();
    mountedEl = null;
  }

  async function loadProfile(force) {
    if (!A || !A.getProfile) return;
    const request = ++state.profileSeq;
    try {
      const data = await A.getProfile(force);
      if (request !== state.profileSeq) return;
      state.profile = data;
      renderIdentity();
      if (state.data && mountedEl && mountedEl.querySelector('.page-grid')) renderBody();
    } catch (_) {
      if (request !== state.profileSeq) return;
      state.profile = null;
      renderIdentity();
    }
  }

  async function reload(showSkeleton, bodyOnly) {
    const reqId = ++state.reqSeq;
    state.loading = true;
    if (showSkeleton && mountedEl) renderSkeleton();
    try {
      const data = await fetchStats(state.range);
      if (reqId !== state.reqSeq) return;
      state.data = data;
      if (data.currency && C.setCurrency) C.setCurrency(data.currency);
      state.loading = false;
      if (bodyOnly && mountedEl && mountedEl.querySelector('.page-grid')) renderBody();
      else render();
    } catch (e) {
      if (reqId !== state.reqSeq) return;
      state.loading = false;
      renderError();
    }
  }

  function setRange(key) {
    if (state.range === key && !state.customFrom && !state.customTo) return;
    state.range = key;
    state.customFrom = '';
    state.customTo = '';
    markSegActive();
    const db = document.getElementById('dashDateBtn');
    if (db) db.classList.remove('active');
    reload(false, true);
  }

  function markSegActive() {
    if (!mountedEl) return;
    const custom = !!(state.customFrom && state.customTo);
    mountedEl.querySelectorAll('.dash-seg').forEach((b) => {
      const on = !custom && b.dataset.range === String(state.range);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function setCustomRange(from, to) {
    if (!from || !to || from > to) {
      if (A && A.toast) A.toast('请选择有效的日期范围');
      return;
    }
    state.customFrom = from;
    state.customTo = to;
    state.range = '';
    state.data = null;
    const pop = document.getElementById('dashDatePop');
    if (pop) pop.hidden = true;
    renderSkeleton();
    reload(true);
  }

  function renderSkeleton() {
    if (!mountedEl) return;
    mountedEl.innerHTML =
      head() +
      identityHost() +
      '<div class="dash-loading"><div class="spinner"></div>' +
      '<p class="muted">正在汇总所有对话的用量…</p></div>';
    bindHead();
    renderIdentity();
  }

  function renderError() {
    if (!mountedEl) return;
    mountedEl.innerHTML =
      head() +
      identityHost() +
      '<div class="dash-loading panel"><div class="dash-empty-mark">' + I('inbox', 36) + '</div>' +
      '<p class="muted">无法加载统计数据，请确认本地服务正在运行。</p>' +
      '<button class="ghost-btn" id="dashRetry">重试</button></div>';
    bindHead();
    renderIdentity();
    const rt = document.getElementById('dashRetry');
    if (rt) rt.addEventListener('click', () => reload(true));
  }

  function head() {
    const segs = RANGES.map((r) => {
      const on = !(state.customFrom && state.customTo) && r.key === String(state.range);
      return '<button class="dash-seg' + (on ? ' active' : '') +
        '" type="button" aria-pressed="' + (on ? 'true' : 'false') + '" data-range="' + r.key + '">' + esc(r.label) + '</button>';
    }).join('');
    return '' +
      '<div class="page-head">' +
        '<div class="pt">' +
          '<h2>统计仪表盘</h2>' +
          '<span class="sub">' + esc(A.provider && A.provider.dashSub ? A.provider.dashSub : '所有 Claude Code 对话的 Token 用量与消费总览') + '</span>' +
        '</div>' +
        '<div class="dash-controls">' +
          '<div class="dash-datewrap">' +
            '<button class="dash-datebtn' + (state.customFrom && state.customTo ? ' active' : '') + '" id="dashDateBtn" type="button" aria-label="选择日期范围" aria-expanded="false" aria-controls="dashDatePop">' +
              '<span class="dash-dateico" aria-hidden="true">' + I('calendar', 18) + '</span>' +
            '</button>' +
            '<div class="dash-datepop" id="dashDatePop" hidden></div>' +
          '</div>' +
          '<div class="dash-segctl" role="group" aria-label="统计范围">' + segs + '</div>' +
          '<button class="dash-refresh" id="dashRefresh">刷新</button>' +
        '</div>' +
      '</div>';
  }

  function bindHead() {
    if (!mountedEl) return;
    mountedEl.querySelectorAll('.dash-seg').forEach((b) => {
      b.addEventListener('click', () => {
        const pop = document.getElementById('dashDatePop');
        if (pop) pop.hidden = true;
        setRange(b.dataset.range);
      });
    });
    const db = document.getElementById('dashDateBtn');
    const pop = document.getElementById('dashDatePop');
    let calMounted = false;
    if (db && pop) {
      db.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = pop.hidden;
        pop.hidden = !willOpen;
        db.setAttribute('aria-expanded', String(willOpen));
        if (willOpen && !calMounted && window.ChatsRangeCal) {
          window.ChatsRangeCal.mount(pop, {
            from: state.customFrom,
            to: state.customTo,
            onApply: (f, t) => setCustomRange(f, t),
          });
          calMounted = true;
        }
      });

      document.addEventListener('mousedown', (e) => {
        if (pop.hidden) return;
        if (pop.contains(e.target) || e.target === db || db.contains(e.target)) return;
        pop.hidden = true;
        db.setAttribute('aria-expanded', 'false');
      });
    }
    const rb = document.getElementById('dashRefresh');
    if (rb) rb.addEventListener('click', () => {
      rb.classList.add('spinning');

      state.data = null;
      loadProfile(true);
      reload(true);
    });
  }

  function render() {
    if (!mountedEl) return;
    mountedEl.innerHTML = head() + identityHost() + '<div class="page-grid dash-grid"></div>';
    bindHead();
    renderIdentity();
    renderBody();
  }

  function identityHost() {
    return '<div class="dash-identity-host" id="dashIdentityHost"></div>';
  }

  function shortDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (isNaN(date)) return '';
    return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
  }

  function enumLabel(value) {
    return String(value || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
  }

  function identityField(label, field) {
    const profile = state.profile || {};
    const identity = profile.identity || {};
    const item = identity[field];
    if (!item || !item.masked) return '';
    if (profile.privacy && profile.privacy.canRevealIdentity && item.value) {
      return '<button class="dash-identity-chip" type="button" data-profile-field="' + field + '" aria-pressed="false">' + esc(label + ' ' + item.masked) + '</button>';
    }
    return '<span class="dash-identity-chip">' + esc(label + ' ' + item.masked) + '</span>';
  }

  function identityTiers() {
    const profile = state.profile;
    const usage = profile && profile.available ? profile.usage : null;
    if (!usage) return '';
    const tiers = [
      ['组织档位', usage.organizationRateLimitTier || '未提供'],
      ['个人档位', usage.userRateLimitTier || '未提供'],
    ];
    return tiers.map((tier) => '<span class="drr-chip dash-identity-tier">' + esc(tier[0]) + ' <b>' + esc(tier[1]) + '</b></span>').join('');
  }

  function identityHtml() {
    const profile = state.profile;
    if (!profile || !profile.available || !profile.identity) return '';
    const identity = profile.identity;
    const provider = A.provider || {};
    const displayName = identity.displayName || provider.name || 'Claude Code';
    const badges = [];
    if (identity.seatTier) badges.push('<span class="drr-chip">方案 ' + esc(enumLabel(identity.seatTier)) + '</span>');
    if (identity.billingType) badges.push('<span class="drr-chip">计费 ' + esc(enumLabel(identity.billingType)) + '</span>');
    if (identity.subscriptionCreatedAt) badges.push('<span class="dash-identity-date">订阅于 ' + esc(shortDate(identity.subscriptionCreatedAt)) + '</span>');
    return '' +
      '<div class="dash-identity" aria-label="' + esc(provider.identityLabel || '本地 Claude 账户信息') + '">' +
        '<span class="dash-identity-avatar" aria-hidden="true"><img src="' + esc(provider.logo || '/claude-logo.jpg') + '" alt=""></span>' +
        '<strong class="dash-identity-name">' + esc(displayName) + '</strong>' +
        '<div class="dash-identity-fields">' +
          identityField('邮箱', 'email') +
          identityField('组织', 'organization') +
          identityTiers() +
          badges.join('') +
        '</div>' +
      '</div>';
  }

  function renderIdentity() {
    if (!mountedEl) return;
    const host = mountedEl.querySelector('#dashIdentityHost');
    if (!host) return;
    host.innerHTML = identityHtml();
    host.querySelectorAll('[data-profile-field]').forEach((button) => {
      button.addEventListener('click', () => {
        const identity = state.profile && state.profile.identity;
        const item = identity && identity[button.dataset.profileField];
        if (!item || !item.value) return;
        const pressed = button.getAttribute('aria-pressed') === 'true';
        const label = button.dataset.profileField === 'email' ? '邮箱 ' : '组织 ';
        button.textContent = label + (pressed ? item.masked : item.value);
        button.setAttribute('aria-pressed', pressed ? 'false' : 'true');
      });
    });
  }

  function renderBody() {
    if (!mountedEl) return;
    const grid = mountedEl.querySelector('.page-grid');
    if (!grid) { render(); return; }
    const d = state.data || {};
    const T = d.totals || {};
    const TD = d.today || {};
    grid.innerHTML = kpiGrid(T, TD, d) + dashboardPanels(d);
    paintCharts(d);
    bindRecent();
    bindLive();
  }

  function kpiGrid(T, TD, d) {
    const hit = d.cacheHitRate != null ? (d.cacheHitRate * 100).toFixed(1) + '%' : '—';
    const avg = d.avgResponseSec != null ? d.avgResponseSec.toFixed(1) : '—';
    const full = isFullRange();
    const scope = full ? '累计' : '区间';
    const extra = d.extraUsage || {};
    const extraAmount = full ? (+extra.totalAmount || 0) : 0;
    const costSub = extraAmount > 0 ? '额外用量实付 ' + C.fmtUsd(extraAmount) : null;
    const cards = [
      kpi(I('wallet', 15), scope + '消费', C.fmtUsd(T.cost), costSub),
      kpi(I('coins', 15), '今日消费', C.fmtUsd(TD.cost), null),
      kpi(I('database', 15), scope + ' Token', C.fmtNum(T.tokens),
        '输入 ' + C.fmtNum(T.input) + ' · 输出 ' + C.fmtNum(T.output)),
      kpi(I('hash', 15), '今日 Token', C.fmtNum(TD.tokens),
        '输入 ' + C.fmtNum(TD.input) + ' · 输出 ' + C.fmtNum(TD.output)),
      kpi(I('send', 15), '请求总数', fmtInt(T.requests), null),
      kpi(I('messageCircle', 15), '对话数', fmtInt(T.conversations), null),
      kpi(I('target', 15), '缓存命中率', hit, null, true),
      kpi(I('timer', 15), '平均响应', avg, null, true, 's'),
    ];
    const companion = state.profile && state.profile.available && state.profile.companion;
    if (companion && companion.days > 0) {
      const first = shortDate(companion.firstTokenAt);
      cards.push(kpi(I('calendar', 15), '陪伴时长', fmtInt(companion.days) + '天',
        '启动 ' + fmtInt(companion.startupCount) + ' 次' + (first ? ' · 首次 ' + first : ''), false, null, 'kpi-companion'));
    }
    cards.push(diskCard(d));
    return '<div class="kpi-grid dash-kpis">' + cards.join('') + '</div>';
  }

  function diskSize(n) {
    n = +n || 0;
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }

  function diskCard(d) {
    const dir = d.projectsDir || '';
    return '' +
      '<div class="kpi kpi-disk">' +
        '<div class="kpi-disk-main">' +
          '<div class="kl"><span class="kico">' + I('hardDrive', 15) + '</span>磁盘占用</div>' +
          '<div class="kv">' + esc(diskSize(d.diskBytes)) + '</div>' +
        '</div>' +
        '<div class="kpi-disk-path">' +
          '<span class="kico">' + I('folder', 14) + '</span>' +
          '<span class="kpi-disk-label">会话文件位于</span>' +
          '<code>' + esc(dir) + '</code>' +
        '</div>' +
      '</div>';
  }

  function kpi(ico, label, value, sub, small, unit, className) {
    return '' +
      '<div class="kpi' + (className ? ' ' + esc(className) : '') + '">' +
        '<div class="kl"><span class="kico">' + ico + '</span>' + esc(label) + '</div>' +
        '<div class="kv' + (small ? ' sm' : '') + '">' + esc(value) +
          (unit ? '<span class="unit">' + esc(unit) + '</span>' : '') + '</div>' +
        (sub ? '<div class="ks">' + esc(sub) + '</div>' : '<div class="ks"> </div>') +
      '</div>';
  }

  function dashboardPanels(d) {
    return '' +
      livePanel() +
      '<div class="dash-columns">' +
        '<div class="dash-column dash-column-left">' +
          modelPanel() +
          spendPanel() +
        '</div>' +
        '<div class="dash-column dash-column-right">' +
          trendPanel() +
          recentPanel(d) +
        '</div>' +
      '</div>';
  }

  function liveDuration(session) {
    const started = session && session.startedAt ? new Date(session.startedAt).getTime() : NaN;
    let milliseconds = isNaN(started) ? +(session && session.runtimeMs) || 0 : Date.now() - started;
    milliseconds = Math.max(0, milliseconds);
    const minutes = Math.floor(milliseconds / 60000);
    if (minutes < 60) return Math.max(1, minutes) + ' 分钟';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' 小时 ' + (minutes % 60) + ' 分';
    return Math.floor(hours / 24) + ' 天 ' + (hours % 24) + ' 小时';
  }

  function livePanelBody() {
    const sessions = state.live && Array.isArray(state.live.sessions) ? state.live.sessions : [];
    if (!sessions.length) return '';
    const rows = sessions.map((session) => {
      const conversationKey = A && A.resolveConversationKey ? A.resolveConversationKey(session) : null;
      const tag = conversationKey ? 'button' : 'div';
      const attr = conversationKey
        ? ' type="button" data-key="' + esc(conversationKey) + '"'
        : '';
      return '<' + tag + ' class="dash-live-row' + (conversationKey ? ' is-link' : '') + '"' + attr + '>' +
        '<span class="dash-live-state ' + esc(session.status || 'unknown') + '" aria-hidden="true"></span>' +
        '<span class="dash-live-main"><strong>' + esc(session.name || (A.provider && A.provider.name) || 'Claude Code') + '</strong><span>' + esc(session.cwdLabel || '本地会话') + '</span></span>' +
        '<span class="dash-live-meta"><span>' + esc(liveDuration(session)) + '</span>' +
          (session.version ? '<code>v' + esc(session.version) + '</code>' : '') + '</span>' +
      '</' + tag + '>';
    }).join('');
    return '<h3 class="section-title"><span class="st-ico">' + I('clock') + '</span>实时会话<span class="dash-live-count">' + sessions.length + '</span></h3>' +
      '<div class="dash-live-list scroll-zone">' + rows + '</div>';
  }

  function livePanel() {
    const body = livePanelBody();
    return '<section class="panel dash-livepanel" id="dashLivePanel"' + (body ? '' : ' hidden') + '>' + body + '</section>';
  }

  function updateLivePanel() {
    if (!mountedEl) return;
    const panel = mountedEl.querySelector('#dashLivePanel');
    if (!panel) return;
    const body = livePanelBody();
    panel.hidden = !body;
    panel.innerHTML = body;
    bindLive();
  }

  function bindLive() {
    if (!mountedEl) return;
    mountedEl.querySelectorAll('.dash-live-row[data-key]').forEach((row) => {
      row.addEventListener('click', () => {
        if (row.dataset.key && A.openConversationByKey) A.openConversationByKey(row.dataset.key);
      });
    });
  }

  function modelPanel() {
    return '' +
      '<section class="panel dash-modelpanel">' +
        '<h3 class="section-title"><span class="st-ico">' + I('pieChart') + '</span>模型分布</h3>' +
        '<div class="dash-modelbody">' +
          '<div class="dash-donut" id="dashDonut"></div>' +
          '<div class="dash-modeltbl" id="dashModelTbl"></div>' +
        '</div>' +
      '</section>';
  }

  function trendPanel() {
    return '' +
      '<section class="panel dash-trendpanel">' +
        '<h3 class="section-title"><span class="st-ico">' + I('trendingUp') + '</span>Token 使用趋势</h3>' +
        '<div class="dash-legend" id="dashTrendLegend"></div>' +
        '<div class="dash-chart" id="dashTrend"></div>' +
      '</section>';
  }

  function spendPanel() {
    return '' +
      '<section class="panel dash-spendpanel">' +
        '<h3 class="section-title"><span class="st-ico">' + I('lineChart') + '</span>消费趋势</h3>' +
        '<div class="dash-chart" id="dashSpend"></div>' +
      '</section>';
  }

  function recentPanel(d) {
    const recent = (d.recent || []);
    let rows;
    if (!recent.length) {
      rows = '<div class="dash-recent-empty muted">区间内暂无对话记录。</div>';
    } else {
      rows = recent.map((r) => {
        const key = (r.project || '') + '/' + (r.id || '');
        return '' +
          '<button class="dash-recent-row" data-key="' + esc(key) + '">' +
            '<span class="drr-main">' +
              '<span class="drr-title">' + esc(r.title || '(无标题)') + '</span>' +
              '<span class="drr-meta">' +
                '<span class="drr-chip">' + esc((r.label || modelLabel(r.model)) || '未知') + '</span>' +
                '<span class="drr-dot"></span>' +
                '<span>' + esc(A.relTime(r.updatedAt)) + '</span>' +
              '</span>' +
            '</span>' +
            '<span class="drr-stats">' +
              '<span class="drr-tok"><span class="num">' + C.fmtNum(r.tokens) + '</span> tokens</span>' +
              '<span class="drr-cost">' + C.fmtUsd(r.cost) + '</span>' +
            '</span>' +
          '</button>';
      }).join('');
    }
    return '' +
      '<section class="panel dash-recentpanel">' +
        '<h3 class="section-title"><span class="st-ico">' + I('history') + '</span>最近使用</h3>' +
        '<div class="dash-recent scroll-zone">' + rows + '</div>' +
      '</section>';
  }

  function paintCharts(d) {
    const T = d.totals || {};
    const byModel = (d.byModel || []);
    const series = (d.series || []);
    const labels = series.map((s) => mmdd(s.date));

    const donutEl = mountedEl.querySelector('#dashDonut');
    if (donutEl) {
      const segs = byModel
        .filter((m) => (m.tokens || 0) > 0)
        .map((m, i) => ({
          label: (m.label || modelLabel(m.model)),
          value: m.tokens || 0,
          color: (C.themePalette ? C.themePalette() : C.PALETTE)[i % (C.themePalette ? C.themePalette() : C.PALETTE).length],
        }));
      donutEl.innerHTML = '';
      if (segs.length) {
        donutEl.appendChild(C.donut({
          segments: segs,
          size: 188,
          thickness: 26,
          center: { value: C.fmtNum(T.tokens || 0), label: '总 Token' },
        }));
        donutEl.appendChild(C.legend(segs.slice(0, 3).map((s) => ({ label: s.label, color: s.color }))));
      } else {
        donutEl.innerHTML = '<div class="dash-mini-empty muted">暂无模型用量</div>';
      }
    }

    const tblEl = mountedEl.querySelector('#dashModelTbl');
    if (tblEl) {
      const rows = byModel.filter((m) => !isSynthetic(m.model));
      if (rows.length) {
        const body = rows.map((m) =>
          '<tr>' +
            '<td data-tip="' + esc(m.model) + '">' + esc(m.label || modelLabel(m.model)) + '</td>' +
            '<td class="num">' + fmtInt(m.requests) + '</td>' +
            '<td class="num">' + C.fmtNum(m.tokens) + '</td>' +
            '<td class="num">' + C.fmtUsd(m.cost) + '</td>' +
          '</tr>'
        ).join('');
        tblEl.innerHTML =
          '<div class="dash-modelscroll">' +
          '<table class="dtable">' +
            '<thead><tr><th>模型</th><th>请求</th><th>Token</th><th>消费</th></tr></thead>' +
            '<tbody>' + body + '</tbody>' +
          '</table></div>';
      } else {
        tblEl.innerHTML = '<div class="dash-mini-empty muted">暂无模型数据</div>';
      }
    }

    const trendEl = mountedEl.querySelector('#dashTrend');
    const legEl = mountedEl.querySelector('#dashTrendLegend');
    const cat = C.themeCategory ? C.themeCategory() : C.CATEGORY;
    const catDefs = [
      { key: 'input', meta: cat.input },
      { key: 'output', meta: cat.output },
      { key: 'cacheRead', meta: cat.cacheRead },
      { key: 'cacheWrite', meta: cat.cacheWrite },
    ];
    if (legEl) {
      legEl.innerHTML = '';
      legEl.appendChild(C.legend(catDefs.map((c) => ({ label: c.meta.label, color: c.meta.color }))));
    }
    if (trendEl) {
      trendEl.innerHTML = '';
      if (series.length) {
        const srcKey = { cacheWrite: 'cacheCreate' };
        const trendSeries = catDefs.map((c) => {
          const field = srcKey[c.key] || c.key;
          return {
            name: c.meta.label,
            color: c.meta.color,
            values: series.map((s) => +s[field] || 0),
          };
        });
        trendEl.appendChild(C.lineArea({
          series: trendSeries,
          labels: labels,
          height: 250,
          area: true,
          smooth: true,
          yFormat: C.fmtNum,
        }));
      } else {
        trendEl.innerHTML = '<div class="dash-mini-empty muted">区间内暂无趋势数据</div>';
      }
    }

    const spendEl = mountedEl.querySelector('#dashSpend');
    if (spendEl) {
      spendEl.innerHTML = '';
      if (series.length) {
        spendEl.appendChild(C.bars({
          labels: labels,
          groups: [{ name: '每日消费', color: (C.themePalette ? C.themePalette()[0] : 'oklch(0.66 0.105 45)'), values: series.map((s) => +s.cost || 0) }],
          height: 230,
          padLeft: 72,
          yFormat: C.fmtUsd,
          labelStep: Math.max(1, Math.ceil(labels.length / 8)),
        }));
      } else {
        spendEl.innerHTML = '<div class="dash-mini-empty muted">区间内暂无消费数据</div>';
      }
    }
  }

  function bindRecent() {
    if (!mountedEl) return;
    mountedEl.querySelectorAll('.dash-recent-row').forEach((row) => {
      row.addEventListener('click', () => {
        const key = row.dataset.key;
        if (key && key.indexOf('/') > 0 && A.openConversationByKey) {
          A.openConversationByKey(key);
        }
      });
    });
  }

  function fmtInt(n) {
    n = +n || 0;
    return Math.round(n).toLocaleString('en-US');
  }

  window.addEventListener('chats-provider-change', () => {
    state.data = null;
    state.profile = null;
    state.live = null;
    const container = mountedEl;
    if (!container) return;
    unmount();
    mount(container);
  });

  window.ChatsDashboard = { mount, unmount };
})();
