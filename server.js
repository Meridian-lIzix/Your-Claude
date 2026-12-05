'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const analytics = require('./lib/analytics');
const usage = require('./lib/usage');
const profile = require('./lib/profile');
const live = require('./lib/live');
const extraLedger = require('./lib/extra-usage');
const { normalizeModel } = require('./lib/pricing');
const pricing = require('./lib/pricing');
const grok = require('./lib/grok');
const agy = require('./lib/agy');
const { PROJECTS_DIR } = require('./lib/paths');

const ROOT = __dirname;
let cfg = { host: '127.0.0.1', port: 8788 };
try {
  cfg = Object.assign(cfg, JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')));
} catch (_) {  }

const HOST = process.env.CHATS_HOST || cfg.host;
const PORT = parseInt(process.env.CHATS_PORT || cfg.port, 10);
const PUBLIC_DIR = path.join(ROOT, 'public');

const BLOCK_CHAR_CAP = 20000;

const USAGE_LIMITS = cfg.usageLimits || {};
const LOCAL_DATA = cfg.localData || {};

function isLoopback(value) {
  const address = String(value || '').toLowerCase();
  return address === '127.0.0.1' || address === '::1' || address === 'localhost' || address === '::ffff:127.0.0.1';
}

function canRevealIdentity(req) {
  return LOCAL_DATA.revealIdentity === true && isLoopback(HOST) && isLoopback(req.socket && req.socket.remoteAddress);
}

function desktopDir() {
  const home = os.homedir();
  const candidates = [
    process.env.CHATS_RECEIPT_DIR,
    path.join(home, 'Desktop'),
    path.join(home, 'OneDrive', 'Desktop'),
    path.join(home, 'OneDrive', '桌面'),
    path.join(home, '桌面'),
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.statSync(c).isDirectory()) return c; } catch (_) {} }
  return home;
}

function readJsonBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

const ID_RE = /^[A-Za-z0-9._-]+$/;

function safeName(name) {
  return typeof name === 'string' && ID_RE.test(name) && !name.includes('..');
}

function clip(str) {
  if (typeof str !== 'string') return str;
  if (str.length <= BLOCK_CHAR_CAP) return str;
  return str.slice(0, BLOCK_CHAR_CAP) +
    `\n\n…[truncated ${str.length - BLOCK_CHAR_CAP} more characters]`;
}

function readLines(file) {

  return fs.readFileSync(file, 'utf8').split('\n');
}

function resumeCommand(cwd, id) {
  const safeCwd = String(cwd || '').replace(/'/g, "''");
  return `cd '${safeCwd}'; claude --resume ${id}`;
}

function normalizeBlock(b) {
  if (typeof b === 'string') return { kind: 'text', text: clip(b) };
  if (!b || typeof b !== 'object') return null;
  switch (b.type) {
    case 'text':
      return { kind: 'text', text: clip(b.text || '') };
    case 'thinking':
      return { kind: 'thinking', text: clip(b.thinking || '') };
    case 'tool_use':
      return {
        kind: 'tool_use',
        name: b.name || 'tool',
        input: b.input,
        text: clip(safeStringify(b.input)),
      };
    case 'tool_result': {
      const parts = [];
      const images = [];
      const c = b.content;
      if (typeof c === 'string') {
        parts.push(c);
      } else if (Array.isArray(c)) {
        for (const sub of c) {
          if (typeof sub === 'string') parts.push(sub);
          else if (sub && sub.type === 'text') parts.push(sub.text || '');
          else if (sub && sub.type === 'image' && sub.source) images.push(normImage(sub.source));
        }
      }
      return {
        kind: 'tool_result',
        isError: !!b.is_error,
        text: clip(parts.join('\n')),
        images: images.filter(Boolean),
      };
    }
    case 'image':
      return { kind: 'image', image: normImage(b.source) };
    default:
      return { kind: 'text', text: clip(safeStringify(b)) };
  }
}

function normImage(source) {
  if (!source) return null;
  if (source.type === 'base64' && source.data) {
    return { dataUrl: `data:${source.media_type || 'image/png'};base64,${source.data}` };
  }
  if (source.type === 'url' && source.url) return { url: source.url };
  return null;
}

function safeStringify(v) {
  try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); }
  catch (_) { return String(v); }
}

function recordToMessage(rec) {
  const msg = rec.message;
  if (!msg) return null;
  const content = msg.content;
  let blocks = [];
  if (typeof content === 'string') {
    blocks = [{ kind: 'text', text: clip(content) }];
  } else if (Array.isArray(content)) {
    blocks = content.map(normalizeBlock).filter(Boolean);
  }
  if (!blocks.length) return null;

  let role = rec.type;
  if (role === 'user') {
    const hasText = blocks.some((b) => b.kind === 'text' || b.kind === 'image');
    const hasToolResult = blocks.some((b) => b.kind === 'tool_result');
    if (!hasText && hasToolResult) role = 'tool';
  }
  return { role, timestamp: rec.timestamp || null, model: msg.model ? normalizeModel(msg.model) : null, blocks };
}

const metaCache = new Map();

