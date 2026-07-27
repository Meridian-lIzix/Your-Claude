'use strict';

const fs = require('fs');
const path = require('path');

const PRICES = {
  'claude-fable-5':    { input: 10, output: 50 },
  'claude-opus-5':     { input: 5,  output: 25 },
  'claude-opus-4-8':   { input: 5,  output: 25 },
  'claude-opus-4-7':   { input: 5,  output: 25 },
  'claude-opus-4-6':   { input: 5,  output: 25 },
  'claude-opus-4-5':   { input: 5,  output: 25 },
  'claude-sonnet-5':   { input: 2,  output: 10 },
  'claude-sonnet-4-6': { input: 3,  output: 15 },
  'claude-sonnet-4-5': { input: 3,  output: 15 },
  'claude-haiku-4-5':  { input: 1,  output: 5  },
};

const CACHE_MULTS = { read: 0.10, write5m: 1.25, write1h: 2.0 };

const CACHE_READ_MULT    = CACHE_MULTS.read;
const CACHE_WRITE_5M_MULT = CACHE_MULTS.write5m;
const CACHE_WRITE_1H_MULT = CACHE_MULTS.write1h;

const CUSTOM_PATH = path.join(__dirname, '..', 'data', 'custom-pricing.json');

let CUSTOM = { enabled: false, models: {}, version: 0, updatedAt: null, template: null, currency: '$', showUsagePanel: true };
let VERSION = 0;

function _resolveKey(map, model) {
  if (map[model] !== undefined) return model;
  const stripped = String(model).replace(/-\d{8}$/, '');
  if (stripped !== model && map[stripped] !== undefined) return stripped;
  return null;
}

function num(x) {
  const n = Number(x);
  return (isFinite(n) && n >= 0 && n <= 1e6) ? n : 0;
}

function sanitizeModels(raw) {
  const models = {};
  const entries = Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  let count = 0;
  for (const [k, v] of entries) {
    if (count >= 500) break;
    const key = String(k).trim();
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (!/^[A-Za-z0-9._:\/-]{1,128}$/.test(key)) continue;
    if (!v || typeof v !== 'object') continue;
    const entry = { input: num(v.input), output: num(v.output) };
    if (!(v.cacheRead == null || v.cacheRead === '')) entry.cacheRead = num(v.cacheRead);
    if (!(v.cacheWrite == null || v.cacheWrite === '')) entry.cacheWrite = num(v.cacheWrite);
    if (v.label && typeof v.label === 'string' && v.label.trim()) entry.label = String(v.label).trim().slice(0, 80);
    models[key] = entry;
    count++;
  }
  return models;
}

function normalizeTemplate(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  return { enabled: !!t.enabled, models: sanitizeModels(t.models) };
}

function sanitizeCurrency(raw) {
  const s = String(raw == null ? '$' : raw).trim();
  if (!s) return '$';
  return s.slice(0, 8);
}

