'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'your-grok-sessions-'));
const home = path.join(root, 'grok-home');
const sessions = path.join(home, 'sessions');
const folder = 'D%3A%5CWork%5CDemo';
const sessionId = '01a13fbc-247a-70b2-9742-a92c93cc9208';
const sessionDir = path.join(sessions, folder, sessionId);
const dataDir = path.join(__dirname, '..', 'data');
const claudePricing = path.join(dataDir, 'custom-pricing.json');
const grokPricing = path.join(dataDir, 'grok-custom-pricing.json');
const claudeBefore = fs.existsSync(claudePricing) ? fs.readFileSync(claudePricing) : null;
const grokBefore = fs.existsSync(grokPricing) ? fs.readFileSync(grokPricing) : null;

function restorePricing() {
  if (claudeBefore) fs.writeFileSync(claudePricing, claudeBefore);
  if (grokBefore) fs.writeFileSync(grokPricing, grokBefore);
  else if (fs.existsSync(grokPricing)) fs.unlinkSync(grokPricing);
}

process.env.GROK_HOME = home;
process.env.GROK_SESSIONS_DIR = sessions;

fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(path.join(sessions, 'permission_demo.toml'), 'skip');
fs.writeFileSync(path.join(sessionDir, 'summary.json'), JSON.stringify({
  info: { id: sessionId, cwd: 'D:\\Work\\Demo' },
  generated_title: 'Fixture chat',
  last_turn_summary: 'short preview',
  created_at: '2026-10-15T00:00:00.000Z',
  updated_at: '2026-10-15T01:00:00.000Z',
  head_branch: 'main',
  current_model_id: 'fixture-model',
}));
fs.writeFileSync(path.join(sessionDir, 'signals.json'), JSON.stringify({
  userMessageCount: 1,
  assistantMessageCount: 1,
  contextTokensUsed: 1200,
  avgResponseTimeMs: 1500,
  latencySampleCount: 2,
  primaryModelId: 'fixture-model',
}));
fs.writeFileSync(path.join(sessionDir, 'usage.json'), JSON.stringify({
  updatedAt: '2026-10-15T01:00:00.000Z',
  session: { primaryModelId: 'fixture-model' },
  turns: [{
    endedAt: new Date().toISOString(),
    primaryModelId: 'fixture-model',
    inputTokens: 1000,
    cachedReadTokens: 400,
    outputTokens: 50,
    cacheCreationTokens: 0,
    modelCalls: 3,
    costUsdTicks: 25000000000,
  }],
}));
const ts = Math.floor(Date.now() / 1000);
function line(update, extra) {
  return JSON.stringify({
    timestamp: ts,
    params: Object.assign({ update }, extra || {}),
  });
}
fs.writeFileSync(path.join(sessionDir, 'updates.jsonl'), [
  line({ sessionUpdate: 'user_message_chunk', content: { text: 'hello grok' } }, { _meta: { agentTimestampMs: Date.now() } }),
  line({ sessionUpdate: 'agent_thought_chunk', content: { text: 'thinking' } }),
  line({ sessionUpdate: 'agent_message_chunk', content: { text: 'answer' }, _meta: { modelId: 'fixture-model' } }),
  line({
    sessionUpdate: 'tool_call_update',
    toolCallId: 't1',
    status: 'completed',
    title: 'read_file',
    rawInput: { tool_name: 'read_file', path: 'a.txt' },
    content: [{ content: { text: 'file body' } }],
    _meta: { 'x.ai/tool': { name: 'read_file' } },
  }),
  '{not json',
].join('\n'));
fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({
  grok_version: '1.0.52',
  auth_method: 'session',
  fetched_at: '2026-10-15T00:00:00.000Z',
  identity: 'do-not-leak',
}));
fs.writeFileSync(path.join(home, 'active_sessions.json'), JSON.stringify([
  { session_id: sessionId, pid: process.pid, cwd: 'D:\\Work\\Demo', opened_at: new Date(Date.now() - 60000).toISOString() },
  { session_id: 'dead-session', pid: 2147483647, cwd: 'D:\\Secret\\Hidden', opened_at: new Date().toISOString() },
]));

const grok = require('../lib/grok');

