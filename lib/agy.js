'use strict';

// Gemini / Antigravity (AGY) provider.
// Reads local Antigravity data under ~/.gemini/{antigravity,antigravity-cli,antigravity-ide}.
// Read-only. Never calls Google or the local language server (no network, no CSRF tokens).

const fs = require('fs');
const os = require('os');
const path = require('path');
const analytics = require('./analytics');

const ID_RE = /^[A-Za-z0-9._-]+$/;
const BLOCK_CHAR_CAP = 20000;
const CUSTOM_PATH = path.join(__dirname, '..', 'data', 'agy-custom-pricing.json');
const CACHE_MULTS = { read: 0.1, write5m: 1.25, write1h: 2 };
const SOURCE_NAMES = ['antigravity', 'antigravity-cli', 'antigravity-ide'];
const GROUP_LABEL = {
  antigravity: 'Antigravity',
  'antigravity-cli': 'Antigravity CLI',
  'antigravity-ide': 'Antigravity IDE',
};
const LIVE_FRESH_MS = 30 * 60 * 1000;

// USD per 1M tokens. Estimates: override them in the settings page (custom pricing).
const BUILTIN = {
  'gemini-4-neon-high': { input: 2.5, output: 15, cacheRead: 0.25 },
  'gemini-4-hydrogen-high': { input: 1.25, output: 10, cacheRead: 0.125 },
  'gemini-4-hydrogen-tiered-high': { input: 1.25, output: 10, cacheRead: 0.125 },
  'gemini-3-pro': { input: 2.0, output: 12, cacheRead: 0.2 },
  'gemini-3-flash': { input: 0.5, output: 3.0, cacheRead: 0.05 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheRead: 0.125 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheRead: 0.03 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4, cacheRead: 0.01 },
};

let custom = { enabled: false, models: {}, version: 0, updatedAt: null, template: null, currency: '$', showUsagePanel: true };
let customVersion = 0;
const metaCache = new Map();
const usageCache = new Map();
const messageCache = new Map();
const summaryCache = new Map();
let sqliteMod;

// ---------- paths ----------

function geminiHome() {
  return path.resolve(process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini'));
}

function sessionsRoot() {
  return process.env.AGY_DATA_DIR ? path.resolve(process.env.AGY_DATA_DIR) : geminiHome();
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); }
  catch (_) { return false; }
}

function dataDirs() {
  if (process.env.AGY_DATA_DIR) {
    const dir = path.resolve(process.env.AGY_DATA_DIR);
    if (!isDir(dir)) return [];
    const base = path.basename(dir);
    return [{ name: ID_RE.test(base) ? base : 'antigravity', dir }];
  }
  const home = geminiHome();
  const out = [];
  for (const name of SOURCE_NAMES) {
    const dir = path.join(home, name);
    if (isDir(dir)) out.push({ name, dir });
  }
  return out;
}

// ---------- small helpers ----------

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function clip(str) {
  if (typeof str !== 'string') return '';
  if (str.length <= BLOCK_CHAR_CAP) return str;
  return str.slice(0, BLOCK_CHAR_CAP) + `\n\n…[truncated ${str.length - BLOCK_CHAR_CAP} more characters]`;
}

function stringify(value) {
  try { return typeof value === 'string' ? value : JSON.stringify(value, null, 2); }
  catch (_) { return String(value); }
}

function readOptional(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (_) { return null; }
}

function fileStamp(file) {
  try {
    const stat = fs.statSync(file);
    return stat.mtimeMs + ':' + stat.size;
  } catch (_) {
    return 'missing';
  }
}

function fileSize(file) {
  try { return fs.statSync(file).size; }
  catch (_) { return 0; }
}

function cleanUserContent(raw) {
  const text = String(raw == null ? '' : raw);
  const hit = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  if (hit) return hit[1].trim();
  return text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim();
}