function loadCustom() {
  try {
    const raw = fs.readFileSync(CUSTOM_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    CUSTOM = {
      enabled: !!parsed.enabled,
      models: (parsed.models && typeof parsed.models === 'object') ? parsed.models : {},
      version: parsed.version || 0,
      updatedAt: parsed.updatedAt || null,
      template: normalizeTemplate(parsed.template),
      currency: sanitizeCurrency(parsed.currency),
      showUsagePanel: parsed.showUsagePanel !== false,
    };
  } catch (_) {
    CUSTOM = { enabled: false, models: {}, version: 0, updatedAt: null, template: null, currency: '$', showUsagePanel: true };
  }
  VERSION++;
}

function reloadCustom() {
  loadCustom();
  return VERSION;
}

function version() {
  return VERSION;
}

loadCustom();

function effectiveRate(model) {
  if (CUSTOM.enabled) {
    const key = _resolveKey(CUSTOM.models, model);
    if (key !== null) {
      const c = CUSTOM.models[key];
      const inp = Number(c.input) || 0;
      const out = Number(c.output) || 0;
      const cr = (c.cacheRead == null || c.cacheRead === '')
        ? inp * CACHE_MULTS.read
        : Number(c.cacheRead) || 0;
      const cw5 = (c.cacheWrite == null || c.cacheWrite === '')
        ? inp * CACHE_MULTS.write5m
        : Number(c.cacheWrite) || 0;
      const cw1 = (c.cacheWrite == null || c.cacheWrite === '')
        ? inp * CACHE_MULTS.write1h
        : Number(c.cacheWrite) || 0;
      return { input: inp, output: out, cacheRead: cr, cacheWrite5m: cw5, cacheWrite1h: cw1 };
    }
  }

  const builtinKey = _resolveKey(PRICES, model);
  if (builtinKey !== null) {
    const p = PRICES[builtinKey];
    return {
      input: p.input,
      output: p.output,
      cacheRead:    p.input * CACHE_MULTS.read,
      cacheWrite5m: p.input * CACHE_MULTS.write5m,
      cacheWrite1h: p.input * CACHE_MULTS.write1h,
    };
  }

  return null;
}

function normalizeModel(model) {
  const raw = String(model || 'unknown');
  if (PRICES[raw]) return raw;
  const withoutDate = raw.replace(/-\d{8}$/, '');
  return PRICES[withoutDate] ? withoutDate : raw;
}

function priceFor(model) {
  const r = effectiveRate(model);
  if (!r) return null;
  return { input: r.input, output: r.output };
}

function costOf(model, u) {
  const r = effectiveRate(model);
  if (!r) return 0;
  return (
    (u.input        || 0) * r.input        / 1e6 +
    (u.output       || 0) * r.output       / 1e6 +
    (u.cacheRead    || 0) * r.cacheRead    / 1e6 +
    (u.cacheCreate5m || 0) * r.cacheWrite5m / 1e6 +
    (u.cacheCreate1h || 0) * r.cacheWrite1h / 1e6
  );
}

function costBreakdown(model, u) {
  const r = effectiveRate(model);
  const inp   = r ? (u.input     || 0) * r.input        / 1e6 : 0;
  const out   = r ? (u.output    || 0) * r.output       / 1e6 : 0;
  const cr    = r ? (u.cacheRead || 0) * r.cacheRead    / 1e6 : 0;
  const cw    = r
    ? ((u.cacheCreate5m || 0) * r.cacheWrite5m + (u.cacheCreate1h || 0) * r.cacheWrite1h) / 1e6
    : 0;
  return {
    input:      inp,
    output:     out,
    cacheRead:  cr,
    cacheWrite: cw,
    total:      inp + out + cr + cw,
    priced:     !!r,
  };
}

function labelFor(model) {
  if (!CUSTOM.enabled) return null;
  const key = _resolveKey(CUSTOM.models, model);
  if (key === null) return null;
  const lbl = CUSTOM.models[key].label;
  return (lbl && typeof lbl === 'string' && lbl.trim()) ? lbl.trim() : null;
}

function getCustom() {
  return {
    enabled: CUSTOM.enabled,
    models: JSON.parse(JSON.stringify(CUSTOM.models)),
    version: VERSION,
    updatedAt: CUSTOM.updatedAt,
    template: CUSTOM.template ? JSON.parse(JSON.stringify(CUSTOM.template)) : null,
    hasTemplate: !!CUSTOM.template,
    currency: CUSTOM.currency || '$',
    showUsagePanel: CUSTOM.showUsagePanel !== false,
  };
}

function saveCustom(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('invalid body');
  }

  const enabled = !!input.enabled;
  const models = sanitizeModels(input.models);
  const currency = input.currency != null ? sanitizeCurrency(input.currency) : sanitizeCurrency(CUSTOM.currency);
  const showUsagePanel = input.showUsagePanel == null ? CUSTOM.showUsagePanel !== false : input.showUsagePanel !== false;

  let template = CUSTOM.template
    ? { enabled: !!CUSTOM.template.enabled, models: CUSTOM.template.models }
    : null;
  if (input.saveAsTemplate === true) {
    template = { enabled: enabled, models: models };
  } else if (input.template === null) {
    template = null;
  } else if (input.template && typeof input.template === 'object' && !Array.isArray(input.template)) {
    template = { enabled: !!input.template.enabled, models: sanitizeModels(input.template.models) };
  }

  const out = {
    version: (CUSTOM.version || VERSION || 0) + 1,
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
  return getCustom();
}

module.exports = {
  PRICES,
  CACHE_MULTS,
  normalizeModel,
  priceFor,
  costOf,
  costBreakdown,
  labelFor,
  currency: () => CUSTOM.currency || '$',
  version,
  reloadCustom,
  getCustom,
  saveCustom,
};
