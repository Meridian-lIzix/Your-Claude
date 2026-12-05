'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeModel, costOf, costBreakdown } = require('./pricing');
const pricing = require('./pricing');
const { PROJECTS_DIR } = require('./paths');

const cache = new Map();

function localDate(iso) {

  const d = new Date(iso);
  if (isNaN(d)) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateOnly(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return null;
  const d = new Date(String(s) + 'T00:00:00');
  return isNaN(d) ? null : d;
}

function parseFile(file, project) {
  const stat = fs.statSync(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size && hit.pv === pricing.version()) return hit.data;

  const id = path.basename(file, '.jsonl');
  const events = [];
  const models = new Set();
  let title = null;
  let firstPrompt = null;
  let cwd = null;
  let firstTs = null;
  let lastTs = null;
  let sessionTs = null;
  let messageCount = 0;
  let prevTs = null;
  let respSum = 0;
  let respCount = 0;
  let peakContext = 0;

  const raw = fs.readFileSync(file, 'utf8').split('\n');
  for (const line of raw) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); } catch (_) { continue; }
    if (rec.cwd && !cwd) cwd = rec.cwd;
    if (rec.type === 'ai-title' && rec.aiTitle) title = rec.aiTitle;
    const ts = rec.timestamp;
    if (ts) {
      if (!firstTs) firstTs = ts;
      lastTs = ts;
    }
    if (rec.type === 'user' || rec.type === 'assistant') {
      messageCount++;
      if (ts && !sessionTs) sessionTs = ts;
    }
    if (rec.type === 'user' && !firstPrompt) {
      const c = rec.message && rec.message.content;
      if (typeof c === 'string' && c.trim()) firstPrompt = c.trim();
    }
    if (rec.type === 'assistant') {
      const msg = rec.message || {};
      const u = msg.usage || {};
      const model = normalizeModel(msg.model || 'unknown');
      if (model === '<synthetic>') continue;
      models.add(model);
      const cc = u.cache_creation || {};
      const ev = {
        ts,
        tsMs: ts ? Date.parse(ts) : null,
        model,
        input: u.input_tokens || 0,
        output: u.output_tokens || 0,
        cacheRead: u.cache_read_input_tokens || 0,
        cacheCreate: u.cache_creation_input_tokens || 0,
        cacheCreate5m: cc.ephemeral_5m_input_tokens || 0,
        cacheCreate1h: cc.ephemeral_1h_input_tokens || 0,
      };
      ev.cost = costOf(model, {
        input: ev.input, output: ev.output, cacheRead: ev.cacheRead,
        cacheCreate5m: ev.cacheCreate5m, cacheCreate1h: ev.cacheCreate1h,
      });
      const ctx = ev.input + ev.cacheRead + ev.cacheCreate;
      if (ctx > peakContext) peakContext = ctx;
      events.push(ev);

      if (ts && prevTs) {
        const dt = (Date.parse(ts) - Date.parse(prevTs)) / 1000;
        if (dt > 0 && dt < 600) { ev.respSec = dt; respSum += dt; respCount++; }
      }
    }
    if (ts) prevTs = ts;
  }

  const data = {
    project, id, cwd: cwd || project,
    title: title || (firstPrompt ? firstPrompt.slice(0, 80) : id),
    firstTs, lastTs, sessionTs, messageCount, peakContext,
    models: [...models],
    events, respSum, respCount,
  };
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, pv: pricing.version(), data });
  return data;
}

function listFiles() {
  const out = [];
  let projects = [];
  try { projects = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }); } catch (_) { return out; }
  for (const ent of projects) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(PROJECTS_DIR, ent.name);
    let files = [];
    try { files = fs.readdirSync(dir); } catch (_) { continue; }
    for (const f of files) {
      if (f.endsWith('.jsonl')) out.push({ file: path.join(dir, f), project: ent.name });
    }
  }
  return out;
}

function emptyAgg() {
  return { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, tokens: 0, cost: 0, requests: 0 };
}
function requestCount(ev) {
  const requests = Number(ev && ev.requests);
  return Number.isFinite(requests) && requests > 0 ? requests : 1;
}

function addEvent(agg, ev) {
  agg.input += ev.input; agg.output += ev.output;
  agg.cacheRead += ev.cacheRead; agg.cacheCreate += ev.cacheCreate;
  agg.tokens += ev.input + ev.output + ev.cacheRead + ev.cacheCreate;
  agg.cost += ev.cost; agg.requests += requestCount(ev);
}

function emptyDirect() {
  return { input: 0, output: 0, requests: 0 };
}

function addDirect(agg, ev) {
  agg.input += ev.input;
  agg.output += ev.output;
  agg.requests += requestCount(ev);
}

