'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); }
catch (_) {
  console.log('agy-sessions.test.js skipped (node:sqlite unavailable)');
  process.exit(0);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'your-agy-sessions-'));
const home = path.join(root, 'gemini-home');
const dataDir = path.join(__dirname, '..', 'data');
const pricingFiles = ['custom-pricing.json', 'grok-custom-pricing.json', 'agy-custom-pricing.json']
  .map((name) => path.join(dataDir, name));
const pricingBefore = pricingFiles.map((file) => (fs.existsSync(file) ? fs.readFileSync(file) : null));

function restorePricing() {
  pricingFiles.forEach((file, i) => {
    if (pricingBefore[i]) fs.writeFileSync(file, pricingBefore[i]);
    else if (fs.existsSync(file)) fs.unlinkSync(file);
  });
}

process.env.GEMINI_HOME = home;
delete process.env.AGY_DATA_DIR;

const ID_A = 'aaaaaaaa-1111-2222-3333-444444444444';
const ID_B = 'bbbbbbbb-1111-2222-3333-444444444444';
const ID_C = 'cccccccc-1111-2222-3333-444444444444';
const T0 = Date.now() - 60000;
const iso = (offsetSec) => new Date(T0 + offsetSec * 1000).toISOString();
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '+00:00');

function writeTranscript(dir, id, records, mtime) {
  const logs = path.join(dir, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const body = records.map((r) => JSON.stringify(r)).concat(['{not json']).join('\n');
  fs.writeFileSync(path.join(logs, 'transcript.jsonl'), body);
  fs.writeFileSync(path.join(logs, 'transcript_full.jsonl'), body);
  if (mtime) {
    for (const name of ['transcript.jsonl', 'transcript_full.jsonl']) fs.utimesSync(path.join(logs, name), mtime, mtime);
  }
}

function makeDb(dir, rows) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'conversation_summaries.db'));
  db.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text NOT NULL DEFAULT '', preview text NOT NULL DEFAULT '', step_count integer NOT NULL DEFAULT 0, last_modified_time datetime NOT NULL, workspace_uris text NOT NULL DEFAULT '', status text NOT NULL DEFAULT '', parent_conversation_id text NOT NULL DEFAULT '', not_fully_idle numeric NOT NULL DEFAULT 0, killed numeric NOT NULL DEFAULT 0, last_user_input_time datetime NOT NULL, app_data_dir text NOT NULL DEFAULT '')");
  const insert = db.prepare('INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, parent_conversation_id, not_fully_idle, killed, last_user_input_time, app_data_dir) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const r of rows) {
    insert.run(r.id, r.title, r.preview || '', 5, sqlTime(r.modified), r.workspace, r.status, '', r.busy ? 1 : 0, 0, sqlTime(r.modified - 5000), r.appDataDir);
  }
  db.close();
}

const antigravity = path.join(home, 'antigravity');
const cli = path.join(home, 'antigravity-cli');

