'use strict';

const $ = (sel) => document.querySelector(sel);
const I = (name, size) => (window.ChatsIcons ? window.ChatsIcons.ic(name, size || 16) : '');
const el = {
  list: $('#convList'),
  listMeta: $('#listMeta'),
  search: $('#search'),
  refresh: $('#refreshBtn'),
  health: $('#healthDot'),
  navLive: $('#navLive'),
  navLiveText: $('#navLiveText'),
  navServiceText: $('#navServiceText'),
  card: $('#elementsCard'),
  folder: $('#elFolder'),
  command: $('#elCommand'),
  empty: $('#emptyState'),
  transcript: $('#transcript'),
  preview: $('#preview'),
  fullBack: $('#fullPreviewBack'),
  toast: $('#toast'),
};

let allConversations = [];
let activeKey = null;
let fullPreview = false;
let currentView = null;
let profileCache = null;
let profileCachedAt = 0;
let profilePromise = null;
let conversationRequest = null;
let conversationRenderId = 0;
window.ChatsApp = window.ChatsApp || {};
if (window.ChatsApp.showUsagePanel == null) window.ChatsApp.showUsagePanel = true;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function relTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
  if (diff < 86400 * 7) return Math.floor(diff / 86400) + ' 天前';
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function fullTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('zh-CN', { hour12: false });
}

function getProfile(force) {
  if (!force && profileCache && Date.now() - profileCachedAt < 60000) return Promise.resolve(profileCache);
  if (profilePromise) return profilePromise;
  profilePromise = fetch('/api/profile', { cache: 'no-store' })
    .then((response) => {
      if (!response.ok) throw new Error('profile ' + response.status);
      return response.json();
    })
    .then((data) => {
      profileCache = data;
      profileCachedAt = Date.now();
      return data;
    })
    .finally(() => { profilePromise = null; });
  return profilePromise;
}

function bytes(n) {
  if (!n) return '';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

function folderName(p) {
  if (!p) return '';
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.toast.classList.remove('show'), 1900);
}

function resetTranscript() {
  const transcript = document.createElement('div');
  transcript.className = 'transcript';
  transcript.id = 'transcript';
  el.transcript.replaceWith(transcript);
  el.transcript = transcript;
}

function cancelConversationWork(resetActive) {
  const receiptPending = window.ChatsReceipt && window.ChatsReceipt.cancel
    ? window.ChatsReceipt.cancel(false)
    : false;
  if (!conversationRequest && !el.transcript.hasAttribute('aria-busy') && !receiptPending) return;
  conversationRenderId++;
  if (conversationRequest) conversationRequest.abort();
  conversationRequest = null;
  if (resetActive) {
    resetTranscript();
    el.card.hidden = true;
    el.empty.style.display = 'flex';
    activeKey = null;
    document.querySelectorAll('.conv-item.active').forEach((node) => node.classList.remove('active'));
  } else {
    const loader = el.transcript.querySelector('.transcript-loader');
    if (loader) loader.remove();
    el.transcript.removeAttribute('aria-busy');
  }
}

function setFullPreview(on) {
  const wasFullPreview = fullPreview;
  fullPreview = !!on;
  document.body.classList.toggle('is-full-preview', fullPreview);
  if (el.fullBack) el.fullBack.hidden = !fullPreview;
  if (fullPreview) el.preview.focus({ preventScroll: true });
  if (wasFullPreview && !fullPreview && window.matchMedia('(max-width: 820px)').matches) {
    cancelConversationWork(true);
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板');
  } catch (_) {

    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制到剪贴板'); }
    catch (e) { toast('复制失败，请手动选择'); }
    ta.remove();
  }
}

