'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { SESSIONS_DIR, UPDATE_RESULT_PATH } = require('./paths');

const fileCache = new Map();
const processStartCache = new Map();
let updateCache = { signature: null, version: null };

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/[\u0000-\u001f\u007f]/g, ' ');
  return text ? text.slice(0, maxLength || 160) : null;
}

function toIso(value) {
  if (value == null || value === '') return null;
  const date = new Date(typeof value === 'number' ? value : String(value));
  return isNaN(date) ? null : date.toISOString();
}

function isPidAlive(pid, kill) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  const probe = kill || process.kill.bind(process);
  try {
    probe(pid, 0);
    return true;
  } catch (error) {
    if (error && error.code === 'EPERM') return true;
    if (error && error.code === 'ESRCH') return false;
    return null;
  }
}

function cwdLabel(value) {
  const cwd = cleanText(value, 2048);
  if (!cwd) return null;
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  return cleanText(parts[parts.length - 1] || cwd, 120);
}

function processStartTicks(pid) {
  return new Promise((resolve) => {
    execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '(Get-Process -Id ' + pid + ' -ErrorAction Stop).StartTime.Ticks',
    ], { windowsHide: true, timeout: 2000 }, (error, stdout) => {
      if (error) return resolve(null);
      const value = String(stdout || '').trim();
      resolve(/^\d+$/.test(value) ? value : null);
    });
  });
}

async function processMatches(pid, expectedStart, options) {
  const alive = isPidAlive(pid, options && options.kill);
  if (alive !== true) return alive;
  const platform = options && options.platform ? options.platform : process.platform;
  const expected = String(expectedStart == null ? '' : expectedStart).trim();
  if (platform !== 'win32' || !/^\d+$/.test(expected)) return true;
  const key = pid + ':' + expected;
  const now = Date.now();
  const cached = processStartCache.get(key);
  if (cached && cached.expiresAt > now) return cached.promise;
  const probe = options && options.startProbe ? options.startProbe : processStartTicks;
  const promise = Promise.resolve(probe(pid)).then((actual) => {
    const value = String(actual == null ? '' : actual).trim();
    if (!/^\d+$/.test(value)) return null;
    const difference = BigInt(value) - BigInt(expected);
    return (difference < 0n ? -difference : difference) <= 100000n;
  }).catch(() => null);
  processStartCache.set(key, { expiresAt: now + 30000, promise });
  return promise;
}

function readCachedFile(file) {
  const stat = fs.statSync(file);
  const signature = stat.mtimeMs + ':' + stat.size;
  const cached = fileCache.get(file);
  if (cached && cached.signature === signature) return cached.value;
  let value = null;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { value = null; }
  fileCache.set(file, { signature, value });
  return value;
}

function fallbackVersion() {
  let signature = 'missing';
  try {
    const stat = fs.statSync(UPDATE_RESULT_PATH);
    signature = stat.mtimeMs + ':' + stat.size;
  } catch (_) { return null; }
  if (signature === updateCache.signature) return updateCache.version;
  let version = null;
  try {
    const data = JSON.parse(fs.readFileSync(UPDATE_RESULT_PATH, 'utf8'));
    version = cleanText(data.version_to, 40);
  } catch (_) { version = null; }
  updateCache = { signature, version };
  return version;
}

function emptyResult(available, reason, includeVersion) {
  return {
    source: 'local',
    available,
    reason: reason || null,
    generatedAt: new Date().toISOString(),
    pollAfterMs: 4000,
    version: includeVersion === false ? null : fallbackVersion(),
    count: 0,
    counts: { running: 0, busy: 0, idle: 0, unknown: 0, invalid: 0, dead: 0 },
    sessions: [],
  };
}

async function getLive(options) {
  if (!options || options.enabled === false) return emptyResult(false, 'disabled', false);
  let entries;
  try {
    entries = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true });
  } catch (error) {
    return error && error.code === 'ENOENT' ? emptyResult(true, null) : emptyResult(false, 'sessions-unavailable');
  }
  const seen = new Set();
  const counts = { running: 0, busy: 0, idle: 0, unknown: 0, invalid: 0, dead: 0 };
  const sessions = [];
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
    const file = path.join(SESSIONS_DIR, entry.name);
    seen.add(file);
    let raw;
    try { raw = readCachedFile(file); } catch (_) { raw = null; }
    if (!raw || typeof raw !== 'object') { counts.invalid++; continue; }
    const pid = Number(raw.pid);
    if (!Number.isSafeInteger(pid) || pid <= 0) { counts.invalid++; continue; }
    candidates.push({ raw, pid });
  }
  const liveStates = await Promise.all(candidates.map((candidate) =>
    processMatches(candidate.pid, candidate.raw.procStart, options.processProbe)));
  for (let index = 0; index < candidates.length; index++) {
    const raw = candidates[index].raw;
    const alive = liveStates[index];
    if (alive === false) { counts.dead++; continue; }
    if (alive !== true) { counts.invalid++; continue; }
    const sessionId = cleanText(raw.sessionId, 160);
    if (!sessionId || !/^[A-Za-z0-9._-]+$/.test(sessionId)) { counts.invalid++; continue; }
    const status = raw.status === 'busy' || raw.status === 'idle' ? raw.status : 'unknown';
    const startedAt = toIso(raw.startedAt);
    const updatedAt = toIso(raw.updatedAt || raw.statusUpdatedAt);
    const startedMs = startedAt ? new Date(startedAt).getTime() : Date.now();
    const safe = {
      sessionId,
      name: cleanText(raw.name, 120),
      cwdLabel: cwdLabel(raw.cwd),
      status,
      version: cleanText(raw.version, 40),
      startedAt,
      updatedAt,
      runtimeMs: Math.max(0, Date.now() - startedMs),
    };
    counts.running++;
    counts[status]++;
    sessions.push(safe);
  }
  for (const file of fileCache.keys()) {
    if (!seen.has(file)) fileCache.delete(file);
  }
  sessions.sort((a, b) => String(a.startedAt || '').localeCompare(String(b.startedAt || '')));
  const newest = sessions.slice().sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    .find((session) => session.version);
  return {
    source: 'local',
    available: true,
    reason: null,
    generatedAt: new Date().toISOString(),
    pollAfterMs: 4000,
    version: fallbackVersion() || (newest && newest.version) || null,
    count: sessions.length,
    counts,
    sessions,
  };
}

module.exports = {
  getLive,
  _internals: { isPidAlive, processMatches, cwdLabel, toIso },
};