function conversationCost(project, id) {
  const file = path.join(PROJECTS_DIR, project, id + '.jsonl');
  if (!fs.existsSync(file)) return null;
  const d = parseFile(file, project);
  const agg = emptyAgg();
  let cc5m = 0, cc1h = 0;
  for (const ev of d.events) { addEvent(agg, ev); cc5m += ev.cacheCreate5m; cc1h += ev.cacheCreate1h; }
  const model = d.models.find((m) => m !== '<synthetic>' && m !== 'unknown') || d.models[0] || 'unknown';
  const breakdown = costBreakdown(model, {
    input: agg.input, output: agg.output, cacheRead: agg.cacheRead,
    cacheCreate5m: cc5m, cacheCreate1h: cc1h,
  });
  return {
    project, id, cwd: d.cwd, title: d.title, model, label: pricing.labelFor(model) || null,
    models: d.models, createdAt: d.firstTs, updatedAt: d.lastTs,
    peakContext: d.peakContext,
    tokens: { input: agg.input, output: agg.output, cacheRead: agg.cacheRead, cacheWrite: agg.cacheCreate, total: agg.tokens },
    requests: agg.requests,
    avgResponseSec: d.respCount ? d.respSum / d.respCount : 0,
    cost: agg.cost,
    costBreakdown: breakdown,
  };
}

function globalStats(opts, source) {
  opts = opts || {};
  const external = !!(source && Array.isArray(source.parsed));
  const fromDate = parseDateOnly(opts.from);
  const toDate = parseDateOnly(opts.to);
  const hasCustomRange = !!(fromDate && toDate && fromDate <= toDate);
  const isAll = !hasCustomRange && String(opts.rangeDays || '').toLowerCase() === 'all';
  let rangeDays = isAll ? 0 : Math.max(1, Math.min(90, parseInt(opts.rangeDays, 10) || 7));
  if (hasCustomRange) {
    rangeDays = Math.max(1, Math.min(366, Math.round((toDate - fromDate) / 86400000) + 1));
  }
  const files = external ? [] : listFiles();
  const parsed = external ? source.parsed : files.map((f) => parseFile(f.file, f.project));
  let diskBytes = external ? Number(source.diskBytes) || 0 : 0;
  if (!external) for (const f of files) { try { diskBytes += fs.statSync(f.file).size; } catch (_) {} }

  const totals = emptyAgg();
  const today = emptyAgg();
  const byModel = {};
  const byDay = {};
  let respSum = 0, respCount = 0;
  const todayStr = localDate(new Date().toISOString());

  let quickFrom = '';
  if (!hasCustomRange && !isAll) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (rangeDays - 1));
    quickFrom = localDate(start.toISOString());
  }
  const inRange = (ev) => {
    if (isAll) return true;
    const day = ev.ts ? localDate(ev.ts) : null;
    if (!day) return false;
    if (hasCustomRange) return day >= opts.from && day <= opts.to;
    return day >= quickFrom && day <= todayStr;
  };

  let firstDay = '';
  for (const d of parsed) {
    for (const ev of d.events) {
      const day = ev.ts ? localDate(ev.ts) : null;
      if (day) {
        if (!firstDay || day < firstDay) firstDay = day;
        if (day === todayStr) addEvent(today, ev);
      }
      if (!inRange(ev)) continue;
      addEvent(totals, ev);
      const m = byModel[ev.model] || (byModel[ev.model] = emptyAgg());
      addEvent(m, ev);
      if (day) {
        const b = byDay[day] || (byDay[day] = emptyAgg());
        addEvent(b, ev);
      }
      if (ev.respSec > 0) {
        const weight = Number(ev.respWeight);
        const w = Number.isFinite(weight) && weight > 0 ? weight : 1;
        respSum += ev.respSec * w;
        respCount += w;
      }
    }
  }

  const avgResponseSec = respCount ? respSum / respCount : 0;

  const series = [];
  const end = hasCustomRange ? new Date(toDate) : new Date(); end.setHours(0, 0, 0, 0);
  let spanDays = rangeDays;
  if (isAll) {
    const startDate = parseDateOnly(firstDay) || new Date(end);
    spanDays = Math.max(1, Math.min(1100, Math.round((end - startDate) / 86400000) + 1));
  }
  for (let i = spanDays - 1; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 86400000);
    const key = localDate(d.toISOString());
    const b = byDay[key] || emptyAgg();
    series.push({ date: key, input: b.input, output: b.output, cacheRead: b.cacheRead,
      cacheCreate: b.cacheCreate, tokens: b.tokens, cost: b.cost, requests: b.requests });
  }
  if (isAll) rangeDays = spanDays;

  const byModelArr = Object.entries(byModel)
    .map(([model, a]) => ({ model, label: pricing.labelFor(model) || null, requests: a.requests, tokens: a.tokens, cost: a.cost,
      input: a.input, output: a.output, cacheRead: a.cacheRead, cacheCreate: a.cacheCreate }))
    .sort((a, b) => b.tokens - a.tokens);

  const recent = parsed
    .filter((d) => d.events.some(inRange))
    .map((d) => {
      const a = emptyAgg();
      for (const ev of d.events) if (inRange(ev)) addEvent(a, ev);
      const model = d.models.find((m) => m !== '<synthetic>') || d.models[0];
      return { project: d.project, id: d.id, title: d.title, model, label: pricing.labelFor(model) || null,
        updatedAt: d.lastTs, tokens: a.tokens, cost: a.cost, requests: a.requests };
    })
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 12);

  const cacheHitRate = (totals.cacheRead + totals.input + totals.cacheCreate) > 0
    ? totals.cacheRead / (totals.cacheRead + totals.input + totals.cacheCreate) : 0;

  return {
    generatedAt: new Date().toISOString(),
    rangeDays,
    range: hasCustomRange
      ? { mode: 'custom', from: opts.from, to: opts.to }
      : (isAll ? { mode: 'all', days: rangeDays, from: firstDay || todayStr, to: todayStr }
               : { mode: 'quick', days: rangeDays, from: quickFrom, to: todayStr }),
    totals: { ...totals, conversations: parsed.filter((d) => d.events.some(inRange)).length },
    today,
    diskBytes,
    projectsDir: external ? (source.projectsDir || '') : PROJECTS_DIR,
    cacheHitRate,
    avgResponseSec,
    byModel: byModelArr,
    series,
    recent,
  };
}

