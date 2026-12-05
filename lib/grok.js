'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const analytics = require('./analytics');

const ID_RE = /^[A-Za-z0-9._-]+$/;
const BLOCK_CHAR_CAP = 20000;
const COST_TICKS_PER_USD = 1e10;
const CUSTOM_PATH = path.join(__dirname, '..', 'data', 'grok-custom-pricing.json');
const CACHE_MULTS = { read: 0.1, write5m: 1.25, write1h: 2 };

const BUILTIN = {
  'grok-4.7': { input: 2, output: 6, cacheRead: 0.5 },
};

let custom = { enabled: false, models: {}, version: 0, updatedAt: null, template: null, currency: '$', showUsagePanel: true };
let customVersion = 0;
const metaCache = new Map();
const usageCache = new Map();
const messageCache = new Map();

function grokHome() {
  return path.resolve(process.env.GROK_HOME || path.join(os.homedir(), '.grok'));
}

function sessionsRoot() {
  return path.resolve(process.env.GROK_SESSIONS_DIR || path.join(grokHome(), 'sessions'));
}

function projectKey(folder) {
  return Buffer.from(String(folder), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function folderFromKey(key) {
  if (!ID_RE.test(key)) return null;
  const b64 = key.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  let name = '';
  try { name = Buffer.from(b64 + pad, 'base64').toString('utf8'); }
  catch (_) { return null; }
  if (!name || name.includes('\0') || name === '.' || name === '..' || /[\\/]/.test(name)) return null;
  return name;
}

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

function decodeFolder(name) {
  try { return decodeURIComponent(name); }
  catch (_) { return name; }
}

function isoFrom(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  const date = new Date(n);
  return isNaN(date) ? null : date.toISOString();
}

function textOf(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(textOf).join('');
  if (typeof content.text === 'string') return content.text;
  if (content.content) return textOf(content.content);
  return '';
}

function toolName(update) {
  const tool = update && update._meta && update._meta['x.ai/tool'];
  const raw = update && update.rawInput && typeof update.rawInput === 'object' ? update.rawInput : {};
  return (tool && tool.name)
    || raw.tool_name
    || (raw.variant && raw.variant !== 'UseTool' && raw.variant !== 'SearchTool' ? raw.variant : null)
    || (update && update.title)
    || (update && update.kind)
    || 'tool';
}

function toolResultText(update) {
  const parts = [];
  if (update && Array.isArray(update.content)) {
    for (const item of update.content) parts.push(textOf(item));
  }
  const joined = parts.filter(Boolean).join('\n');
  if (joined) return joined;
  if (update && update.rawOutput != null) return stringify(update.rawOutput);
  return '';
}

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

function builtinRate(model) {
  const raw = String(model || '');
  if (BUILTIN[raw]) return BUILTIN[raw];
  const family = raw.replace(/-build$/, '').replace(/-\d{8}$/, '');
  return BUILTIN[family] || null;
}

function customRow(model) {
  if (!custom.enabled) return null;
  if (custom.models[model]) return custom.models[model];
  const family = String(model || '').replace(/-build$/, '').replace(/-\d{8}$/, '');
  return custom.models[family] || null;
}

function chooseCost(model, usage, recorded) {
  const row = customRow(model);
  if (row) {
    const input = Number(row.input) || 0;
    const output = Number(row.output) || 0;
    const cacheRead = row.cacheRead == null ? input * CACHE_MULTS.read : Number(row.cacheRead) || 0;
    const cacheWrite = row.cacheWrite == null ? input * CACHE_MULTS.write5m : Number(row.cacheWrite) || 0;
    return ((usage.input || 0) * input + (usage.output || 0) * output + (usage.cacheRead || 0) * cacheRead + (usage.cacheCreate || 0) * cacheWrite) / 1e6;
  }
  return recorded;
}

function walkSessions() {
  const root = sessionsRoot();
  const out = [];
  let groups = [];
  try { groups = fs.readdirSync(root, { withFileTypes: true }); }
  catch (_) { return out; }
  for (const group of groups) {
    if (!group.isDirectory()) continue;
    const groupDir = path.join(root, group.name);
    let kids = [];
    try { kids = fs.readdirSync(groupDir, { withFileTypes: true }); }
    catch (_) { continue; }
    for (const kid of kids) {
      if (!kid.isDirectory()) continue;
      const dir = path.join(groupDir, kid.name);
      if (!fs.existsSync(path.join(dir, 'summary.json'))) continue;
      out.push({ dir, folder: group.name, id: kid.name, project: projectKey(group.name) });
    }
  }
  return out;
}

function resolveEntry(project, id) {
  if (!ID_RE.test(project) || !ID_RE.test(id)) return null;
  const folder = folderFromKey(project);
  if (!folder) return null;
  const root = path.resolve(sessionsRoot());
  const dir = path.resolve(root, folder, id);
  const rel = path.relative(root, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  if (!fs.existsSync(path.join(dir, 'summary.json'))) return null;
  return { dir, folder, id, project };
}

function fileSize(file) {
  try { return fs.statSync(file).size; }
  catch (_) { return 0; }
}

function sessionMeta(entry) {
  const summaryPath = path.join(entry.dir, 'summary.json');
  const stat = fs.statSync(summaryPath);
  const hit = metaCache.get(entry.dir);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.meta;
  const summary = readOptional(summaryPath) || {};
  const info = summary.info || {};
  const signals = readOptional(path.join(entry.dir, 'signals.json')) || {};
  const title = summary.generated_title || summary.session_summary || entry.id;
  const preview = summary.last_turn_summary || summary.session_summary || '';
  const userCount = num(signals.userMessageCount);
  const assistantCount = num(signals.assistantMessageCount);
  const meta = {
    id: info.id || entry.id,
    project: entry.project,
    cwd: info.cwd || decodeFolder(entry.folder),
    title: String(title),
    titleSource: summary.generated_title ? 'ai' : 'summary',
    preview: String(preview).slice(0, 200),
    version: null,
    gitBranch: summary.head_branch || null,
    userCount,
    assistantCount,
    messageCount: userCount + assistantCount || num(summary.num_chat_messages),
    createdAt: summary.created_at || null,
    updatedAt: summary.updated_at || summary.last_active_at || new Date(stat.mtimeMs).toISOString(),
    mtimeMs: stat.mtimeMs,
    sizeBytes: stat.size + fileSize(path.join(entry.dir, 'usage.json')) + fileSize(path.join(entry.dir, 'updates.jsonl')) + fileSize(path.join(entry.dir, 'chat_history.jsonl')),
    model: summary.current_model_id || signals.primaryModelId || null,
  };
  metaCache.set(entry.dir, { mtimeMs: stat.mtimeMs, size: stat.size, meta });
  return meta;
}

function listConversations() {
  const out = [];
  for (const entry of walkSessions()) {
    try { out.push(sessionMeta(entry)); }
    catch (_) {}
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

function pushBlock(message, kind, text) {
  const last = message.blocks[message.blocks.length - 1];
  if (last && last.kind === kind) last.text += text;
  else message.blocks.push({ kind, text });
}

function loadMessages(entry, meta) {
  const file = path.join(entry.dir, 'updates.jsonl');
  let stat = null;
  try { stat = fs.statSync(file); }
  catch (_) { return []; }
  const hit = messageCache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.messages;
  const messages = [];
  let user = null;
  let assistant = null;
  const tools = new Map();
  let model = meta.model || null;

  function pushUser() {
    if (!user) return;
    user.blocks = user.blocks.map((block) => ({ kind: block.kind, text: clip(block.text) })).filter((block) => block.text);
    if (user.blocks.length) messages.push(user);
    user = null;
  }

  function closeAssistant() {
    if (!assistant) return;
    assistant.blocks = assistant.blocks.map((block) => {
      if (block.kind === 'tool_use') return { kind: 'tool_use', name: block.name, text: clip(block.text || '') };
      return { kind: block.kind, text: clip(block.text || '') };
    }).filter((block) => block.kind === 'tool_use' || block.text);
    if (assistant.blocks.length) messages.push(assistant);
    assistant = null;
  }

  function ensureAssistant(ts) {
    if (assistant) return;
    assistant = { role: 'assistant', timestamp: ts, model, blocks: [] };
  }

  const raw = fs.readFileSync(file, 'utf8').split('\n');
  for (const line of raw) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); }
    catch (_) { continue; }
    const params = rec.params || {};
    const update = params.update || {};
    const kind = update.sessionUpdate;
    const stamp = isoFrom(params._meta && params._meta.agentTimestampMs) || isoFrom(Number(rec.timestamp) > 1e12 ? rec.timestamp : Number(rec.timestamp) * 1000);
    if (update._meta && update._meta.modelId) model = update._meta.modelId;
    if (kind === 'user_message_chunk') {
      closeAssistant();
      const text = textOf(update.content);
      if (!user) user = { role: 'user', timestamp: stamp, model: null, blocks: [] };
      pushBlock(user, 'text', text);
      continue;
    }
    if (kind === 'agent_thought_chunk' || kind === 'agent_message_chunk') {
      pushUser();
      ensureAssistant(stamp);
      pushBlock(assistant, kind === 'agent_thought_chunk' ? 'thinking' : 'text', textOf(update.content));
      continue;
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      pushUser();
      const id = String(update.toolCallId || '');
      let block = id ? tools.get(id) : null;
      if (!block) {
        ensureAssistant(stamp);
        block = { kind: 'tool_use', name: toolName(update), text: clip(stringify(update.rawInput || {})) };
        assistant.blocks.push(block);
        if (id) tools.set(id, block);
      } else if (assistant && assistant.blocks.indexOf(block) === -1) {
        ensureAssistant(stamp);
        assistant.blocks.push(block);
      }
      if (update.title || (update._meta && update._meta['x.ai/tool'])) block.name = toolName(update);
      if (update.rawInput) block.text = clip(stringify(update.rawInput));
      const status = update.status;
      if ((status === 'completed' || status === 'failed') && !block.done) {
        block.done = true;
        closeAssistant();
        const result = clip(toolResultText(update));
        if (result) {
          messages.push({
            role: 'tool',
            timestamp: stamp,
            model: null,
            blocks: [{ kind: 'tool_result', isError: status === 'failed', text: result, images: [] }],
          });
        }
      }
    }
  }
  pushUser();
  closeAssistant();
  messageCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, messages });
  return messages;
}