// "2026-11-26 14:34:05.2276022+00:00" -> ISO string (null for zero/invalid time)
function isoFromSql(value) {
  if (!value) return null;
  const m = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/);
  if (!m) return null;
  if (Number(m[1].slice(0, 4)) < 2000) return null;
  const iso = `${m[1]}T${m[2]}.${((m[3] || '') + '000').slice(0, 3)}${m[4] || 'Z'}`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function decodeWorkspace(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  let uris = [];
  if (s.startsWith('[')) {
    try { uris = JSON.parse(s); }
    catch (_) { uris = []; }
  } else {
    uris = [s];
  }
  const uri = (Array.isArray(uris) ? uris : []).find((item) => typeof item === 'string' && item);
  if (!uri) return null;
  let rest = uri.replace(/^file:\/\//i, '');
  try { rest = decodeURIComponent(rest); }
  catch (_) { /* keep raw */ }
  rest = rest.replace(/^\/([A-Za-z]:)/, '$1');
  if (/^[A-Za-z]:/.test(rest)) {
    rest = rest.charAt(0).toUpperCase() + rest.slice(1);
    rest = rest.replace(/\//g, '\\');
  }
  return rest || null;
}

function cwdLabel(value) {
  const parts = String(value || '').split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

function unescapePb(text) {
  return String(text)
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function annotationTitle(dir, id) {
  try {
    const text = fs.readFileSync(path.join(dir, 'annotations', id + '.pbtxt'), 'utf8');
    const m = text.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
    return m ? unescapePb(m[1]).trim() : null;
  } catch (_) {
    return null;
  }
}

// ---------- custom pricing (data/agy-custom-pricing.json) ----------

function loadCustom() {
  const parsed = readOptional(CUSTOM_PATH);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    custom = { enabled: false, models: {}, version: 0, updatedAt: null, template: null, currency: '$', showUsagePanel: true };
  } else {
    custom = {
      enabled: !!parsed.enabled,
      models: parsed.models && typeof parsed.models === 'object' && !Array.isArray(parsed.models) ? parsed.models : {},
      version: num(parsed.version) || Number(parsed.version) || 0,
      updatedAt: parsed.updatedAt || null,
      template: parsed.template && typeof parsed.template === 'object' ? parsed.template : null,
      currency: typeof parsed.currency === 'string' && parsed.currency.trim() ? parsed.currency.trim().slice(0, 8) : '$',
      showUsagePanel: parsed.showUsagePanel !== false,
    };
  }
  customVersion++;
}

function sanitizeModels(raw) {
  const models = {};
  const entries = Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  let count = 0;
  for (const [key, value] of entries) {
    if (count >= 500) break;
    const name = String(key).trim();
    if (name === '__proto__' || name === 'constructor' || name === 'prototype') continue;
    if (!/^[A-Za-z0-9._:/-]{1,128}$/.test(name)) continue;
    if (!value || typeof value !== 'object') continue;
    const entry = { input: num(value.input) || 0, output: num(value.output) || 0 };
    if (!(value.cacheRead == null || value.cacheRead === '')) entry.cacheRead = num(value.cacheRead) || 0;
    if (!(value.cacheWrite == null || value.cacheWrite === '')) entry.cacheWrite = num(value.cacheWrite) || 0;
    if (value.label && typeof value.label === 'string' && value.label.trim()) entry.label = value.label.trim().slice(0, 80);
    models[name] = entry;
    count++;
  }
  return models;
}

loadCustom();

function lookupFamily(map, model) {
  let cur = String(model || '');
  if (!cur) return null;
  for (let i = 0; i < 6; i++) {
    if (Object.prototype.hasOwnProperty.call(map, cur)) return map[cur];
    const next = cur.replace(/-(high|medium|low|xhigh|max|preview|tiered|\d{8})$/, '');
    if (next === cur) break;
    cur = next;
  }
  return null;
}

function builtinRate(model) {
  return lookupFamily(BUILTIN, model);
}

function customRow(model) {
  if (!custom.enabled) return null;
  return lookupFamily(custom.models, model);
}

function effectiveRate(model) {
  const row = customRow(model);
  if (row) {
    const input = Number(row.input) || 0;
    const output = Number(row.output) || 0;
    return {
      input,
      output,
      cacheRead: row.cacheRead == null ? input * CACHE_MULTS.read : Number(row.cacheRead) || 0,
      cacheWrite: row.cacheWrite == null ? input * CACHE_MULTS.write5m : Number(row.cacheWrite) || 0,
    };
  }
  const b = builtinRate(model);
  if (b) {
    return {
      input: b.input,
      output: b.output,
      cacheRead: b.cacheRead == null ? b.input * CACHE_MULTS.read : b.cacheRead,
      cacheWrite: b.input * CACHE_MULTS.write5m,
    };
  }
  return null;
}

function breakdownFor(model, agg) {
  const r = effectiveRate(model);
  if (!r) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, priced: false };
  const input = (agg.input || 0) * r.input / 1e6;
  const output = (agg.output || 0) * r.output / 1e6;
  const cacheRead = (agg.cacheRead || 0) * r.cacheRead / 1e6;
  const cacheWrite = (agg.cacheCreate || 0) * r.cacheWrite / 1e6;
  return { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite, priced: true };
}

function costOf(model, usage) {
  return breakdownFor(model, usage).total;
}

// ---------- SQLite conversation summaries ----------

function getSqlite() {
  if (sqliteMod !== undefined) return sqliteMod;
  try { sqliteMod = require('node:sqlite'); }
  catch (_) { sqliteMod = null; }
  return sqliteMod;
}

function readSummaries(src) {
  const dbPath = path.join(src.dir, 'conversation_summaries.db');
  const stamp = fileStamp(dbPath) + '|' + fileStamp(dbPath + '-wal');
  const hit = summaryCache.get(dbPath);
  if (hit && hit.stamp === stamp) return hit.map;
  const map = new Map();
  const sqlite = getSqlite();
  if (sqlite && fs.existsSync(dbPath)) {
    let db = null;
    try {
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
      const rows = db.prepare('SELECT * FROM conversation_summaries').all();
      for (const row of rows) {
        if (!row || typeof row.conversation_id !== 'string') continue;
        map.set(row.conversation_id, {
          title: typeof row.title === 'string' ? row.title : '',
          preview: typeof row.preview === 'string' ? row.preview : '',
          stepCount: Number(row.step_count) || 0,
          lastModified: isoFromSql(row.last_modified_time),
          lastUserInput: isoFromSql(row.last_user_input_time),
          workspaceUris: typeof row.workspace_uris === 'string' ? row.workspace_uris : '',
          status: typeof row.status === 'string' ? row.status : '',
          parent: typeof row.parent_conversation_id === 'string' ? row.parent_conversation_id : '',
          notFullyIdle: Number(row.not_fully_idle) === 1,
          killed: Number(row.killed) === 1,
          appDataDir: typeof row.app_data_dir === 'string' ? row.app_data_dir : '',
        });
      }
    } catch (_) {
      // locked / unreadable: fall back to empty map (titles come from annotations / first prompt)
    } finally {
      if (db) { try { db.close(); } catch (_) { /* ignore */ } }
    }
  }
  summaryCache.set(dbPath, { stamp, map });
  return map;
}

function summariesStamp() {
  return dataDirs().map((src) => {
    const dbPath = path.join(src.dir, 'conversation_summaries.db');
    return fileStamp(dbPath) + '|' + fileStamp(dbPath + '-wal');
  }).join(';');
}

function summaryFor(entry) {
  const own = readSummaries(entry.source).get(entry.id);
  if (own && (!own.appDataDir || own.appDataDir === entry.source.name)) return own;
  for (const src of dataDirs()) {
    if (src.name === entry.source.name) continue;
    const other = readSummaries(src).get(entry.id);
    if (other) return other;
  }
  return own || null;
}

// ---------- session discovery ----------

function transcriptFiles(dir) {
  const logs = path.join(dir, '.system_generated', 'logs');
  const fast = path.join(logs, 'transcript.jsonl');
  const full = path.join(logs, 'transcript_full.jsonl');
  const hasFast = fs.existsSync(fast);
  const hasFull = fs.existsSync(full);
  if (!hasFast && !hasFull) return null;
  return { fast: hasFast ? fast : full, full: hasFull ? full : fast, hasFast, hasFull };
}

function walkSessions() {
  const byId = new Map();
  for (const src of dataDirs()) {
    const brain = path.join(src.dir, 'brain');
    let kids = [];
    try { kids = fs.readdirSync(brain, { withFileTypes: true }); }
    catch (_) { continue; }
    for (const kid of kids) {
      if (!kid.isDirectory() || !ID_RE.test(kid.name) || kid.name.includes('..')) continue;
      const dir = path.join(brain, kid.name);
      const files = transcriptFiles(dir);
      if (!files) continue;
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(files.fast).mtimeMs; }
      catch (_) { continue; }
      const entry = { dir, id: kid.name, project: src.name, source: src, files, mtimeMs };
      const prev = byId.get(entry.id);
      if (!prev || entry.mtimeMs > prev.mtimeMs) byId.set(entry.id, entry);
    }
  }
  return [...byId.values()];
}

function resolveEntry(project, id) {
  if (typeof project !== 'string' || typeof id !== 'string') return null;
  if (!ID_RE.test(project) || !ID_RE.test(id) || project.includes('..') || id.includes('..')) return null;
  const src = dataDirs().find((item) => item.name === project);
  if (!src) return null;
  const brain = path.resolve(src.dir, 'brain');
  const dir = path.resolve(brain, id);
  const rel = path.relative(brain, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const files = transcriptFiles(dir);
  if (!files) return null;
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(files.fast).mtimeMs; }
  catch (_) { return null; }
  return { dir, id, project, source: src, files, mtimeMs };
}

// ---------- transcript parsing ----------

function eachRecord(file, fn) {
  const raw = fs.readFileSync(file, 'utf8').split('\n');
  for (const line of raw) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); }
    catch (_) { continue; }
    if (rec && typeof rec === 'object') fn(rec);
  }
}