// A: DB title + workspace, with thinking / tool call / tool result / system / error steps
writeTranscript(antigravity, ID_A, [
  { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: iso(0),
    content: '<USER_REQUEST>\nhello gemini\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nsecret-meta\n</ADDITIONAL_METADATA>' },
  { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(5), model: 'gemini-4-neon-high',
    input_tokens: 1000, cache_read_tokens: 4000, output_tokens: 200, thinking: 'pondering', content: 'answer',
    tool_calls: [{ name: 'run_command', args: { CommandLine: '"dir"' } }] },
  { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: iso(8), content: 'file body' },
  { step_index: 3, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', content: 'hidden system reminder' },
  { step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(12), model: 'gemini-4-neon-high',
    input_tokens: 500, cache_read_tokens: 5000, output_tokens: 100, content: 'done' },
  { step_index: 5, source: 'SYSTEM', type: 'ERROR_MESSAGE', status: 'DONE', created_at: iso(13), error: 'boom' },
]);
// duplicate of A in the CLI dir with an older transcript: the newer copy must win
writeTranscript(cli, ID_A, [
  { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: iso(0), content: 'old copy' },
], new Date(Date.now() - 3600 * 1000));
// B: CLI session, running, annotation title, tokens on a second model
writeTranscript(cli, ID_B, [
  { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: iso(20), content: 'cli question' },
  { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: iso(24), model: 'gemini-2.5-flash',
    input_tokens: 100, cache_read_tokens: 0, output_tokens: 50, content: 'cli answer' },
]);
fs.mkdirSync(path.join(cli, 'annotations'), { recursive: true });
fs.writeFileSync(path.join(cli, 'annotations', ID_B + '.pbtxt'), 'title:"CLI Annot \\"Quoted\\"" plan_execute:true');
// C: no summary row at all -> no workspace, title from first prompt
writeTranscript(antigravity, ID_C, [
  { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: iso(30), content: '<USER_REQUEST>only a prompt</USER_REQUEST>' },
]);

makeDb(antigravity, [
  { id: ID_A, title: 'Fixture DB Title', workspace: '["file:///c%3A/Users/Demo/Work%20Dir"]', status: 'CASCADE_RUN_STATUS_IDLE', modified: Date.now(), appDataDir: 'antigravity' },
]);
makeDb(cli, [
  { id: ID_B, title: '', workspace: '["file:///D%3A/Work/Live%20Proj"]', status: 'CASCADE_RUN_STATUS_RUNNING', busy: true, modified: Date.now() - 2000, appDataDir: 'antigravity-cli' },
]);
fs.mkdirSync(path.join(antigravity, 'daemon'), { recursive: true });
fs.writeFileSync(path.join(antigravity, 'daemon', 'hub_1234.json'), JSON.stringify({
  pid: process.pid, httpsPort: 50443, httpPort: 50080, lsVersion: '1.2.3', csrfToken: 'secret-token',
}));

const agy = require('../lib/agy');

async function run() {
  // ----- list -----
  const listed = agy.listConversations();
  assert.strictEqual(listed.length, 3, 'duplicate ids across dirs must be deduplicated');
  const a = listed.find((c) => c.id === ID_A);
  const b = listed.find((c) => c.id === ID_B);
  const c = listed.find((c) => c.id === ID_C);
  assert.strictEqual(a.project, 'antigravity');
  assert.strictEqual(a.title, 'Fixture DB Title');
  assert.strictEqual(a.cwd, 'C:\\Users\\Demo\\Work Dir');
  assert.strictEqual(a.messageCount, 3);
  assert.strictEqual(b.project, 'antigravity-cli');
  assert.strictEqual(b.title, 'CLI Annot "Quoted"');
  assert.strictEqual(b.cwd, 'D:\\Work\\Live Proj');
  assert.strictEqual(c.title, 'only a prompt');
  assert.strictEqual(c.cwd, 'Antigravity');

  // ----- conversation -----
  const conv = agy.loadConversation('antigravity', ID_A);
  assert.deepStrictEqual(conv.messages.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant', 'tool']);
  assert.strictEqual(conv.messages[0].blocks[0].text, 'hello gemini');
  assert.strictEqual(JSON.stringify(conv).includes('secret-meta'), false);
  assert.strictEqual(JSON.stringify(conv).includes('hidden system reminder'), false);
  assert.strictEqual(conv.messages[1].blocks.some((x) => x.kind === 'thinking'), true);
  assert.strictEqual(conv.messages[1].blocks.some((x) => x.kind === 'text' && x.text === 'answer'), true);
  assert.strictEqual(conv.messages[1].blocks.some((x) => x.kind === 'tool_use' && x.name === 'run_command'), true);
  assert.strictEqual(conv.messages[1].model, 'gemini-4-neon-high');
  assert.strictEqual(conv.messages[2].blocks[0].kind, 'tool_result');
  assert.strictEqual(conv.messages[2].blocks[0].text, 'file body');
  assert.strictEqual(conv.messages[2].blocks[0].isError, false);
  assert.strictEqual(conv.messages[4].blocks[0].isError, true);
  assert.strictEqual(conv.messages[4].blocks[0].text.includes('boom'), true);
  assert.strictEqual(conv.resumeCommand, "cd 'C:\\Users\\Demo\\Work Dir'; agy --resume " + ID_A);
  assert.strictEqual(agy.loadConversation('antigravity', ID_C).resumeCommand, 'agy --resume ' + ID_C);
  assert.strictEqual(agy.loadConversation('antigravity-cli', ID_B).resumeCommand, "cd 'D:\\Work\\Live Proj'; agy --resume " + ID_B);

  // ----- path traversal / invalid ids -----
  assert.strictEqual(agy.loadConversation('..', ID_A), null);
  assert.strictEqual(agy.loadConversation('antigravity', '..'), null);
  assert.strictEqual(agy.loadConversation('antigravity', '../antigravity-cli'), null);
  assert.strictEqual(agy.loadConversation('antigravity', 'a/b'), null);
  assert.strictEqual(agy.loadConversation('nope', ID_A), null);
  assert.strictEqual(agy.conversationCost('antigravity', '..'), null);

  // ----- cost: input_tokens is already non-cached -----
  const cost = agy.conversationCost('antigravity', ID_A);
  assert.strictEqual(cost.tokens.input, 1500);
  assert.strictEqual(cost.tokens.output, 300);
  assert.strictEqual(cost.tokens.cacheRead, 9000);
  assert.strictEqual(cost.tokens.total, 10800);
  assert.strictEqual(cost.requests, 2);
  assert.strictEqual(cost.peakContext, 5500);
  assert.strictEqual(cost.model, 'gemini-4-neon-high');
  assert.strictEqual(cost.avgResponseSec, 4.5);
  const expected = (1500 * 2.5 + 300 * 15 + 9000 * 0.25) / 1e6;
  assert.ok(Math.abs(cost.cost - expected) < 1e-12, 'built-in cost ' + cost.cost + ' vs ' + expected);
  assert.ok(Math.abs(cost.costBreakdown.total - expected) < 1e-12);
  assert.strictEqual(cost.costBreakdown.priced, true);

  // ----- analytics -----
  const stats = agy.globalStats({ rangeDays: 'all' });
  assert.strictEqual(stats.totals.tokens, 10950);
  assert.strictEqual(stats.totals.conversations, 2);
  assert.strictEqual(stats.byModel.length, 2);
  const weekly = agy.weeklyModelUsage();
  assert.strictEqual(weekly.entries[0].model, 'gemini-4-neon-high');
  assert.strictEqual(weekly.entries[0].tokens, 10800);
  assert.strictEqual(weekly.totalTokens, 10950);
  const insights = agy.usageInsights({ range: 'all' });
  assert.strictEqual(insights.overview.sessions, 3);
  assert.strictEqual(agy.modelInventory().length, 2);
  assert.strictEqual(agy.usageStats().source, 'error');
  assert.strictEqual(agy.usageStats().reason.includes('Gemini'), true);

  // ----- live: whitelisted fields only -----
  const live = await agy.getLive({ enabled: true });
  assert.strictEqual(live.count, 1);
  assert.strictEqual(live.version, '1.2.3');
  assert.strictEqual(live.sessions[0].sessionId, ID_B);
  assert.strictEqual(live.sessions[0].status, 'busy');
  assert.strictEqual(live.sessions[0].cwdLabel, 'Live Proj');
  assert.deepStrictEqual(Object.keys(live.sessions[0]).sort(),
    ['cwdLabel', 'name', 'runtimeMs', 'sessionId', 'startedAt', 'status', 'updatedAt', 'version']);
  const liveJson = JSON.stringify(live);
  ['secret-token', 'csrfToken', '"pid"', 'httpPort', 'D:\\\\Work'].forEach((value) => {
    assert.strictEqual(liveJson.includes(value), false, value);
  });
  assert.strictEqual((await agy.getLive({ enabled: false })).available, false);

  // ----- profile -----
  const profile = agy.getProfile({ enabled: true, revealIdentity: true });
  assert.strictEqual(profile.identity.displayName, 'Gemini (AGY)');
  assert.strictEqual(profile.identity.email.value, null);
  assert.strictEqual(profile.privacy.canRevealIdentity, false);
  assert.strictEqual(profile.companion.startupCount, 3);
  assert.strictEqual(JSON.stringify(profile).includes('secret-token'), false);
  assert.strictEqual(agy.getProfile({ enabled: false }).available, false);

  // ----- pricing isolation -----
  const view = agy.pricingView();
  assert.strictEqual(view.builtin.some((row) => row.model === 'gemini-4-neon-high'), true);
  const saved = agy.savePricing({
    enabled: true,
    models: { 'gemini-4-neon-high': { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 } },
    currency: '$',
  });
  assert.strictEqual(saved.enabled, true);
  assert.strictEqual(fs.existsSync(pricingFiles[2]), true);
  [0, 1].forEach((i) => {
    if (pricingBefore[i]) assert.strictEqual(fs.readFileSync(pricingFiles[i]).equals(pricingBefore[i]), true);
    else assert.strictEqual(fs.existsSync(pricingFiles[i]), false);
  });
  const repriced = agy.conversationCost('antigravity', ID_A);
  assert.ok(Math.abs(repriced.cost - (1500 * 10 + 300 * 10) / 1e6) < 1e-12);
}

run().then(() => {
  restorePricing();
  fs.rmSync(root, { recursive: true, force: true });
  console.log('agy-sessions.test.js ok');
}).catch((error) => {
  try { restorePricing(); } catch (_) { /* ignore */ }
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  console.error(error);
  process.exit(1);
});
