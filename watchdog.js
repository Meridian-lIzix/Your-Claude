'use strict';

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
let cfg = { host: '127.0.0.1', port: 8788 };
try { cfg = Object.assign(cfg, JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))); } catch (_) {}

const HOST = cfg.host;
const PORT = cfg.port;
const SERVER = path.join(ROOT, 'server.js');
const LOG_DIR = path.join(ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'watchdog.log');
const SRV_LOG = path.join(LOG_DIR, 'server.log');

const HEALTH_INTERVAL_MS = 5000;
const HEALTH_TIMEOUT_MS = 4000;
const MAX_FAILS = 3;
const BACKOFF_BASE = 1000;
const BACKOFF_MAX = 30000;
const GRACE_AFTER_START_MS = 8000;

try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (_) {}

let child = null;
let fails = 0;
let restarts = 0;
let backoff = BACKOFF_BASE;
let lastStart = 0;
let shuttingDown = false;

function ts() { return new Date().toISOString(); }

function log(msg) {
  const line = `[${ts()}] ${msg}\n`;
  try {

    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1_000_000) {
      fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    }
    fs.appendFileSync(LOG_FILE, line);
  } catch (_) {}
  process.stdout.write(line);
}

function openServerLog() {
  try {
    if (fs.existsSync(SRV_LOG) && fs.statSync(SRV_LOG).size > 2_000_000) {
      fs.renameSync(SRV_LOG, SRV_LOG + '.1');
    }
  } catch (_) {}
  return fs.openSync(SRV_LOG, 'a');
}

function startServer() {
  if (shuttingDown) return;
  lastStart = Date.now();
  const out = openServerLog();
  child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    stdio: ['ignore', out, out],
    windowsHide: true,
    detached: false,
  });
  log(`server started (pid ${child.pid}), attempt #${restarts + 1}`);

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    log(`server exited (code=${code}, signal=${signal})`);
    child = null;
    scheduleRestart('process exit');
  });
  child.on('error', (err) => {
    log(`server spawn error: ${err.message}`);
    child = null;
    scheduleRestart('spawn error');
  });
}

function scheduleRestart(reason) {
  if (shuttingDown) return;
  restarts++;
  fails = 0;

  const ranFor = Date.now() - lastStart;
  if (ranFor > 60000) backoff = BACKOFF_BASE;
  const wait = backoff;
  backoff = Math.min(BACKOFF_MAX, Math.round(backoff * 1.7));
  log(`restarting server in ${wait}ms (reason: ${reason})`);
  setTimeout(startServer, wait);
}

function killChild() {
  if (!child) return;
  try {

    child.kill();
    log(`killed unhealthy server (pid ${child.pid})`);
  } catch (e) { log(`kill failed: ${e.message}`); }
  child = null;
}

function probeHealth() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: HOST, port: PORT, path: '/api/health', timeout: HEALTH_TIMEOUT_MS },
      (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => {
          try { resolve(JSON.parse(body).ok === true); }
          catch (_) { resolve(false); }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function healthLoop() {
  if (shuttingDown) return;

  if (!child || Date.now() - lastStart < GRACE_AFTER_START_MS) {
    return setTimeout(healthLoop, HEALTH_INTERVAL_MS);
  }
  const ok = await probeHealth();
  if (ok) {
    if (fails > 0) log('health recovered');
    fails = 0;
    if (Date.now() - lastStart > 60000) backoff = BACKOFF_BASE;
  } else {
    fails++;
    log(`health check failed (${fails}/${MAX_FAILS})`);
    if (fails >= MAX_FAILS) {
      log('server unresponsive — forcing restart');
      killChild();
      scheduleRestart('health failure');
    }
  }
  setTimeout(healthLoop, HEALTH_INTERVAL_MS);
}

function shutdown(sig) {
  shuttingDown = true;
  log(`watchdog shutting down (${sig})`);
  if (child) { try { child.kill(); } catch (_) {} }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

log('==== watchdog online ====');
log(`node=${process.execPath}`);
log(`watching http://${HOST}:${PORT}/api/health`);
startServer();
setTimeout(healthLoop, GRACE_AFTER_START_MS);