function usageInsights(opts, source) {
  opts = opts || {};
  const range = opts.range === '30d' || opts.range === '7d' ? opts.range : 'all';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = localDate(today.toISOString());
  let startKey = '';
  if (range !== 'all') {
    const start = new Date(today);
    start.setDate(start.getDate() - (range === '30d' ? 29 : 6));
    startKey = localDate(start.toISOString());
  }

  const parsed = source && Array.isArray(source.parsed)
    ? source.parsed
    : listFiles().map((file) => parseFile(file.file, file.project));
  const selected = parsed.filter((session) => {
    const key = session.sessionTs ? localDate(session.sessionTs) : null;
    return !!key && key <= todayKey && (!startKey || key >= startKey);
  });
  const dayCounts = {};
  const dayTokens = {};
  const hours = new Array(24).fill(0);
  const byModel = {};
  const byDayModel = {};
  let messages = 0;

  for (const session of selected) {
    const startDay = localDate(session.sessionTs);
    const hour = new Date(session.sessionTs).getHours();
    if (hour >= 0 && hour < 24) hours[hour]++;
    messages += session.messageCount || 0;
    const sessionDays = new Set();
    for (const ev of session.events) {
      const model = byModel[ev.model] || (byModel[ev.model] = emptyDirect());
      addDirect(model, ev);
      const eday = ev.ts ? localDate(ev.ts) : startDay;
      sessionDays.add(eday);
      const dayModels = byDayModel[eday] || (byDayModel[eday] = {});
      const dayModel = dayModels[ev.model] || (dayModels[ev.model] = emptyDirect());
      addDirect(dayModel, ev);
      dayTokens[eday] = (dayTokens[eday] || 0) + (ev.input || 0) + (ev.output || 0);
    }
    if (sessionDays.size === 0) sessionDays.add(startDay);
    for (const d of sessionDays) dayCounts[d] = (dayCounts[d] || 0) + 1;
  }

  const activeDayKeys = Object.keys(dayCounts).sort();
  let longestStreak = 0;
  let run = 0;
  let previous = null;
  for (const key of activeDayKeys) {
    const current = new Date(key + 'T00:00:00');
    run = previous && current - previous === 86400000 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    previous = current;
  }
  const activeDaySet = new Set(activeDayKeys);
  const cursor = new Date(today);
  if (!activeDaySet.has(localDate(cursor.toISOString()))) cursor.setDate(cursor.getDate() - 1);
  let currentStreak = 0;
  while (activeDaySet.has(localDate(cursor.toISOString()))) {
    currentStreak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const byModelArr = Object.entries(byModel)
    .map(([model, usage]) => ({ model, label: pricing.labelFor(model) || null, input: usage.input, output: usage.output, requests: usage.requests }))
    .sort((a, b) => (b.input + b.output) - (a.input + a.output));
  const totalTokens = byModelArr.reduce((sum, model) => sum + model.input + model.output, 0);
  const peakCount = Math.max(...hours);
  const seriesStartKey = startKey || activeDayKeys[0] || todayKey;
  const series = [];
  const seriesDate = new Date(seriesStartKey + 'T00:00:00');
  while (seriesDate <= today) {
    const key = localDate(seriesDate.toISOString());
    const models = Object.entries(byDayModel[key] || {})
      .map(([model, usage]) => ({ model, input: usage.input, output: usage.output, requests: usage.requests }))
      .sort((a, b) => (b.input + b.output) - (a.input + a.output));
    series.push({ date: key, models });
    seriesDate.setDate(seriesDate.getDate() + 1);
  }

  return {
    generatedAt: new Date().toISOString(),
    range: { key: range, from: seriesStartKey, to: todayKey },
    overview: {
      sessions: selected.length,
      messages,
      tokens: totalTokens,
      activeDays: activeDayKeys.length,
      currentStreak,
      longestStreak,
      peakHour: peakCount > 0 ? hours.indexOf(peakCount) : null,
      favoriteModel: byModelArr[0] ? byModelArr[0].model : null,
      favoriteModelLabel: byModelArr[0] ? byModelArr[0].label : null,
      dayCounts,
      dayTokens,
    },
    byModel: byModelArr,
    series,
  };
}

function allEvents() {
  const files = listFiles();
  const out = [];
  for (const f of files) {
    const d = parseFile(f.file, f.project);
    for (const ev of d.events) {
      if (ev.tsMs) out.push({ tsMs: ev.tsMs, tokens: ev.input + ev.output + ev.cacheRead + ev.cacheCreate, cost: ev.cost, model: ev.model });
    }
  }
  out.sort((a, b) => a.tsMs - b.tsMs);
  return out;
}

function modelFamily(model) {
  const match = String(model || '').toLowerCase().match(/^(?:claude-)?(opus|sonnet|fable)(?:-|$)/);
  return match ? match[1] : null;
}

function parsedSessions(source) {
  if (source && Array.isArray(source.parsed)) return { sessions: source.parsed, skippedFiles: 0 };
  const sessions = [];
  let skippedFiles = 0;
  for (const file of listFiles()) {
    try { sessions.push(parseFile(file.file, file.project)); }
    catch (_) { skippedFiles++; }
  }
  return { sessions, skippedFiles };
}

function weeklyModelUsage(source) {
  const nowMs = Date.now();
  const windowHours = 7 * 24;
  const fromMs = nowMs - windowHours * 60 * 60 * 1000;
  const dynamic = !!(source && source.dynamicModels);
  const models = {
    opus: { tokens: 0, requests: 0 },
    sonnet: { tokens: 0, requests: 0 },
    fable: { tokens: 0, requests: 0 },
  };
  const entries = {};
  const loaded = parsedSessions(source);
  let scannedFiles = 0;

  for (const data of loaded.sessions) {
    scannedFiles++;
    for (const event of data.events) {
      if (!event.tsMs || event.tsMs < fromMs || event.tsMs > nowMs) continue;
      const tokens = event.input + event.output + event.cacheRead + event.cacheCreate;
      const requests = requestCount(event);
      if (dynamic) {
        const row = entries[event.model] || (entries[event.model] = { model: event.model, tokens: 0, requests: 0 });
        row.tokens += tokens;
        row.requests += requests;
        continue;
      }
      const family = modelFamily(event.model);
      if (!family) continue;
      models[family].tokens += tokens;
      models[family].requests += requests;
    }
  }

  const entryList = Object.values(entries).sort((a, b) => b.tokens - a.tokens);
  return {
    source: 'local',
    available: dynamic ? entryList.length > 0 : scannedFiles > 0,
    generatedAt: new Date(nowMs).toISOString(),
    window: { hours: windowHours, from: new Date(fromMs).toISOString(), to: new Date(nowMs).toISOString() },
    models,
    entries: dynamic ? entryList : undefined,
    totalTokens: dynamic
      ? entryList.reduce((sum, row) => sum + row.tokens, 0)
      : Object.values(models).reduce((sum, model) => sum + model.tokens, 0),
    scannedFiles,
    skippedFiles: loaded.skippedFiles,
  };
}

function modelInventory(source) {
  const agg = {};
  for (const d of parsedSessions(source).sessions) {
    if (!d || !Array.isArray(d.events)) continue;
    for (const ev of d.events) {
      const model = ev.model;
      if (!model) continue;
      if (!agg[model]) agg[model] = { model, requests: 0, tokens: 0 };
      agg[model].requests += requestCount(ev);
      agg[model].tokens += (ev.input || 0) + (ev.output || 0) + (ev.cacheRead || 0) +
        (ev.cacheCreate5m || 0) + (ev.cacheCreate1h || 0);
    }
  }
  return Object.values(agg)
    .map(a => ({
      model: a.model,
      requests: a.requests,
      tokens: a.tokens,
      priced: source && source.priced ? !!source.priced(a.model) : !!pricing.priceFor(a.model),
    }))
    .sort((a, b) => b.tokens - a.tokens);
}

module.exports = { conversationCost, globalStats, usageInsights, allEvents, weeklyModelUsage, modelInventory, PROJECTS_DIR };
