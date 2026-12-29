// node tests/dsh-runtime-smoke.mjs <isolated npm project containing @deepseek-ai/dsh> [entry.mjs]
// Real DSH services, with in-memory session storage and a scripted model. No user profile or provider.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import manifest from '../dsh/package.json' with { type: 'json' };

if (!process.argv[2]) {
  console.log('SKIP DSH runtime (pass an isolated npm project with DSH ' + manifest.engines.dsh + ')');
  process.exit(0);
}
// An empty lab must not silently pick up a different version from its parent.
const anchor = fs.realpathSync(path.resolve(process.argv[2], 'node_modules/@deepseek-ai/dsh/package.json'));
const fromDsh = createRequire(anchor);
const { version } = fromDsh(anchor);
assert.ok(manifest.engines.dsh.split(' || ').includes(version), 'Unsupported DSH ' + version);
const load = name => import(pathToFileURL(fromDsh.resolve('@deepseek-ai/' + name)));
const entry = process.argv[3] ? pathToFileURL(path.resolve(process.argv[3])) : new URL('../dsh/index.mjs', import.meta.url);
const { Context } = await load('cordis');
const { SessionDataService, ArraySessionData } = await load('dsh-session-data');
const { buildSessionHeader, checkSessionLog } = await load('dsh-session');
const { createUserMessage } = await load('dsh-llm');
const { renderContextSections } = await load('dsh-system-prompt');
const ctx = new Context();
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh 集成 '));
process.env.DSH_HOME = path.join(cwd, '.dsh');
const records = ['task_state.md', 'decision_log.md', 'evidence_index.md'];
const recordPath = name => path.join(cwd, 'outputs', name);
const journal = recordPath('context_compaction_events.jsonl');
const rows = () => fs.readFileSync(journal, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const hashes = () => Object.fromEntries(records.map(name => [
  name, createHash('sha256').update(fs.readFileSync(recordPath(name))).digest('hex'),
]));
const fibers = [];
async function use(plugin, options = {}) {
  const fiber = ctx.plugin(plugin, options);
  fibers.push(fiber);
  await fiber;
  assert.equal(fiber.state, 2 /* FiberState.ACTIVE */, 'Plugin failed to start: ' + plugin.name);
}
const requests = [];
let failSummary = false;
let failNextReply = false;
const llm = {
  prepareCall(config) {
    const retryPolicy = {
      mode: 'normal', maxRetries: 1, retryableCodes: ['HTTP_503'],
      initialDelayMs: 1, maxDelayMs: 5, jitterRatio: 0,
    };
    return { config, stream: this.stream, retryPolicy };
  },
  resolveModelInfo() { return { context: { contextWindow: 32768 }, defaultMaxTokens: 512 }; },
  imageRequestPricing() {},
  async *stream(request) {
    requests.push(request);
    if (request.purpose === 'compaction' && failSummary) throw Error('Scripted summary failure');
    if (request.purpose !== 'compaction' && failNextReply) {
      failNextReply = false;
      const failure = { message: 'Scripted transient failure', code: 'HTTP_503' };
      yield { type: 'finish', reason: { kind: 'error', failure } };
      return;
    }
    const text = request.purpose === 'compaction' ? 'Offline summary' : 'Offline answer';
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  },
};
try {
  ctx.provide('llm', llm);
  ctx.provide('fs', {}); // WorkingDirectory requires fs, but this test only reads its projections.
  await use(SessionDataService);
  for (const name of ['session-projection', 'session-store', 'agent', 'system-prompt',
      'working-directory', 'tools', 'skill', 'token-meter', 'agent-loop']) {
    await use((await load('dsh-' + name)).default, name === 'working-directory' ? { defaultDirectory: cwd } : {});
  }
  await use(await load('dsh-tool-registry-native'));
  await use(await load('dsh-llm-retry'));
  await use((await load('dsh-commands')).default);
  await use(await import(entry));
  const skill = await ctx.skills.get('context-continuity', { cwd });
  assert.ok(skill.invocation.modelInvocable && skill.invocation.userInvocable);
  for (const name of records) assert.ok(skill.content.includes(name));
  async function open(id) {
    const log = checkSessionLog(id, buildSessionHeader(id, { cwd }), undefined, undefined, 'snapshot');
    const data = new ArraySessionData(log, ctx.sessionData);
    const handle = await ctx.agents.createFromData(data, {
      agentOptions: { provider: 'offline', model: 'scripted' },
    });
    return { ...handle, log };
  }
  async function askAgent({ agent, log }, text, retry = false) {
    const before = requests.length;
    const eventStart = log.events.length;
    failNextReply = retry;
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }));
    await agent.whenIdle();
    assert.equal(log.events.at(-1).type, 'turn/end');
    assert.equal(log.events.at(-1).data.reason.kind, 'completed');
    const turns = requests.slice(before).filter(r => r.purpose !== 'compaction');
    assert.equal(turns.length, retry ? 2 : 1);
    const contents = turns.map(r => r.messages.flatMap(m => m.content).map(b => b.text).join('\n'));
    if (retry) {
      const events = log.events.slice(eventStart);
      assert.equal(events.filter(e => e.type === 'llm/retry-started').length, 1);
      // A clearing snapshot supersedes the first even when the old text
      // still appears in the request history. Count empty snapshots too.
      const runtime = events.filter(e => e.type === 'user/message' && e.data.source?.kind === 'runtime-context');
      assert.equal(runtime.length, 1, 'Retry superseded or duplicated the recovery snapshot');
      const recovery = runtime[0].data.source.sections.find(s => s.name === 'context-continuity');
      assert.ok(recovery?.text.includes('Keep {{literal}} unchanged'));
      for (const content of contents) assert.ok(content.includes(recovery.text));
    }
    // DSH suppresses identical snapshots. Also check withdrawal at the source.
    const assembly = await ctx.systemPrompt.assemble({ agent, session: agent.session });
    assert.ok(!renderContextSections(assembly).some(s => s.name === 'context-continuity'));
    return contents.at(-1);
  }
  const id = 'offline-smoke';
  const current = await open(id);
  const { agent, dispose, log } = current;
  try {
    const compactions = () => log.events.filter(e => e.type.startsWith('compaction/'));
    const snapshots = () => log.events
      .filter(e => e.type === 'user/message' && e.data.source?.kind === 'runtime-context')
      .flatMap(e => e.data.source.sections)
      .filter(section => section.name === 'context-continuity');
    const ask = (text, retry) => askAgent(current, text, retry);
    function verifyPair(trigger, before, request) {
      const [start, summary, end] = compactions().slice(-3);
      assert.deepEqual([start.type, summary.type, end.type], ['compaction/start', 'compaction/summary', 'compaction/end']);
      const { compactionId } = start.data;
      assert.ok(compactionId);
      assert.equal(summary.data.compactionId, compactionId);
      assert.equal(end.data.compactionId, compactionId);
      assert.equal(end.data.error, undefined);
      const [pre, resume] = rows().slice(-2);
      assert.deepEqual([pre.phase, resume.phase], ['precompact', 'resume']);
      assert.equal(pre.trigger, trigger);
      assert.equal(resume.trigger, 'compact');
      assert.equal(pre.eventId, resume.eventId);
      assert.equal(resume.followsPreCompact, pre.eventId);
      for (const event of [pre, resume]) {
        assert.equal(event.host, 'dsh');
        assert.equal(event.sessionId, id);
        assert.equal(event.compactionId, compactionId);
      }
      assert.deepEqual(pre.stateHashesBeforeHookWrite, before);
      assert.ok(request.includes('completed DeepSeek Harness compaction'));
      assert.ok(request.includes(pre.eventId), 'First model request after compaction lacks event ID');
      assert.ok(request.includes('Keep {{literal}} unchanged'));
      assert.equal(snapshots().filter(s => s.text.includes(pre.eventId)).length, 1);
    }

    // Skill and file initialization work before a compaction backend is loaded.
    for (const name of records) assert.ok(fs.statSync(recordPath(name)).isFile());
    fs.appendFileSync(recordPath('decision_log.md'), '\nKeep {{literal}} unchanged\n');
    await ask('Before compaction. '.repeat(140));
    assert.equal(fs.existsSync(journal), false);
    assert.equal(snapshots().length, 0);

    await use((await load('dsh-compaction-basic')).default, {
      auto: true, thresholdRatio: 0.2, headroomTokens: 4096,
      // Keep this fixture to one pressure transaction. DSH 0.3 retains a
      // tail by default. DSH 0.4 quotes recent dialogue in the summary.
      ...(version === '0.3.0-rc.5' ? { retainTokens: 0 } : { quoteTokens: 0 }),
    });
    const manualHashes = hashes();
    await use(await load('dsh-command-compact'));
    const command = await ctx.commands.execute(agent, '/compact', [], new AbortController().signal);
    assert.equal(command.result.kind, 'success');
    assert.match(command.result.text, /^Compacted /);
    verifyPair('manual', manualHashes, await ask('After manual compaction', true));
    await ask('Fill the context. '.repeat(2000));
    assert.equal(snapshots().length, 1, 'Repeated manual recovery on a later step');
    const autoHashes = hashes();
    verifyPair('auto', autoHashes, await ask('After automatic pressure compaction'));
    assert.equal(rows().length, 4);
    assert.notEqual(rows()[0].eventId, rows()[2].eventId);

    failSummary = true;
    await assert.rejects(ctx.compaction.compactNow(agent, new AbortController().signal), { code: 'summary' });
    const failed = compactions().at(-1);
    assert.equal(failed.type, 'compaction/end');
    assert.ok(failed.data.error);
    await ask('Continue after failed compaction');
    assert.equal(rows().length, 5);
    assert.equal(rows().at(-1).phase, 'precompact');
    assert.equal(rows().at(-1).compactionId, failed.data.compactionId);
    assert.equal(snapshots().length, 2, 'Repeated recovery or injected a failed transaction');
  } finally {
    await dispose();
  }
  const fresh = await open('offline-new-session');
  try {
    await askAgent(fresh, 'Continue', true);
    assert.equal(requests.at(-1).sessionId, fresh.agent.session.id);
    assert.equal(rows().length, 5);
  } finally {
    await fresh.dispose();
  }
  console.log('DSH', version, 'Cordis + AgentLoop PASS (scripted LLM, manual, automatic, failure, retry, new session)');
} finally {
  for (const fiber of fibers.reverse()) await fiber.dispose();
  fs.rmSync(cwd, { recursive: true, force: true });
}