function scanTranscript(entry) {
  const file = entry.files.fast;
  const stamp = fileStamp(file) + '|' + customVersion;
  const hit = usageCache.get(entry.dir);
  if (hit && hit.stamp === stamp) return hit.data;
  const events = [];
  const models = new Set();
  let firstPrompt = null;
  let firstTs = null;
  let lastTs = null;
  let sessionTs = null;
  let userCount = 0;
  let assistantCount = 0;
  let peakContext = 0;
  let prevTs = null;
  let respSum = 0;
  let respCount = 0;

  eachRecord(file, (rec) => {
    const ts = typeof rec.created_at === 'string' ? rec.created_at : null;
    if (ts) {
      if (!firstTs) firstTs = ts;
      lastTs = ts;
    }
    if (rec.type === 'USER_INPUT') {
      userCount++;
      if (ts && !sessionTs) sessionTs = ts;
      if (!firstPrompt) {
        const text = cleanUserContent(rec.content);
        if (text) firstPrompt = text;
      }
    } else if (rec.type === 'PLANNER_RESPONSE') {
      assistantCount++;
      if (ts && !sessionTs) sessionTs = ts;
      const input = num(rec.input_tokens);
      const output = num(rec.output_tokens);
      const cacheRead = num(rec.cache_read_tokens);
      const cacheCreate = num(rec.cache_creation_tokens);
      if (input + output + cacheRead + cacheCreate > 0) {
        const model = String(rec.model || 'unknown');
        models.add(model);
        const ev = {
          ts,
          tsMs: ts ? Date.parse(ts) : null,
          model,
          // AGY input_tokens is already the non-cached part: do NOT subtract cache_read_tokens.
          input,
          output,
          cacheRead,
          cacheCreate,
          cacheCreate5m: cacheCreate,
          cacheCreate1h: 0,
          requests: 1,
          cost: costOf(model, { input, output, cacheRead, cacheCreate }),
        };
        const ctx = input + cacheRead + cacheCreate;
        if (ctx > peakContext) peakContext = ctx;
        if (ts && prevTs) {
          const dt = (Date.parse(ts) - Date.parse(prevTs)) / 1000;
          if (dt > 0 && dt < 600) { ev.respSec = dt; respSum += dt; respCount++; }
        }
        events.push(ev);
      }
    }
    if (ts) prevTs = ts;
  });

  const data = {
    firstPrompt, firstTs, lastTs, sessionTs, userCount, assistantCount, peakContext,
    events, models: [...models], respSum, respCount,
  };
  usageCache.set(entry.dir, { stamp, data });
  return data;
}