function resumeCommand(cwd, id) {
  const safeCwd = String(cwd || '').replace(/'/g, "''");
  return `cd '${safeCwd}'; grok --resume ${id}`;
}

function loadConversation(project, id) {
  const entry = resolveEntry(project, id);
  if (!entry) return null;
  const meta = sessionMeta(entry);
  const messages = loadMessages(entry, meta);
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
    resumeCommand: resumeCommand(meta.cwd, meta.id),
    messages,
  };
}

function usageEvents(usage, meta) {
  const session = usage.session || {};
  const turns = Array.isArray(usage.turns) && usage.turns.length ? usage.turns : [session];
  const events = [];
  const models = new Set();
  for (const turn of turns) {
    if (!turn || typeof turn !== 'object') continue;
    const ts = turn.endedAt || usage.updatedAt || meta.updatedAt;
    const modelMap = turn.modelUsage && typeof turn.modelUsage === 'object' ? turn.modelUsage : null;
    const rows = modelMap && Object.keys(modelMap).length
      ? Object.entries(modelMap)
      : [[turn.primaryModelId || session.primaryModelId || meta.model || 'grok', turn]];
    for (const [name, row] of rows) {
      const model = String(name || 'grok');
      const rawInput = num(row.inputTokens);
      const cacheRead = num(row.cachedReadTokens);
      const input = Math.max(0, rawInput - cacheRead);
      const output = num(row.outputTokens);
      const cacheCreate = num(row.cacheCreationTokens);
      const recorded = num(row.costUsdTicks) / COST_TICKS_PER_USD;
      if (input + output + cacheRead + cacheCreate === 0 && recorded === 0) continue;
      models.add(model);
      events.push({
        ts,
        tsMs: ts ? Date.parse(ts) : null,
        model,
        input,
        output,
        cacheRead,
        cacheCreate,
        cacheCreate5m: cacheCreate,
        cacheCreate1h: 0,
        requests: Math.max(1, num(row.modelCalls) || 1),
        cost: chooseCost(model, { input, output, cacheRead, cacheCreate }, recorded),
      });
    }
  }
  return { events, models: [...models] };
}