function renderText(raw) {
  const text = String(raw || '');
  const fenceRe = /```(\w*)\n?([\s\S]*?)```/g;
  let out = ''; let last = 0; let m;
  while ((m = fenceRe.exec(text))) {
    out += inlineFmt(text.slice(last, m.index));
    out += `<pre class="code">${esc(m[2])}</pre>`;
    last = fenceRe.lastIndex;
  }
  out += inlineFmt(text.slice(last));
  return out;
}
function inlineFmt(seg) {
  let s = esc(seg);
  s = s.replace(/`([^`\n]+)`/g, '<code class="inline">$1</code>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  return s;
}

const collapsedFolders = new Set();

function renderList(items) {
  el.list.innerHTML = '';
  if (!items.length) {
    el.list.innerHTML = '<div class="empty-state" style="padding:30px 10px"><p>没有匹配的对话</p></div>';
    updateGlobalToggle();
    return;
  }

  const groups = new Map();
  for (const c of items) {
    const key = c.cwd || c.project;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  for (const [cwd, list] of groups) {
    const group = document.createElement('div');
    group.className = 'conv-group' + (collapsedFolders.has(cwd) ? ' collapsed' : '');
    group.dataset.cwd = cwd;

    const head = document.createElement('div');
    head.className = 'group-head';
    head.innerHTML = `<span class="group-toggle" aria-hidden="true">${I('chevronDown', 15)}</span>
      <span class="folder-ico">${I('folder', 15)}</span>
      <span class="path" data-tip="${esc(cwd)}">${esc(cwd)}</span>
      <span class="count">${list.length}</span>`;
    head.addEventListener('click', () => toggleFolder(cwd, group));
    group.appendChild(head);

    const body = document.createElement('div');
    body.className = 'group-body';
    for (const c of list) {
      const key = c.project + '/' + c.id;
      const item = document.createElement('button');
      item.className = 'conv-item' + (key === activeKey ? ' active' : '');
      item.dataset.key = key;
      item.innerHTML = `
        <span class="ci-live-dot" aria-hidden="true"></span>
        <span class="ci-title">${esc(c.title)}</span>
        <span class="ci-sub">
          <span class="tag">${c.messageCount} 条</span>
          <span class="dot"></span><span>${esc(relTime(c.updatedAt))}</span>
          <span class="dot"></span><span>${esc(bytes(c.sizeBytes))}</span>
        </span>`;
      item.addEventListener('click', () => openConversation(c));
      body.appendChild(item);
    }
    group.appendChild(body);
    el.list.appendChild(group);
  }
  updateGlobalToggle();
  syncLiveConversations(window.ChatsLive && window.ChatsLive.current());
}

function toggleFolder(cwd, groupEl) {
  if (collapsedFolders.has(cwd)) collapsedFolders.delete(cwd);
  else collapsedFolders.add(cwd);
  groupEl.classList.toggle('collapsed');
  updateGlobalToggle();
}

function currentFolderKeys() {
  return [...el.list.querySelectorAll('.conv-group')].map((g) => g.dataset.cwd);
}

function toggleAllFolders() {
  const keys = currentFolderKeys();
  const allCollapsed = keys.length > 0 && keys.every((k) => collapsedFolders.has(k));
  el.list.querySelectorAll('.conv-group').forEach((g) => {
    if (allCollapsed) { collapsedFolders.delete(g.dataset.cwd); g.classList.remove('collapsed'); }
    else { collapsedFolders.add(g.dataset.cwd); g.classList.add('collapsed'); }
  });
  updateGlobalToggle();
}

function updateGlobalToggle() {
  const btn = document.getElementById('listCollapseBtn');
  if (!btn) return;
  const keys = currentFolderKeys();
  const allCollapsed = keys.length > 0 && keys.every((k) => collapsedFolders.has(k));
  btn.classList.toggle('all-collapsed', allCollapsed);
  btn.setAttribute('aria-label', allCollapsed ? '展开全部文件夹' : '折叠全部文件夹');
}

function applySearch() {
  const q = el.search.value.trim().toLowerCase();
  if (!q) { renderList(allConversations); return; }
  const filtered = allConversations.filter((c) =>
    (c.title || '').toLowerCase().includes(q) ||
    (c.cwd || '').toLowerCase().includes(q) ||
    (c.preview || '').toLowerCase().includes(q) ||
    (c.id || '').toLowerCase().includes(q));
  renderList(filtered);
}

async function loadConversations() {
  el.listMeta.textContent = '加载中…';
  try {
    const r = await fetch('/api/conversations');
    const data = await r.json();
    allConversations = data.conversations || [];
    const folders = new Set(allConversations.map((c) => c.cwd)).size;
    el.listMeta.innerHTML = `<span class="list-meta-text">${allConversations.length} 段对话 · ${folders} 个文件夹</span>` +
      `<button class="list-collapse-btn" id="listCollapseBtn" type="button" aria-label="折叠全部文件夹">${I('chevronDown', 16)}</button>`;
    el.listMeta.querySelector('#listCollapseBtn').addEventListener('click', toggleAllFolders);
    applySearch();
    route();
    if (isUsagePanelVisible() && window.ChatsUsage && window.ChatsUsage.renderMini) {
      window.ChatsUsage.renderMini(document.getElementById('quotaMini'));
    }
  } catch (e) {
    el.listMeta.textContent = '加载失败';
    el.list.innerHTML = `<div class="empty-state" style="padding:30px 10px"><p>无法连接到本地服务</p></div>`;
  }
}

async function openConversation(c) {
  const renderId = ++conversationRenderId;
  if (conversationRequest) conversationRequest.abort();
  if (window.ChatsReceipt && window.ChatsReceipt.cancel) window.ChatsReceipt.cancel(true);
  const controller = new AbortController();
  conversationRequest = controller;
  activeKey = c.project + '/' + c.id;

  const hash = '#/conv/' + c.project + '/' + c.id;
  if (location.hash !== hash) history.replaceState(null, '', hash);
  showView('conv');
  document.querySelectorAll('.conv-item').forEach((n) =>
    n.classList.toggle('active', n.dataset.key === activeKey));

  el.card.hidden = false;
  el.folder.textContent = c.cwd;
  el.command.textContent = '加载中…';
  el.empty.style.display = 'none';
  el.transcript.innerHTML = '<div class="spinner"></div>';
  el.transcript.removeAttribute('aria-busy');
  el.preview.scrollTop = 0;
  setFullPreview(window.matchMedia('(max-width: 820px)').matches);

  try {
    const r = await fetch(`/api/conversation?project=${encodeURIComponent(c.project)}&id=${encodeURIComponent(c.id)}`, {
      signal: controller.signal,
    });
    if (!r.ok) throw new Error('not found');
    const conv = await r.json();
    if (renderId !== conversationRenderId) return;
    el.command.textContent = conv.resumeCommand;
    el.folder.textContent = conv.cwd;
    const rendering = renderTranscript(conv, renderId);

    if (window.ChatsReceipt) {
      window.ChatsReceipt.onConversation({ project: c.project, id: c.id, title: conv.title, cwd: conv.cwd });
    }
    await rendering;
  } catch (e) {
    if (e.name === 'AbortError' || renderId !== conversationRenderId) return;
    el.transcript.innerHTML = `<div class="empty-state" style="padding:40px"><p>加载对话失败</p></div>`;
    el.transcript.removeAttribute('aria-busy');
  } finally {
    if (conversationRequest === controller) conversationRequest = null;
  }
}

function nextRenderFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

async function renderTranscript(conv, renderId) {
  const target = el.transcript;
  const frag = document.createDocumentFragment();

  const header = document.createElement('div');
  header.className = 'conv-header';
  header.innerHTML = `
    <h2>${esc(conv.title)}</h2>
    <div class="meta-row">
      <span class="chip"><b>${conv.messageCount}</b> 条消息</span>
      <span class="chip">创建 <b>${esc(fullTime(conv.createdAt))}</b></span>
      <span class="chip">最近 <b>${esc(fullTime(conv.updatedAt))}</b></span>
      ${conv.version ? `<span class="chip">v<b>${esc(conv.version)}</b></span>` : ''}
      ${conv.gitBranch ? `<span class="chip">git: <b>${esc(conv.gitBranch)}</b></span>` : ''}
      <span class="chip" data-tip="会话 ID">id: <b>${esc(conv.id.slice(0, 8))}</b></span>
    </div>`;
  frag.appendChild(header);

  const loader = document.createElement('div');
  loader.className = 'spinner transcript-loader';
  frag.appendChild(loader);
  target.replaceChildren(frag);
  target.setAttribute('aria-busy', 'true');

  let index = 0;
  while (index < conv.messages.length) {
    if (renderId !== conversationRenderId || target !== el.transcript) return;
    const chunk = document.createDocumentFragment();
    const startedAt = performance.now();
    let rendered = 0;
    while (index < conv.messages.length && rendered < 32 && (rendered === 0 || performance.now() - startedAt < 8)) {
      const node = renderMessage(conv.messages[index++]);
      if (node) chunk.appendChild(node);
      rendered++;
    }
    target.insertBefore(chunk, loader);
    if (index < conv.messages.length) await nextRenderFrame();
  }

  if (renderId !== conversationRenderId || target !== el.transcript) return;
  loader.remove();
  target.removeAttribute('aria-busy');
}

const ROLE_INFO = {
  user:      { label: '用户', icon: 'users' },
  assistant: { label: 'Claude', icon: 'bot' },
  tool:      { label: '工具结果', icon: 'wrench' },
};

function renderMessage(msg) {
  const blocks = (msg.blocks || []).filter((b) => b && b.kind !== 'thinking');
  if (!blocks.length) return null;

  const wrap = document.createElement('div');
  wrap.className = 'msg ' + msg.role;
  const info = ROLE_INFO[msg.role] || ROLE_INFO.assistant;
  const label = msg.role === 'assistant' && window.ChatsApp.provider ? window.ChatsApp.provider.assistant : info.label;

  const head = document.createElement('div');
  head.className = 'msg-role';
  head.innerHTML = `<span class="avatar">${I(info.icon, 14)}</span><span>${esc(label)}</span>` +
    (msg.timestamp ? `<span style="font-weight:500;color:var(--brown-faint);text-transform:none;letter-spacing:0">· ${esc(fullTime(msg.timestamp))}</span>` : '') +
    (msg.model ? `<span style="margin-left:auto;font-weight:500;color:var(--brown-faint);text-transform:none">${esc(msg.model)}</span>` : '');
  wrap.appendChild(head);

  for (const b of blocks) {
    const node = renderBlock(b);
    if (node) wrap.appendChild(node);
  }
  return wrap;
}

function renderBlock(b) {
  if (b.kind === 'text') {
    const d = document.createElement('div');
    d.className = 'bubble';
    d.innerHTML = renderText(b.text);
    return d;
  }
  if (b.kind === 'thinking') return null;
  if (b.kind === 'tool_use') {
    return foldBlock(`调用工具`, b.name, 'tooluse', b.text);
  }
  if (b.kind === 'tool_result') {
    const node = foldBlock('工具结果', b.isError ? 'error' : 'result',
      'toolresult' + (b.isError ? ' err' : ''), b.text || '(空)');
    if (b.images && b.images.length) {
      const body = node.querySelector('.fold-body');
      for (const im of b.images) appendImage(body, im);
    }
    return node;
  }
  if (b.kind === 'image') {
    const d = document.createElement('div');
    d.className = 'bubble';
    appendImage(d, b.image);
    return d;
  }
  const d = document.createElement('div'); d.className = 'bubble'; d.textContent = b.text || '';
  return d;
}

function appendImage(parent, im) {
  if (!im) return;
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.src = im.dataUrl || im.url || '';
  parent.appendChild(img);
}

function foldBlock(label, badge, cls, text) {
  const details = document.createElement('details');
  details.className = 'fold ' + cls;
  const value = String(text || '');
  let lines = 1;
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) === 10) lines++;
  }
  const summary = document.createElement('summary');
  summary.innerHTML = `
    <span class="caret">${I('chevronRight', 14)}</span>
    <span>${esc(label)}</span>
    <span class="badge">${esc(badge)}</span>
    <span class="count">${lines} 行</span>`;
  const body = document.createElement('div');
  body.className = 'fold-body';
  details.append(summary, body);
  const hydrate = () => {
    if (!details.open) return;
    const pre = document.createElement('pre');
    pre.textContent = value;
    body.insertBefore(pre, body.firstChild);
    details.removeEventListener('toggle', hydrate);
  };
  details.addEventListener('toggle', hydrate);
  return details;
}

const VIEW_IDS = { conv: 'page-conv', dashboard: 'page-dashboard', usage: 'page-usage', custom: 'page-custom' };
function showView(name) {
  if (name !== 'conv') cancelConversationWork(true);
  if (currentView === 'dashboard' && name !== 'dashboard' && window.ChatsDashboard && window.ChatsDashboard.unmount) {
    window.ChatsDashboard.unmount();
  }
  currentView = name;
  const id = VIEW_IDS[name] || VIEW_IDS.conv;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === id));
  const routeFor = { conv: '#/', dashboard: '#/dashboard', usage: '#/usage', custom: '#/settings' };
  document.querySelectorAll('.nav-btn').forEach((b) =>
    b.classList.toggle('active', b.getAttribute('data-route') === routeFor[name]));
}

function isUsagePanelVisible() {
  return window.ChatsApp.showUsagePanel !== false;
}

function setUsagePanelVisible(value) {
  window.ChatsApp.showUsagePanel = value !== false;
  applyUsagePanelPref();
}

function applyUsagePanelPref() {
  const visible = isUsagePanelVisible();
  const usageNav = document.querySelector('.nav-btn[data-route="#/usage"]');
  const mini = document.getElementById('quotaMini');
  if (usageNav) usageNav.style.display = visible ? '' : 'none';
  if (mini) {
    if (visible) {
      if (window.ChatsUsage && window.ChatsUsage.renderMini) window.ChatsUsage.renderMini(mini);
    } else {
      mini.innerHTML = '';
    }
  }
  if (!visible && location.hash.indexOf('#/usage') === 0) location.replace('#/dashboard');
}

async function loadAppPrefs() {
  try {
    const r = await fetch('/api/pricing', { cache: 'no-store' });
    const data = await r.json();
    window.ChatsApp.showUsagePanel = data.showUsagePanel !== false;
  } catch (_) {
    window.ChatsApp.showUsagePanel = true;
  }
  applyUsagePanelPref();
}

function route() {
  if (!location.hash) {
    location.replace('#/dashboard');
    return;
  }
  const h = location.hash;
  if (h.indexOf('#/custom') === 0) {
    location.replace('#/settings');
    return;
  }
  if (h.indexOf('#/dashboard') === 0) {
    setFullPreview(false);
    showView('dashboard');
    if (window.ChatsDashboard) window.ChatsDashboard.mount(document.getElementById('page-dashboard'));
    return;
  }
  if (h.indexOf('#/usage') === 0) {
    if (!isUsagePanelVisible()) {
      location.replace('#/dashboard');
      return;
    }
    setFullPreview(false);
    showView('usage');
    if (window.ChatsUsage) window.ChatsUsage.mount(document.getElementById('page-usage'));
    return;
  }
  if (h.indexOf('#/settings') === 0) { setFullPreview(false); showView('custom'); if (window.ChatsCustom) window.ChatsCustom.mount(document.getElementById('page-custom')); return; }
  showView('conv');

  let key = null;
  if (h.indexOf('#/conv/') === 0) key = decodeURIComponent(h.slice('#/conv/'.length));
  else if (h.length > 1 && h.indexOf('#/') !== 0 && h.indexOf('/') > 0) key = decodeURIComponent(h.slice(1));
  if (key && key !== activeKey) {
    const slash = key.indexOf('/');
    if (slash > 0) {
      const project = key.slice(0, slash);
      const id = key.slice(slash + 1);
      const c = allConversations.find((x) => x.project === project && x.id === id);
      if (c) openConversation(c);
    }
  }
}
window.addEventListener('hashchange', route);

function syncLiveConversations(data) {
  const sessions = data && Array.isArray(data.sessions) ? data.sessions : [];
  const statuses = new Map();
  sessions.forEach((session) => {
    const key = resolveConversationKey(session);
    if (key) statuses.set(key, session.status || 'unknown');
  });
  document.querySelectorAll('.conv-item').forEach((item) => {
    const status = statuses.get(item.dataset.key);
    item.classList.toggle('is-live', !!status);
    item.classList.toggle('is-live-busy', status === 'busy');
  });
}

function resolveConversationKey(session) {
  if (!session || !session.sessionId) return null;
  let matches = allConversations.filter((item) => item.id === session.sessionId);
  if (session.cwdLabel) matches = matches.filter((item) => folderName(item.cwd || item.project) === session.cwdLabel);
  return matches.length === 1 ? matches[0].project + '/' + matches[0].id : null;
}

function syncLiveUi(data) {
  const sessions = data && Array.isArray(data.sessions) ? data.sessions : [];
  if (el.navLive && el.navLiveText) {
    el.navLive.hidden = sessions.length === 0;
    el.navLiveText.textContent = sessions.length + ' 个会话运行中';
  }
  if (el.navServiceText) {
    el.navServiceText.textContent = data && data.version ? 'Local service · v' + data.version : 'Local service';
  }
  syncLiveConversations(data);
}

function initLiveUi() {
  if (!window.ChatsLive) return;
  window.ChatsLive.subscribe(syncLiveUi);
  window.ChatsLive.refresh();
}

async function checkHealth() {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    const j = await r.json();
    el.health.className = 'status-dot ' + (j.ok ? 'ok' : 'bad');
    el.health.dataset.tip = j.ok ? `服务正常 · pid ${j.pid} · 运行 ${Math.floor(j.uptime)}s` : '服务异常';
  } catch (_) {
    el.health.className = 'status-dot bad';
    el.health.dataset.tip = '无法连接服务';
  }
  if (currentView !== 'dashboard' && window.ChatsLive) window.ChatsLive.refresh();
}

function attachMomentum(node) {
  if (!node || node.dataset.momentumAttached === '1') return;
  node.dataset.momentumAttached = '1';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let target = node.scrollTop;
  let raf = null;
  let animating = false;
  let programmaticScroll = false;
  let lastProgrammaticTop = node.scrollTop;

  function stopMomentum() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    animating = false;
    target = node.scrollTop;
  }

  function step() {
    const cur = node.scrollTop;
    const diff = target - cur;
    if (Math.abs(diff) < 0.5) { node.scrollTop = target; animating = false; raf = null; return; }
    programmaticScroll = true;
    node.scrollTop = cur + diff * 0.18;
    lastProgrammaticTop = node.scrollTop;
    requestAnimationFrame(() => { programmaticScroll = false; });
    raf = requestAnimationFrame(step);
  }

  node.addEventListener('wheel', (e) => {

    if (e.ctrlKey) return;
    const nested = e.target && e.target.closest && e.target.closest('.scroll-zone');
    if (nested && nested !== node && node.contains(nested)) return;
    const max = node.scrollHeight - node.clientHeight;
    if (max <= 0) return;
    e.preventDefault();
    target = Math.max(0, Math.min(max, target + e.deltaY));
    if (!animating) { animating = true; target = Math.max(0, Math.min(max, node.scrollTop + e.deltaY)); raf = requestAnimationFrame(step); }
  }, { passive: false });

  node.addEventListener('scroll', () => {
    if (!animating) {
      target = node.scrollTop;
      return;
    }
    if (programmaticScroll || Math.abs(node.scrollTop - lastProgrammaticTop) < 0.5) return;
    if (Math.abs(node.scrollTop - target) > 1) stopMomentum();
  }, { passive: true });
  node.addEventListener('pointerdown', stopMomentum, { passive: true });
  node.addEventListener('keydown', stopMomentum);
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.copy-btn');
  if (btn && btn.dataset.copy) {
    const node = document.getElementById(btn.dataset.copy);
    if (node) copyText(node.textContent);
  }
});
if (el.fullBack) el.fullBack.addEventListener('click', () => setFullPreview(false));

let searchT = null;
el.search.addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(applySearch, 120); });
el.refresh.addEventListener('click', loadConversations);

attachMomentum(el.list);
attachMomentum(el.preview);
attachMomentum(document.getElementById('page-dashboard'));
attachMomentum(document.getElementById('page-usage'));
attachMomentum(document.getElementById('page-custom'));

document.addEventListener('mouseover', (e) => {
  const zone = e.target && e.target.closest && e.target.closest('.scroll-zone');
  if (zone) attachMomentum(zone);
}, { passive: true });

window.ChatsApp = window.ChatsApp || {};
Object.assign(window.ChatsApp, { esc, fullTime, relTime, folderName, toast, setFullPreview, getProfile, resolveConversationKey, isUsagePanelVisible, applyUsagePanelPref, setUsagePanelVisible, openConversationByKey(key) {
  const slash = key.indexOf('/');
  const c = allConversations.find((x) => x.project === key.slice(0, slash) && x.id === key.slice(slash + 1));
  if (c) { location.hash = '#/conv/' + key; }
} });

window.addEventListener('chats-provider-change', () => {
  profileCache = null;
  profileCachedAt = 0;
  allConversations = [];
  activeKey = null;
  resetTranscript();
  el.card.hidden = true;
  el.empty.style.display = 'flex';
  if (location.hash.indexOf('#/conv/') === 0) location.hash = '#/';
  loadAppPrefs().then(() => {
    route();
    loadConversations();
  });
  if (window.ChatsLive) window.ChatsLive.refresh();
});

initLiveUi();
loadAppPrefs().then(() => {
  route();
  loadConversations();
});
checkHealth();
setInterval(checkHealth, 10000);
