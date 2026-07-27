'use strict';

const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, '..', 'data', 'extra-usage.json');

const EMPTY = {
  version: 1,
  currency: 'USD',
  exponent: 2,
  archivedCredits: 0,
  currentCredits: 0,
  periods: 0,
  firstSeenAt: null,
  updatedAt: null,
};

let store = null;

function load() {
  if (store) return store;
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    store = {
      version: 1,
      currency: typeof parsed.currency === 'string' ? parsed.currency : 'USD',
      exponent: int(parsed.exponent, 2),
      archivedCredits: int(parsed.archivedCredits, 0),
      currentCredits: int(parsed.currentCredits, 0),
      periods: int(parsed.periods, 0),
      firstSeenAt: parsed.firstSeenAt || null,
      updatedAt: parsed.updatedAt || null,
    };
  } catch (_) {
    store = Object.assign({}, EMPTY);
  }
  return store;
}

function int(v, fallback) {
  const n = Math.floor(Number(v));
  return isFinite(n) && n >= 0 ? n : fallback;
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (_) {}
}

function toAmount(credits, exponent) {
  return credits / Math.pow(10, exponent);
}

function summary() {
  const s = load();
  const total = s.archivedCredits + s.currentCredits;
  return {
    currency: s.currency,
    exponent: s.exponent,
    currentCredits: s.currentCredits,
    archivedCredits: s.archivedCredits,
    totalCredits: total,
    currentAmount: toAmount(s.currentCredits, s.exponent),
    archivedAmount: toAmount(s.archivedCredits, s.exponent),
    totalAmount: toAmount(total, s.exponent),
    periods: s.periods,
    firstSeenAt: s.firstSeenAt,
    updatedAt: s.updatedAt,
  };
}

function observe(input) {
  const s = load();
  const raw = input ? input.credits : null;
  if (raw == null || raw === '') return summary();
  const credits = Math.floor(Number(raw));
  if (!isFinite(credits) || credits < 0) return summary();

  if (input && typeof input.currency === 'string' && input.currency) s.currency = input.currency;
  const exponent = int(input && input.exponent, s.exponent);
  if (exponent !== s.exponent) s.exponent = exponent;

  const now = new Date().toISOString();
  let dirty = false;

  if (credits < s.currentCredits) {
    s.archivedCredits += s.currentCredits;
    s.periods += 1;
    s.currentCredits = credits;
    dirty = true;
  } else if (credits > s.currentCredits) {
    s.currentCredits = credits;
    dirty = true;
  }

  if (!s.firstSeenAt && credits > 0) { s.firstSeenAt = now; dirty = true; }
  if (dirty) {
    s.updatedAt = now;
    persist();
  }
  return summary();
}

module.exports = { observe, summary };