function parseUsage(entry, meta) {
  const usagePath = path.join(entry.dir, 'usage.json');
  const signalsPath = path.join(entry.dir, 'signals.json');
  const usageStat = fileStamp(usagePath);
  const signalStat = fileStamp(signalsPath);
  const stamp = usageStat + '|' + signalStat + '|' + customVersion;
  const hit = usageCache.get(entry.dir);
  if (hit && hit.stamp === stamp) return hit.data;
  const usage = readOptional(usagePath) || {};
  const signals = readOptional(signalsPath) || {};
  const built = usageEvents(usage, meta);
  const avgMs = num(signals.avgResponseTimeMs);
  const samples = num(signals.latencySampleCount);
  if (built.events[0] && avgMs > 0) {
    built.events[0].respSec = avgMs / 1000;
    built.events[0].respWeight = samples || 1;
  }
  const data = {
    project: entry.project,
    id: meta.id,
    cwd: meta.cwd,
    title: meta.title,
    firstTs: meta.createdAt,
    lastTs: meta.updatedAt,
    sessionTs: meta.createdAt,
    messageCount: meta.messageCount,
    peakContext: num(signals.contextTokensUsed),
    models: built.models,
    events: built.events,
    respSum: avgMs > 0 ? (avgMs / 1000) * (samples || 1) : 0,
    respCount: samples || 0,
  };
  usageCache.set(entry.dir, { stamp, data });
  return data;
}

