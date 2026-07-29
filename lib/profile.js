'use strict';

const fs = require('fs');
const { CLAUDE_JSON, CREDENTIALS_PATH } = require('./paths');

const DISABLED_REASONS = {
  org_level_disabled: '组织级已禁用',
  user_level_disabled: '账户级已禁用',
  subscription_not_eligible: '当前订阅不可用',
};

let cachedSignature = null;
let cachedSafe = null;
let failedSignature = null;

function fileSignature(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? stat.mtimeMs + ':' + stat.size : 'missing';
  } catch (_) {
    return 'missing';
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/[\u0000-\u001f\u007f]/g, ' ');
  return text ? text.slice(0, maxLength || 160) : null;
}

function isoDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return isNaN(date) ? null : date.toISOString();
}

function maskName(value) {
  const text = cleanText(value, 160);
  if (!text) return null;
  const chars = Array.from(text);
  return chars[0] + (chars.length === 2 ? '*' : '***');
}

function maskEmail(value) {
  const text = cleanText(value, 254);
  if (!text) return null;
  const at = text.lastIndexOf('@');
  if (at <= 0 || at === text.length - 1) return maskName(text);
  return Array.from(text.slice(0, at))[0] + '***' + text.slice(at);
}

function safeInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function buildSafeProfile(raw, credentials) {
  const oauth = raw && raw.oauthAccount && typeof raw.oauthAccount === 'object' ? raw.oauthAccount : {};
  const creds = credentials && credentials.claudeAiOauth && typeof credentials.claudeAiOauth === 'object'
    ? credentials.claudeAiOauth
    : {};
  const email = cleanText(oauth.emailAddress, 254);
  const organization = cleanText(oauth.organizationName, 160);
  const disabledCode = cleanText(raw && raw.cachedExtraUsageDisabledReason, 80);
  return {
    displayName: cleanText(oauth.displayName, 120),
    email,
    emailMasked: maskEmail(email),
    organization,
    organizationMasked: maskName(organization),
    seatTier: cleanText(oauth.seatTier, 80) || cleanText(creds.subscriptionType, 80),
    billingType: cleanText(oauth.billingType, 80),
    subscriptionCreatedAt: isoDate(oauth.subscriptionCreatedAt),
    firstTokenAt: isoDate(raw && raw.claudeCodeFirstTokenDate),
    startupCount: safeInteger(raw && raw.numStartups),
    disabledCode,
    disabledLabel: disabledCode ? (DISABLED_REASONS[disabledCode] || '未提供具体说明') : null,
    organizationRateLimitTier: cleanText(oauth.organizationRateLimitTier, 120),
    userRateLimitTier: cleanText(oauth.userRateLimitTier, 120),
  };
}

function companionDays(firstTokenAt) {
  if (!firstTokenAt) return 0;
  const first = new Date(firstTokenAt);
  if (isNaN(first)) return 0;
  const start = new Date(first.getFullYear(), first.getMonth(), first.getDate()).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.floor((today - start) / 86400000) + 1);
}

function unavailable(reason) {
  return {
    source: 'local',
    available: false,
    reason,
    generatedAt: new Date().toISOString(),
    sourceUpdatedAt: null,
    stale: false,
    privacy: { canRevealIdentity: false },
    identity: null,
    companion: null,
    usage: null,
  };
}

function responseFromSafe(safe, options, sourceUpdatedAt, stale) {
  const reveal = options && options.revealIdentity === true;
  return {
    source: 'local',
    available: true,
    reason: null,
    generatedAt: new Date().toISOString(),
    sourceUpdatedAt,
    stale: !!stale,
    privacy: { canRevealIdentity: reveal },
    identity: {
      displayName: safe.displayName,
      email: { masked: safe.emailMasked, value: reveal ? safe.email : null },
      organization: { masked: safe.organizationMasked, value: reveal ? safe.organization : null },
      seatTier: safe.seatTier,
      billingType: safe.billingType,
      subscriptionCreatedAt: safe.subscriptionCreatedAt,
    },
    companion: {
      firstTokenAt: safe.firstTokenAt,
      days: companionDays(safe.firstTokenAt),
      startupCount: safe.startupCount,
    },
    usage: {
      extraUsageDisabledReason: safe.disabledCode
        ? { code: safe.disabledCode, label: safe.disabledLabel }
        : null,
      organizationRateLimitTier: safe.organizationRateLimitTier,
      userRateLimitTier: safe.userRateLimitTier,
    },
  };
}

function getProfile(options) {
  if (!options || options.enabled === false) return unavailable('disabled');
  const signature = fileSignature(CLAUDE_JSON) + '|' + fileSignature(CREDENTIALS_PATH);
  if (signature !== cachedSignature && signature !== failedSignature) {
    try {
      const raw = readJson(CLAUDE_JSON);
      let credentials = null;
      try { credentials = readJson(CREDENTIALS_PATH); } catch (_) { credentials = null; }
      cachedSafe = buildSafeProfile(raw, credentials);
      cachedSignature = signature;
      failedSignature = null;
    } catch (_) {
      failedSignature = signature;
    }
  }
  if (!cachedSafe) return unavailable('profile-unavailable');
  const sourceSignature = fileSignature(CLAUDE_JSON);
  const mtime = sourceSignature === 'missing' ? null : Number(sourceSignature.split(':')[0]);
  const sourceUpdatedAt = Number.isFinite(mtime) ? new Date(mtime).toISOString() : null;
  return responseFromSafe(cachedSafe, options, sourceUpdatedAt, signature === failedSignature);
}

module.exports = {
  getProfile,
  _internals: { maskEmail, maskName, companionDays, buildSafeProfile },
};
