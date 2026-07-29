'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'your-claude-local-'));
const claudeDir = path.join(root, '.claude');
const profilePath = path.join(root, '.claude.json');

async function run() {
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  fs.writeFileSync(profilePath, JSON.stringify({
    machineID: 'machine-secret',
    userID: 'user-secret',
    githubRepoPaths: { private: ['C:\\Secret'] },
    claudeCodeFirstTokenDate: '2024-01-01T00:00:00.000Z',
    numStartups: 12,
    cachedExtraUsageDisabledReason: 'org_level_disabled',
    oauthAccount: {
      displayName: 'Sample User',
      emailAddress: 'internal-secret@example.com',
      organizationName: 'Private Organization',
      accountUuid: 'account-secret',
      organizationUuid: 'organization-secret',
      billingType: 'subscription',
      subscriptionCreatedAt: '2024-02-01T00:00:00.000Z',
      organizationRateLimitTier: 'default_claude_ai',
      userRateLimitTier: null,
    },
  }));
  fs.writeFileSync(path.join(claudeDir, '.credentials.json'), JSON.stringify({
    claudeAiOauth: { subscriptionType: 'pro', accessToken: 'token-secret' },
  }));
  fs.writeFileSync(path.join(claudeDir, '.last-update-result.json'), JSON.stringify({ version_to: '2.1.220' }));
  fs.writeFileSync(path.join(claudeDir, 'sessions', 'active.json'), JSON.stringify({
    pid: process.pid,
    sessionId: 'abc-123',
    cwd: 'C:\\Work\\Demo',
    status: 'busy',
    name: 'demo-session',
    version: '2.1.220',
    startedAt: Date.now() - 60000,
  }));
  fs.writeFileSync(path.join(claudeDir, 'sessions', 'dead.json'), JSON.stringify({
    pid: 2147483647,
    sessionId: 'dead-123',
    cwd: 'C:\\Work\\Dead',
    status: 'idle',
    startedAt: Date.now(),
  }));
  fs.writeFileSync(path.join(claudeDir, 'sessions', 'invalid.json'), '{');

  process.env.CLAUDE_DIR = claudeDir;
  process.env.CLAUDE_JSON = profilePath;

  const profile = require('../lib/profile');
  const live = require('../lib/live');
  const hidden = profile.getProfile({ enabled: true, revealIdentity: false });
  const hiddenJson = JSON.stringify(hidden);
  ['machine-secret', 'user-secret', 'account-secret', 'organization-secret', 'token-secret', 'C:\\Secret', 'internal-secret@example.com', 'Private Organization']
    .forEach((value) => assert.strictEqual(hiddenJson.includes(value), false));
  assert.strictEqual(hidden.available, true);
  assert.strictEqual(hidden.privacy.canRevealIdentity, false);
  assert.strictEqual(hidden.identity.email.masked, 'i***@example.com');
  assert.strictEqual(hidden.identity.seatTier, 'pro');
  assert.strictEqual(hidden.usage.extraUsageDisabledReason.label, '组织级已禁用');

  const revealed = profile.getProfile({ enabled: true, revealIdentity: true });
  assert.strictEqual(revealed.identity.email.value, 'internal-secret@example.com');
  assert.strictEqual(revealed.identity.organization.value, 'Private Organization');

  const liveData = await live.getLive({
    enabled: true,
    processProbe: { platform: 'test' },
  });
  assert.strictEqual(liveData.count, 1);
  assert.strictEqual(liveData.sessions[0].cwdLabel, 'Demo');
  assert.deepStrictEqual(Object.keys(liveData.sessions[0]).sort(), [
    'cwdLabel', 'name', 'runtimeMs', 'sessionId', 'startedAt', 'status', 'updatedAt', 'version',
  ]);
  const liveJson = JSON.stringify(liveData);
  ['"pid"', 'procStart', 'bridgeSessionId', 'C:\\Work\\Demo'].forEach((value) => assert.strictEqual(liveJson.includes(value), false));

  assert.strictEqual(live._internals.isPidAlive(1, () => { const error = new Error(); error.code = 'EPERM'; throw error; }), true);
  assert.strictEqual(live._internals.isPidAlive(1, () => { const error = new Error(); error.code = 'ESRCH'; throw error; }), false);
  assert.strictEqual(live._internals.isPidAlive(0, () => true), false);
  assert.strictEqual(await live._internals.processMatches(1, '1000', {
    platform: 'win32', kill: () => true, startProbe: () => Promise.resolve('1008'),
  }), true);
  assert.strictEqual(await live._internals.processMatches(2, '1000', {
    platform: 'win32', kill: () => true, startProbe: () => Promise.resolve('200000'),
  }), false);
  assert.strictEqual(profile._internals.maskEmail('x@example.com'), 'x***@example.com');
  assert.strictEqual(profile._internals.maskName('云'), '云***');

  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'live.js'), 'utf8');
  let fetchCount = 0;
  let timerCount = 0;
  let clearCount = 0;
  const context = {
    window: {},
    AbortController,
    setTimeout: () => { timerCount++; return timerCount; },
    clearTimeout: () => { clearCount++; },
    fetch: () => {
      fetchCount++;
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ available: true, sessions: [] }) });
    },
  };
  vm.runInNewContext(source, context);
  const client = context.window.ChatsLive;
  const first = client.refresh();
  const second = client.refresh();
  assert.strictEqual(first, second);
  await first;
  assert.strictEqual(fetchCount, 1);
  client.startPolling();
  client.startPolling();
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(client.isPolling(), true);
  assert.strictEqual(timerCount, 1);
  client.stopPolling();
  assert.strictEqual(client.isPolling(), false);
  assert.strictEqual(clearCount, 1);

  fs.writeFileSync(profilePath, '{broken');
  const future = new Date(Date.now() + 2000);
  fs.utimesSync(profilePath, future, future);
  const stale = profile.getProfile({ enabled: true, revealIdentity: false });
  assert.strictEqual(stale.available, true);
  assert.strictEqual(stale.stale, true);
  assert.strictEqual(stale.identity.email.value, null);
  assert.strictEqual(profile.getProfile({ enabled: false, revealIdentity: true }).available, false);
}

run()
  .then(() => console.log('local data tests passed'))
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