function sessionMeta(entry) {
  const stamp = [
    fileStamp(entry.files.fast), fileStamp(entry.files.full),
    fileStamp(path.join(entry.dir, '..', '..', 'annotations', entry.id + '.pbtxt')),
    summariesStamp(), customVersion,
  ].join('|');
  const hit = metaCache.get(entry.dir);
  if (hit && hit.stamp === stamp) return hit.meta;

  const scan = scanTranscript(entry);
  const summary = summaryFor(entry);
  const annTitle = annotationTitle(entry.source.dir, entry.id);
  const cwdDecoded = summary ? decodeWorkspace(summary.workspaceUris) : null;
  const group = GROUP_LABEL[entry.source.name] || 'Antigravity';
  let title = null;
  let titleSource = 'id';
  if (summary && summary.title && summary.title.trim()) { title = summary.title.trim(); titleSource = 'ai'; }
  else if (annTitle) { title = annTitle; titleSource = 'ai'; }
  else if (scan.firstPrompt) { title = scan.firstPrompt.slice(0, 80); titleSource = 'prompt'; }
  else title = entry.id;
  const previewSrc = scan.firstPrompt || (summary && summary.preview) || '';
  const primaryModel = scan.models[0] || null;

  const meta = {
    id: entry.id,
    project: entry.project,
    cwd: cwdDecoded || group,
    hasWorkspace: !!cwdDecoded,
    title,
    titleSource,
    preview: String(previewSrc).slice(0, 200),
    version: null,
    gitBranch: null,
    userCount: scan.userCount,
    assistantCount: scan.assistantCount,
    messageCount: scan.userCount + scan.assistantCount,
    createdAt: scan.firstTs || (summary && summary.lastUserInput) || null,
    updatedAt: scan.lastTs || (summary && summary.lastModified) || new Date(entry.mtimeMs).toISOString(),
    mtimeMs: entry.mtimeMs,
    sizeBytes: (entry.files.hasFast ? fileSize(entry.files.fast) : 0) +
      (entry.files.hasFull && entry.files.full !== entry.files.fast ? fileSize(entry.files.full) : 0),
    model: primaryModel,
  };
  metaCache.set(entry.dir, { stamp, meta });
  return meta;
}