function scanMeta(file, project) {
  const stat = fs.statSync(file);
  const cached = metaCache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.meta;
  }
  const id = path.basename(file, '.jsonl');
  let title = null;
  let firstPrompt = null;
  let cwd = null;
  let version = null;
  let gitBranch = null;
  let firstTs = null;
  let lastTs = null;
  let userCount = 0;
  let assistantCount = 0;

  for (const line of readLines(file)) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); } catch (_) { continue; }
    const t = rec.type;
    if (t === 'ai-title' && rec.aiTitle) title = rec.aiTitle;
    if (rec.cwd && !cwd) cwd = rec.cwd;
    if (rec.version && !version) version = rec.version;
    if (rec.gitBranch && !gitBranch) gitBranch = rec.gitBranch;
    if (rec.timestamp) {
      if (!firstTs) firstTs = rec.timestamp;
      lastTs = rec.timestamp;
    }
    if (t === 'user') {
      userCount++;
      if (!firstPrompt) {
        const c = rec.message && rec.message.content;
        if (typeof c === 'string' && c.trim()) firstPrompt = c.trim();
        else if (Array.isArray(c)) {
          const tb = c.find((b) => b && b.type === 'text' && b.text);
          if (tb) firstPrompt = tb.text.trim();
        }
      }
    } else if (t === 'assistant') {
      assistantCount++;
    }
  }

  const meta = {
    id,
    project,
    cwd: cwd || decodeProject(project),
    title: title || (firstPrompt ? firstPrompt.slice(0, 80) : id),
    titleSource: title ? 'ai' : (firstPrompt ? 'prompt' : 'id'),
    preview: firstPrompt ? firstPrompt.slice(0, 200) : '',
    version,
    gitBranch,
    userCount,
    assistantCount,
    messageCount: userCount + assistantCount,
    createdAt: firstTs,
    updatedAt: lastTs || new Date(stat.mtimeMs).toISOString(),
    mtimeMs: stat.mtimeMs,
    sizeBytes: stat.size,
  };
  metaCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, meta });
  return meta;
}

function decodeProject(project) {

  let s = project.replace(/^([A-Za-z])--/, '$1:\\');
  s = s.replace(/-/g, '\\');
  return s;
}

function listConversations() {
  let projects = [];
  try { projects = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }); }
  catch (_) { return []; }

  const out = [];
  for (const ent of projects) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(PROJECTS_DIR, ent.name);
    let files = [];
    try { files = fs.readdirSync(dir); } catch (_) { continue; }
    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue;
      try { out.push(scanMeta(path.join(dir, f), ent.name)); }
      catch (_) {  }
    }
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