function fileStamp(file) {
  try {
    const stat = fs.statSync(file);
    return stat.mtimeMs + ':' + stat.size;
  } catch (_) {
    return 'missing';
  }
}

function analyticsSource() {
  const parsed = [];
  let diskBytes = 0;
  for (const entry of walkSessions()) {
    try {
      const meta = sessionMeta(entry);
      diskBytes += meta.sizeBytes || 0;
      parsed.push(parseUsage(entry, meta));
    } catch (_) {}
  }
  return {
    parsed,
    diskBytes,
    projectsDir: sessionsRoot(),
    dynamicModels: true,
    priced: (model) => !!(builtinRate(model) || customRow(model)),
  };
}

function findParsed(project, id) {
  const entry = resolveEntry(project, id);
  if (!entry) return null;
  return parseUsage(entry, sessionMeta(entry));
}

function scaleBreakdown(model, agg, recorded) {
  const row = customRow(model);
  if (row) {
    const inputRate = Number(row.input) || 0;
    const outputRate = Number(row.output) || 0;
    const cacheRead = row.cacheRead == null ? inputRate * CACHE_MULTS.read : Number(row.cacheRead) || 0;
    const cacheWrite = row.cacheWrite == null ? inputRate * CACHE_MULTS.write5m : Number(row.cacheWrite) || 0;
    const input = (agg.input || 0) * inputRate / 1e6;
    const output = (agg.output || 0) * outputRate / 1e6;
    const cr = (agg.cacheRead || 0) * cacheRead / 1e6;
    const cw = (agg.cacheCreate || 0) * cacheWrite / 1e6;
    return { input, output, cacheRead: cr, cacheWrite: cw, total: input + output + cr + cw, priced: true };
  }
  const rate = builtinRate(model);
  if (rate && recorded > 0) {
    const input = (agg.input || 0) * rate.input / 1e6;
    const output = (agg.output || 0) * rate.output / 1e6;
    const cr = (agg.cacheRead || 0) * (rate.cacheRead == null ? rate.input * CACHE_MULTS.read : rate.cacheRead) / 1e6;
    const cw = (agg.cacheCreate || 0) * rate.input * CACHE_MULTS.write5m / 1e6;
    const total = input + output + cr + cw;
    if (total > 0) {
      const k = recorded / total;
      return { input: input * k, output: output * k, cacheRead: cr * k, cacheWrite: cw * k, total: recorded, priced: true };
    }
  }
  return { input: 0, output: recorded, cacheRead: 0, cacheWrite: 0, total: recorded, priced: recorded > 0 };
}