function listConversations() {
  const out = [];
  for (const entry of walkSessions()) {
    try { out.push(sessionMeta(entry)); }
    catch (_) { /* skip unreadable */ }
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

function loadMessages(entry) {
  const file = entry.files.full;
  const stamp = fileStamp(file);
  const hit = messageCache.get(file);
  if (hit && hit.stamp === stamp) return hit.messages;
  const messages = [];
  eachRecord(file, (rec) => {
    const ts = typeof rec.created_at === 'string' ? rec.created_at : null;
    if (rec.type === 'USER_INPUT') {
      const text = cleanUserContent(rec.content);
      if (!text) return;
      messages.push({ role: 'user', timestamp: ts, model: null, blocks: [{ kind: 'text', text: clip(text) }] });
    } else if (rec.type === 'PLANNER_RESPONSE') {
      const blocks = [];
      if (typeof rec.thinking === 'string' && rec.thinking.trim()) blocks.push({ kind: 'thinking', text: clip(rec.thinking) });
      if (typeof rec.content === 'string' && rec.content.trim()) blocks.push({ kind: 'text', text: clip(rec.content) });
      for (const call of Array.isArray(rec.tool_calls) ? rec.tool_calls : []) {
        if (!call || typeof call !== 'object') continue;
        blocks.push({ kind: 'tool_use', name: String(call.name || 'tool'), input: call.args, text: clip(stringify(call.args || {})) });
      }
      if (!blocks.length) return;
      messages.push({ role: 'assistant', timestamp: ts, model: rec.model ? String(rec.model) : null, blocks });
    } else if (rec.type === 'GENERIC' && rec.source === 'MODEL') {
      const text = clip(String(rec.content || rec.error || ''));
      if (!text) return;
      messages.push({
        role: 'tool', timestamp: ts, model: null,
        blocks: [{ kind: 'tool_result', isError: rec.status === 'ERROR' || !!rec.error, text, images: [] }],
      });
    } else if (rec.type === 'ERROR_MESSAGE') {
      const text = clip(stringify(rec.error || rec.content || ''));
      if (!text) return;
      messages.push({ role: 'tool', timestamp: ts, model: null, blocks: [{ kind: 'tool_result', isError: true, text, images: [] }] });
    }
  });
  messageCache.set(file, { stamp, messages });
  return messages;
}

function resumeCommand(cwd, id, hasWorkspace) {
  if (!hasWorkspace) return `agy --resume ${id}`;
  const safeCwd = String(cwd || '').replace(/'/g, "''");
  return `cd '${safeCwd}'; agy --resume ${id}`;
}

function loadConversation(project, id) {
  const entry = resolveEntry(project, id);
  if (!entry) return null;
  const meta = sessionMeta(entry);
  const messages = loadMessages(entry);
  return {
    id: meta.id,
    project: meta.project,
    cwd: meta.cwd,
    title: meta.title,
    version: meta.version,
    gitBranch: meta.gitBranch,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    messageCount: messages.length,
    resumeCommand: resumeCommand(meta.cwd, meta.id, meta.hasWorkspace),
    messages,
  };
}

// ---------- analytics ----------

function parseUsage(entry, meta) {
  const scan = scanTranscript(entry);
  return {
    project: entry.project,
    id: meta.id,
    cwd: meta.cwd,
    title: meta.title,
    firstTs: meta.createdAt,
    lastTs: meta.updatedAt,
    sessionTs: scan.sessionTs || meta.createdAt,
    messageCount: meta.messageCount,
    peakContext: scan.peakContext,
    models: scan.models,
    events: scan.events,
    respSum: scan.respSum,
    respCount: scan.respCount,
  };
}

function analyticsSource() {
  const parsed = [];
  let diskBytes = 0;
  for (const entry of walkSessions()) {
    try {
      const meta = sessionMeta(entry);
      diskBytes += meta.sizeBytes || 0;
      parsed.push(parseUsage(entry, meta));
    } catch (_) { /* skip */ }
  }
  return {
    parsed,
    diskBytes,
    projectsDir: sessionsRoot(),
    dynamicModels: true,
    priced: (model) => !!(builtinRate(model) || customRow(model)),
  };
}

function conversationCost(project, id) {
  const entry = resolveEntry(project, id);
  if (!entry) return null;
  const meta = sessionMeta(entry);
  const parsed = parseUsage(entry, meta);
  const agg = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, tokens: 0, cost: 0, requests: 0 };
  for (const ev of parsed.events) {
    agg.input += ev.input;
    agg.output += ev.output;
    agg.cacheRead += ev.cacheRead;
    agg.cacheCreate += ev.cacheCreate;
    agg.tokens += ev.input + ev.output + ev.cacheRead + ev.cacheCreate;
    agg.cost += ev.cost;
    agg.requests += ev.requests || 1;
  }
  const model = parsed.models[0] || 'unknown';
  const row = customRow(model);
  return {
    project,
    id,
    cwd: parsed.cwd,
    title: parsed.title,
    model,
    label: row && row.label ? row.label : null,
    models: parsed.models,
    createdAt: parsed.firstTs,
    updatedAt: parsed.lastTs,
    peakContext: parsed.peakContext,
    tokens: { input: agg.input, output: agg.output, cacheRead: agg.cacheRead, cacheWrite: agg.cacheCreate, total: agg.tokens },
    requests: agg.requests,
    avgResponseSec: parsed.respCount ? parsed.respSum / parsed.respCount : 0,
    cost: agg.cost,
    costBreakdown: breakdownFor(model, agg),
  };
}

function globalStats(opts) {
  const stats = analytics.globalStats(opts, analyticsSource());
  stats.currency = custom.currency || '$';
  return stats;
}

function usageInsights(opts) {
  return analytics.usageInsights(opts, analyticsSource());
}

function weeklyModelUsage() {
  return analytics.weeklyModelUsage(analyticsSource());
}

function modelInventory() {
  return analytics.modelInventory(analyticsSource());
}

// ---------- pricing view / save ----------

function pricingView() {
  return {
    enabled: custom.enabled,
    updatedAt: custom.updatedAt || null,
    version: customVersion,
    currency: custom.currency || '$',
    showUsagePanel: custom.showUsagePanel !== false,
    multipliers: { read: CACHE_MULTS.read, write5m: CACHE_MULTS.write5m, write1h: CACHE_MULTS.write1h, cacheRead: CACHE_MULTS.read },
    builtin: Object.entries(BUILTIN).map(([model, price]) => ({ model, input: price.input, output: price.output, cacheRead: price.cacheRead })),
    custom: custom.models,
    template: custom.template,
    hasTemplate: !!custom.template,
    inventory: modelInventory(),
  };
}

function savePricing(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid body');
  const enabled = !!input.enabled;
  const models = sanitizeModels(input.models);
  const currency = input.currency != null ? String(input.currency).trim().slice(0, 8) || '$' : (custom.currency || '$');
  const showUsagePanel = input.showUsagePanel == null ? custom.showUsagePanel !== false : input.showUsagePanel !== false;
  let template = custom.template ? { enabled: !!custom.template.enabled, models: custom.template.models || {} } : null;
  if (input.saveAsTemplate === true) template = { enabled, models };
  else if (input.template === null) template = null;
  else if (input.template && typeof input.template === 'object' && !Array.isArray(input.template)) {
    template = { enabled: !!input.template.enabled, models: sanitizeModels(input.template.models) };
  }
  const out = {
    version: (Number(custom.version) || 0) + 1,
    updatedAt: new Date().toISOString(),
    enabled,
    models,
    template,
    currency,
    showUsagePanel,
  };
  fs.mkdirSync(path.dirname(CUSTOM_PATH), { recursive: true });
  fs.writeFileSync(CUSTOM_PATH, JSON.stringify(out, null, 2), 'utf8');
  loadCustom();
  usageCache.clear();
  metaCache.clear();
  return pricingView();
}

function currency() {
  return custom.currency || '$';
}

function usageStats() {
  return {
    generatedAt: new Date().toISOString(),
    account: {},
    source: 'error',
    reason: '本机没有 Gemini / AGY 官方额度文件，下面仍是本地会话统计',
    session: null,
    weekly: null,
    weeklyByModel: null,
    spend: null,
    extraUsage: {
      isEnabled: false,
      utilization: null,
      usedCredits: null,
      monthlyLimit: null,
      currency: null,
      disabledReason: null,
      exponent: 2,
      accumulated: { currency: 'USD', exponent: 2, currentCredits: 0, archivedCredits: 0, totalCredits: 0, currentAmount: 0, archivedAmount: 0, totalAmount: 0, periods: 0, firstSeenAt: null, updatedAt: null },
    },
  };
}

// ---------- live sessions / profile (privacy-safe) ----------

function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && error.code === 'EPERM') return true;
    return false;
  }
}