function loadConversation(project, id) {
  const file = path.join(PROJECTS_DIR, project, id + '.jsonl');
  if (!fs.existsSync(file)) return null;
  const meta = scanMeta(file, project);
  const messages = [];
  for (const line of readLines(file)) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); } catch (_) { continue; }
    if (rec.type !== 'user' && rec.type !== 'assistant') continue;
    if (rec.isSidechain) continue;
    const m = recordToMessage(rec);
    if (m) messages.push(m);
  }
  return {
    id,
    project,
    cwd: meta.cwd,
    title: meta.title,
    version: meta.version,
    gitBranch: meta.gitBranch,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    messageCount: messages.length,
    resumeCommand: resumeCommand(meta.cwd, id),
    messages,
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// Non-Claude providers (grok / agy) share one interface; Claude uses the built-in modules.
function altProvider(u) {
  const name = String(u.searchParams.get('provider') || '').toLowerCase();
  if (name === 'grok') return grok;
  if (name === 'agy' || name === 'gemini') return agy;
  return null;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, `http://${req.headers.host}`); }
  catch (_) { res.writeHead(400); res.end('bad request'); return; }
  const p = u.pathname;
  const alt = altProvider(u);

  try {
    if (p === '/api/profile') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'use GET' });
      const profileOptions = {
        enabled: LOCAL_DATA.enabled !== false,
        revealIdentity: canRevealIdentity(req),
      };
      return sendJson(res, 200, alt ? alt.getProfile(profileOptions) : profile.getProfile(profileOptions));
    }
    if (p === '/api/live') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'use GET' });
      const liveOptions = { enabled: LOCAL_DATA.enabled !== false };
      return sendJson(res, 200, alt ? await alt.getLive(liveOptions) : await live.getLive(liveOptions));
    }
    if (p === '/api/health') {
      return sendJson(res, 200, { ok: true, uptime: process.uptime(), pid: process.pid, projectsDir: PROJECTS_DIR, providers: ['claude', 'grok', 'agy'] });
    }
    if (p === '/api/conversations') {
      if (alt) return sendJson(res, 200, { conversations: alt.listConversations(), projectsDir: alt.sessionsRoot() });
      return sendJson(res, 200, { conversations: listConversations(), projectsDir: PROJECTS_DIR });
    }
    if (p === '/api/conversation') {
      const project = u.searchParams.get('project');
      const id = u.searchParams.get('id');
      if (!safeName(project) || !safeName(id)) return sendJson(res, 400, { error: 'invalid project or id' });
      const conv = alt ? alt.loadConversation(project, id) : loadConversation(project, id);
      if (!conv) return sendJson(res, 404, { error: 'not found' });
      return sendJson(res, 200, conv);
    }
    if (p === '/api/conversation-cost') {
      const project = u.searchParams.get('project');
      const id = u.searchParams.get('id');
      if (!safeName(project) || !safeName(id)) return sendJson(res, 400, { error: 'invalid project or id' });
      const c = alt ? alt.conversationCost(project, id) : analytics.conversationCost(project, id);
      if (!c) return sendJson(res, 404, { error: 'not found' });
      c.currency = alt ? alt.currency() : pricing.currency();
      return sendJson(res, 200, c);
    }
    if (p === '/api/stats') {
      const range = {
        rangeDays: u.searchParams.get('range'),
        from: u.searchParams.get('from'),
        to: u.searchParams.get('to'),
      };
      const stats = alt ? alt.globalStats(range) : analytics.globalStats(range);
      if (!alt) stats.currency = pricing.currency();
      stats.extraUsage = alt
        ? { currency: 'USD', exponent: 2, currentCredits: 0, archivedCredits: 0, totalCredits: 0, currentAmount: 0, archivedAmount: 0, totalAmount: 0, periods: 0, firstSeenAt: null, updatedAt: null }
        : extraLedger.summary();
      return sendJson(res, 200, stats);
    }
    if (p === '/api/usage-local') {
      const range = { range: u.searchParams.get('range') };
      return sendJson(res, 200, alt ? alt.usageInsights(range) : analytics.usageInsights(range));
    }
    if (p === '/api/usage') {
      if (alt) {
        const d = alt.usageStats();
        d.weeklyByModelLocal = alt.weeklyModelUsage();
        return sendJson(res, 200, d);
      }
      usage.usageStats(USAGE_LIMITS)
        .then((d) => {
          d.weeklyByModelLocal = analytics.weeklyModelUsage();
          sendJson(res, 200, d);
        })
        .catch((e) => sendJson(res, 500, { error: String((e && e.message) || e) }));
      return;
    }
    if (p === '/api/save-receipt') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'use POST' });
      readJsonBody(req).then((body) => {
        const dataUrl = String(body.dataUrl || '');
        const m = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
        if (!m) return sendJson(res, 400, { error: 'expected a png data URL' });
        let name = String(body.filename || 'ClaudeCode-Receipt.png').replace(/[^A-Za-z0-9._-]/g, '_');
        if (!name.toLowerCase().endsWith('.png')) name += '.png';
        const dir = desktopDir();
        const outPath = path.join(dir, name);
        fs.writeFile(outPath, Buffer.from(m[1], 'base64'), (err) => {
          if (err) return sendJson(res, 500, { error: String(err.message || err) });
          sendJson(res, 200, { ok: true, path: outPath, dir });
        });
      }).catch((e) => sendJson(res, 400, { error: String(e.message || e) }));
      return;
    }
    if (p === '/api/pricing' && req.method === 'GET') {
      if (alt) return sendJson(res, 200, alt.pricingView());
      const cc = pricing.getCustom();
      return sendJson(res, 200, {
        enabled: cc.enabled,
        updatedAt: cc.updatedAt || null,
        version: pricing.version(),
        currency: cc.currency || '$',
        showUsagePanel: cc.showUsagePanel !== false,
        multipliers: pricing.CACHE_MULTS,
        builtin: Object.entries(pricing.PRICES).map(([model, pr]) => ({ model, input: pr.input, output: pr.output })),
        custom: cc.models,
        template: cc.template,
        hasTemplate: cc.hasTemplate,
        inventory: analytics.modelInventory(),
      });
    }
    if (p === '/api/pricing') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'use POST' });
      if (alt) {
        readJsonBody(req).then((body) => {
          sendJson(res, 200, Object.assign({ ok: true }, alt.savePricing(body)));
        }).catch((e) => sendJson(res, 400, { error: String(e && e.message || e) }));
        return;
      }
      readJsonBody(req).then((body) => {
        pricing.saveCustom(body);
        const cc = pricing.getCustom();
        sendJson(res, 200, {
          ok: true,
          enabled: cc.enabled,
          updatedAt: cc.updatedAt || null,
          version: pricing.version(),
          currency: cc.currency || '$',
          showUsagePanel: cc.showUsagePanel !== false,
          multipliers: pricing.CACHE_MULTS,
          builtin: Object.entries(pricing.PRICES).map(([model, pr]) => ({ model, input: pr.input, output: pr.output })),
          custom: cc.models,
          template: cc.template,
          hasTemplate: cc.hasTemplate,
          inventory: analytics.modelInventory(),
        });
      }).catch((e) => sendJson(res, 400, { error: String(e && e.message || e) }));
      return;
    }
    return serveStatic(req, res, p);
  } catch (err) {
    sendJson(res, 500, { error: String(err && err.message || err) });
  }
});

server.on('error', (err) => {
  console.error('[server] fatal:', err && err.message || err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[server] Claude Chats visualizer on http://${HOST}:${PORT}`);
  console.log(`[server] reading sessions from ${PROJECTS_DIR}`);
});