async function run() {
  const listed = grok.listConversations();
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(listed[0].id, sessionId);
  assert.strictEqual(listed[0].title, 'Fixture chat');
  assert.strictEqual(listed[0].cwd, 'D:\\Work\\Demo');
  assert.strictEqual(grok.folderFromKey(listed[0].project), folder);
  assert.strictEqual(grok.projectKey(folder), listed[0].project);
  assert.strictEqual(grok.folderFromKey(grok.projectKey('..')), null);
  assert.strictEqual(grok.folderFromKey(grok.projectKey('nested/evil')), null);
  assert.strictEqual(grok.folderFromKey(grok.projectKey('..\\..')), null);

  const conv = grok.loadConversation(listed[0].project, sessionId);
  assert.deepStrictEqual(conv.messages.map((message) => message.role), ['user', 'assistant', 'tool']);
  assert.strictEqual(conv.messages[0].blocks[0].text, 'hello grok');
  assert.strictEqual(conv.messages[1].blocks.some((block) => block.kind === 'thinking'), true);
  assert.strictEqual(conv.messages[1].blocks.some((block) => block.kind === 'tool_use' && block.name === 'read_file'), true);
  assert.strictEqual(conv.messages[2].blocks[0].kind, 'tool_result');
  assert.strictEqual(conv.messages[2].blocks[0].text, 'file body');
  assert.strictEqual(conv.resumeCommand, "cd 'D:\\Work\\Demo'; grok --resume " + sessionId);
  assert.strictEqual(grok.loadConversation(listed[0].project, '..'), null);
  assert.strictEqual(grok.loadConversation(grok.projectKey('..'), sessionId), null);

  const cost = grok.conversationCost(listed[0].project, sessionId);
  assert.strictEqual(cost.tokens.input, 600);
  assert.strictEqual(cost.tokens.cacheRead, 400);
  assert.strictEqual(cost.tokens.output, 50);
  assert.strictEqual(cost.tokens.total, 1050);
  assert.strictEqual(cost.requests, 3);
  assert.strictEqual(cost.cost, 2.5);
  assert.strictEqual(cost.costBreakdown.total, 2.5);
  assert.strictEqual(cost.avgResponseSec, 1.5);

  const weekly = grok.weeklyModelUsage();
  assert.strictEqual(weekly.entries[0].model, 'fixture-model');
  assert.strictEqual(weekly.entries[0].tokens, 1050);
  assert.strictEqual(weekly.totalTokens, 1050);

  const usage = grok.usageStats();
  assert.strictEqual(usage.source, 'error');
  assert.strictEqual(usage.reason.includes('Grok'), true);

  const live = await grok.getLive({ enabled: true });
  assert.strictEqual(live.count, 1);
  assert.strictEqual(live.sessions[0].cwdLabel, 'Demo');
  assert.strictEqual(live.sessions[0].status, 'idle');
  assert.strictEqual(live.counts.idle, 1);
  assert.strictEqual(live.counts.dead, 1);
  assert.strictEqual(live.version, '1.0.52');
  const liveJson = JSON.stringify(live);
  ['"pid"', 'D:\\Work\\Demo', 'D:\\Secret\\Hidden', 'do-not-leak'].forEach((value) => {
    assert.strictEqual(liveJson.includes(value), false, value);
  });

  const profile = grok.getProfile({ enabled: true, revealIdentity: true });
  assert.strictEqual(profile.identity.displayName, 'Grok');
  assert.strictEqual(profile.identity.seatTier, 'session');
  assert.strictEqual(profile.identity.email.value, null);
  assert.strictEqual(profile.privacy.canRevealIdentity, false);
  assert.strictEqual(profile.companion.startupCount, 1);
  assert.strictEqual(JSON.stringify(profile).includes('do-not-leak'), false);

  const saved = grok.savePricing({
    enabled: true,
    models: { 'fixture-model': { input: 9, output: 9, cacheRead: 0, cacheWrite: 0 } },
    currency: '$',
  });
  assert.strictEqual(saved.enabled, true);
  assert.strictEqual(fs.existsSync(grokPricing), true);
  if (claudeBefore) assert.strictEqual(fs.readFileSync(claudePricing).equals(claudeBefore), true);
  else assert.strictEqual(fs.existsSync(claudePricing), false);
  const repriced = grok.conversationCost(listed[0].project, sessionId);
  assert.strictEqual(repriced.cost, (600 * 9 + 50 * 9) / 1e6);
}

run().then(() => {
  restorePricing();
  fs.rmSync(root, { recursive: true, force: true });
  console.log('grok-sessions.test.js ok');
}).catch((error) => {
  try { restorePricing(); } catch (_) {}
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {}
  console.error(error);
  process.exit(1);
});