// Only a sanitized version string is taken from daemon hub files. pid / ports / csrfToken are never exposed.
function agyVersion() {
  for (const src of dataDirs()) {
    const dir = path.join(src.dir, 'daemon');
    let names = [];
    try { names = fs.readdirSync(dir); }
    catch (_) { continue; }
    for (const name of names) {
      if (!/^hub_\d+\.json$/.test(name)) continue;
      const hub = readOptional(path.join(dir, name));
      if (!hub || typeof hub !== 'object') continue;
      if (!pidAlive(Number(hub.pid))) continue;
      const v = typeof hub.lsVersion === 'string' ? hub.lsVersion.trim() : '';
      if (v && /^[\w.+\- ]{1,40}$/.test(v)) return v;
    }
  }
  return null;
}

async function getLive(options) {
  const empty = {
    source: 'local', available: true, reason: null, generatedAt: new Date().toISOString(),
    pollAfterMs: 4000, version: null, count: 0,
    counts: { running: 0, busy: 0, idle: 0, unknown: 0, invalid: 0, dead: 0 }, sessions: [],
  };
  if (options && options.enabled === false) return Object.assign(empty, { available: false, reason: 'disabled' });
  empty.version = agyVersion();
  const sessions = [];
  const seen = new Set();
  const known = new Map(walkSessions().map((entry) => [entry.id, entry]));
  const now = Date.now();
  for (const src of dataDirs()) {
    for (const [id, row] of readSummaries(src)) {
      if (seen.has(id)) continue;
      if (row.appDataDir && row.appDataDir !== src.name) continue;
      if (row.killed) continue;
      if (!(row.status === 'CASCADE_RUN_STATUS_RUNNING' || row.notFullyIdle)) continue;
      const entry = known.get(id);
      if (!entry || !ID_RE.test(id)) continue;
      const updatedAt = row.lastModified;
      const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
      if (!Number.isFinite(updatedMs) || now - updatedMs > LIVE_FRESH_MS) continue;
      seen.add(id);
      const meta = sessionMeta(entry);
      const startedAt = row.lastUserInput || updatedAt;
      const startedMs = startedAt ? Date.parse(startedAt) : now;
      empty.counts.busy++;
      empty.counts.running++;
      sessions.push({
        sessionId: id,
        name: meta.title,
        cwdLabel: meta.hasWorkspace ? cwdLabel(meta.cwd) : null,
        status: 'busy',
        version: empty.version,
        startedAt,
        updatedAt,
        runtimeMs: Math.max(0, now - (Number.isFinite(startedMs) ? startedMs : now)),
      });
    }
  }
  empty.count = sessions.length;
  empty.sessions = sessions;
  return empty;
}

