'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const extraLedger = require('./extra-usage');

const OFFICIAL_TTL = 60 * 1000;

function readCredentials() {
  try {
    const p = path.join(os.homedir(), '.claude', '.credentials.json');
    const d = JSON.parse(fs.readFileSync(p, 'utf8'));
    return d.claudeAiOauth || null;
  } catch (_) { return null; }
}

function readCredsMeta() {
  const c = readCredentials();
  return c ? { subscriptionType: c.subscriptionType || null, rateLimitTier: c.rateLimitTier || null } : {};
}

function httpsGetJson(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const req = https.request(
      { hostname: u.hostname, path: u.pathname + u.search, method: 'GET', headers },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('bad json')); }
          } else {
            reject(new Error('HTTP ' + res.statusCode));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

let officialCache = { at: 0, data: null, err: null, creds: null };

async function fetchOfficial() {
  const now = Date.now();
  if (now - officialCache.at < OFFICIAL_TTL && (officialCache.data || officialCache.err)) {
    return officialCache;
  }
  const creds = readCredentials();
  const credMeta = creds ? { subscriptionType: creds.subscriptionType || null, rateLimitTier: creds.rateLimitTier || null } : null;
  if (!creds || !creds.accessToken) {
    officialCache = { at: now, data: null, err: 'no-credentials', creds: credMeta };
    return officialCache;
  }
  if (creds.expiresAt && now > creds.expiresAt) {
    officialCache = { at: now, data: null, err: 'token-expired', creds: credMeta };
    return officialCache;
  }
  try {
    const j = await httpsGetJson('https://api.anthropic.com/api/oauth/usage', {
      'Authorization': 'Bearer ' + creds.accessToken,
      'anthropic-beta': 'oauth-2025-04-20',
      'anthropic-version': '2023-06-01',
      'User-Agent': 'claude-cli/2.1.178 (external, claude-chats-visualizer)',
      'Accept': 'application/json',
    }, 15000);
    officialCache = { at: now, data: j, err: null, creds: credMeta };
  } catch (e) {
    officialCache = { at: now, data: null, err: String((e && e.message) || e), creds: credMeta };
  }
  return officialCache;
}

function sevFromLimits(limits, group) {
  if (!Array.isArray(limits)) return null;
  const m = limits.find((l) => l && l.group === group);
  return m || null;
}

function modelFamilyFromLimit(limit) {
  const scope = limit && limit.scope;
  const model = scope && scope.model;
  const name = [model && model.id, model && model.display_name, scope && scope.model_id]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const match = name.match(/(?:^|[^a-z])(opus|sonnet|fable)(?:[^a-z]|$)/);
  return match ? match[1] : null;
}

function scopedWeeklyModels(limits) {
  const out = {};
  if (!Array.isArray(limits)) return out;
  for (const limit of limits) {
    if (!limit || limit.kind !== 'weekly_scoped') continue;
    const family = modelFamilyFromLimit(limit);
    if (!family) continue;
    const value = limit.percent != null ? limit.percent : limit.utilization;
    if (value != null) out[family] = num(value);
  }
  return out;
}

function modelPercent(value, fallback) {
  if (value && value.utilization != null) return num(value.utilization);
  return fallback != null ? fallback : null;
}

function moneyAmount(v) {
  if (v == null) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string') { const n = +v; return isFinite(n) ? n : null; }
  if (typeof v === 'object' && v.amount_minor != null) {
    const n = +v.amount_minor;
    if (!isFinite(n)) return null;
    return n / Math.pow(10, v.exponent != null ? +v.exponent || 0 : 2);
  }
  return null;
}

async function usageStats() {
  const nowMs = Date.now();
  const out = {
    generatedAt: new Date(nowMs).toISOString(),
    account: readCredsMeta(),
  };

  const off = await fetchOfficial();
  if (off.creds) out.account = off.creds;

  if (!off.data) {
    out.source = 'error';
    out.reason = off.err || 'unavailable';
    out.session = null;
    out.weekly = null;
    out.weeklyByModel = null;
    out.spend = null;
    out.extraUsage = { isEnabled: false, utilization: null, usedCredits: null, monthlyLimit: null,
      currency: null, disabledReason: null, exponent: 2, accumulated: extraLedger.summary() };
    return out;
  }

  const d = off.data;
  const fh = d.five_hour || {};
  const sd = d.seven_day || {};
  const sessLim = sevFromLimits(d.limits, 'session');
  const weekLim = sevFromLimits(d.limits, 'weekly');
  const spend = d.spend || {};
  const used = spend.used || {};
  const usedUsd = moneyAmount(spend.used);
  const limitUsd = moneyAmount(spend.limit);
  const ex = d.extra_usage || {};
  const scopedModels = scopedWeeklyModels(d.limits);

  out.source = 'official';
  out.reason = null;
  out.session = {
    percent: num(fh.utilization), resetsAt: fh.resets_at || null,
    severity: (sessLim && sessLim.severity) || 'normal', basis: 'official',
  };
  out.weekly = {
    percent: num(sd.utilization), resetsAt: sd.resets_at || null,
    severity: (weekLim && weekLim.severity) || 'normal',
    isActive: weekLim ? !!weekLim.is_active : false, basis: 'official',
  };
  out.weeklyByModel = {
    opus: modelPercent(d.seven_day_opus, scopedModels.opus),
    sonnet: modelPercent(d.seven_day_sonnet, scopedModels.sonnet),
    fable: modelPercent(d.seven_day_fable, scopedModels.fable),
  };
  out.spend = {
    enabled: !!spend.enabled, usedUsd, limitUsd,
    percent: num(spend.percent), severity: spend.severity || 'normal',
  };
  const exponent = used.exponent != null ? +used.exponent : 2;
  out.extraUsage = {
    isEnabled: !!ex.is_enabled, utilization: ex.utilization != null ? num(ex.utilization) : null,
    usedCredits: ex.used_credits != null ? ex.used_credits : null,
    monthlyLimit: ex.monthly_limit != null ? ex.monthly_limit : null,
    currency: ex.currency || null, disabledReason: ex.disabled_reason || null,
    exponent,
    accumulated: extraLedger.observe({
      credits: ex.used_credits != null ? ex.used_credits : (usedUsd != null ? Math.round(usedUsd * Math.pow(10, exponent)) : null),
      currency: ex.currency || 'USD',
      exponent,
    }),
  };
  return out;
}

function num(v) { const n = +v; return isFinite(n) ? n : 0; }
function sevForPct(p) { return p > 0.85 ? 'critical' : p > 0.6 ? 'warning' : 'normal'; }

module.exports = { usageStats };