function conversationCost(project, id) {
  const parsed = findParsed(project, id);
  if (!parsed) return null;
  const agg = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, tokens: 0, cost: 0, requests: 0 };
  let respSum = 0;
  let respCount = 0;
  for (const ev of parsed.events) {
    agg.input += ev.input;
    agg.output += ev.output;
    agg.cacheRead += ev.cacheRead;
    agg.cacheCreate += ev.cacheCreate;
    agg.tokens += ev.input + ev.output + ev.cacheRead + ev.cacheCreate;
    agg.cost += ev.cost;
    agg.requests += ev.requests || 1;
    if (ev.respSec > 0) {
      const weight = Number(ev.respWeight) > 0 ? Number(ev.respWeight) : 1;
      respSum += ev.respSec * weight;
      respCount += weight;
    }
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
    avgResponseSec: respCount ? respSum / respCount : 0,
    cost: agg.cost,
    costBreakdown: scaleBreakdown(model, agg, agg.cost),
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
    reason: '本机没有 Grok 官方额度文件，下面仍是本地会话统计',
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

function cwdLabel(value) {
  const parts = String(value || '').split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

function grokVersion() {
  const data = readOptional(path.join(grokHome(), 'models_cache.json'));
  const version = data && typeof data.grok_version === 'string' ? data.grok_version.trim() : '';
  return version ? version.slice(0, 40) : null;
}

async function getLive(options) {
  const empty = {
    source: 'local', available: true, reason: null, generatedAt: new Date().toISOString(),
    pollAfterMs: 4000, version: grokVersion(), count: 0,
    counts: { running: 0, busy: 0, idle: 0, unknown: 0, invalid: 0, dead: 0 }, sessions: [],
  };
  if (options && options.enabled === false) return Object.assign(empty, { available: false, reason: 'disabled', version: null });
  const active = readOptional(path.join(grokHome(), 'active_sessions.json'));
  if (!Array.isArray(active)) return empty;
  const sessions = [];
  for (const raw of active) {
    if (!raw || typeof raw !== 'object') { empty.counts.invalid++; continue; }
    const pid = Number(raw.pid);
    if (!pidAlive(pid)) { empty.counts.dead++; continue; }
    const sessionId = typeof raw.session_id === 'string' ? raw.session_id : '';
    if (!ID_RE.test(sessionId)) { empty.counts.invalid++; continue; }
    const entry = walkSessions().find((item) => item.id === sessionId);
    const meta = entry ? sessionMeta(entry) : null;
    const startedAt = raw.opened_at || null;
    const startedMs = startedAt ? Date.parse(startedAt) : Date.now();
    empty.counts.idle++;
    sessions.push({
      sessionId,
      name: meta ? meta.title : null,
      cwdLabel: cwdLabel(raw.cwd),
      status: 'idle',
      version: grokVersion(),
      startedAt,
      updatedAt: meta ? meta.updatedAt : startedAt,
      runtimeMs: Math.max(0, Date.now() - (Number.isFinite(startedMs) ? startedMs : Date.now())),
    });
  }
  empty.count = sessions.length;
  empty.sessions = sessions;
  return empty;
}

function maskEmail(value) {
  if (typeof value !== 'string' || !value.includes('@')) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0) return null;
  return value[0] + '***' + value.slice(at);
}

function getProfile(options) {
  if (options && options.enabled === false) {
    return { source: 'local', available: false, reason: 'disabled', generatedAt: new Date().toISOString(), sourceUpdatedAt: null, stale: false, privacy: { canRevealIdentity: false }, identity: null, companion: null, usage: null };
  }
  const sessions = listConversations();
  const cache = readOptional(path.join(grokHome(), 'models_cache.json')) || {};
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
  const auth = typeof cache.auth_method === 'string' ? cache.auth_method.slice(0, 80) : null;
  return {
    source: 'local',
    available: true,
    reason: null,
    generatedAt: new Date().toISOString(),
    sourceUpdatedAt: cache.fetched_at || null,
    stale: false,
    privacy: { canRevealIdentity: false },
    identity: {
      displayName: 'Grok',
      email: { masked: maskEmail(null), value: null },
      organization: { masked: null, value: null },
      seatTier: auth,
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
  projectKey,
  folderFromKey,
};