function getProfile(options) {
  if (options && options.enabled === false) {
    return { source: 'local', available: false, reason: 'disabled', generatedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false, privacy: { canRevealIdentity: false }, identity: null, companion: null, usage: null };
  }
  const sessions = listConversations();
  let first = null;
  for (const session of sessions) {
    if (session.createdAt && (!first || session.createdAt < first)) first = session.createdAt;
  }
  const firstDate = first ? new Date(first) : null;
  let days = 0;
  if (firstDate && !isNaN(firstDate)) {
    const start = new Date(firstDate.getFullYear(), firstDate.getMonth(), firstDate.getDate()).getTime();
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    days = Math.max(0, Math.floor((today - start) / 86400000) + 1);
  }
  return {
    source: 'local',
    available: true,
    reason: null,
    generatedAt: new Date().toISOString(),
    sourceUpdatedAt: null,
    stale: false,
    privacy: { canRevealIdentity: false },
    identity: {
      displayName: 'Gemini (AGY)',
      email: { masked: null, value: null },
      organization: { masked: null, value: null },
      seatTier: 'Antigravity',
      billingType: null,
      subscriptionCreatedAt: null,
    },
    companion: { firstTokenAt: first, days, startupCount: sessions.length },
    usage: { extraUsageDisabledReason: null, organizationRateLimitTier: null, userRateLimitTier: null },
  };
}

module.exports = {
  listConversations,
  loadConversation,
  conversationCost,
  globalStats,
  usageInsights,
  weeklyModelUsage,
  modelInventory,
  pricingView,
  savePricing,
  currency,
  usageStats,
  getLive,
  getProfile,
  sessionsRoot,
};
