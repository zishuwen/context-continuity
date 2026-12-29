// node tests/dsh-runtime-smoke.mjs <isolated npm project containing @deepseek-ai/dsh@0.4.0-rc.1> [entry.mjs]
// Real DSH services, with in-memory session storage and a scripted model. No user profile or provider.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

if (!process.argv[2]) {
  console.log('SKIP DSH runtime (pass an isolated npm project containing @deepseek-ai/dsh@0.4.0-rc.1)');
  process.exit(0);
}
const fromLab = createRequire(path.resolve(process.argv[2], 'package.json'));
const fromDsh = createRequire(fromLab.resolve('@deepseek-ai/dsh/package.json'));
const version = fromDsh('@deepseek-ai/dsh/package.json').version;
assert.equal(version, '0.4.0-rc.1');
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
const llm = {
  prepareCall(config) { return { config, stream: this.stream }; },
  resolveModelInfo() { return { context: { contextWindow: 32768 }, defaultMaxTokens: 512 }; },
  imageRequestPricing() {},
  async *stream(request) {
    requests.push(request);
    if (request.purpose === 'compaction' && failSummary) throw Error('Scripted summary failure');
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
  const id = 'offline-smoke';
  const { agent, dispose, log } = await open(id);
  try {
    const compactions = () => log.events.filter(e => e.type.startsWith('compaction/'));
    const snapshots = () => log.events
      .filter(e => e.type === 'user/message' && e.data.source?.kind === 'runtime-context')
      .flatMap(e => e.data.source.sections)
      .filter(section => section.name === 'context-continuity');
    const ask = async text => {
      const before = requests.length;
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }));
      await agent.whenIdle();
      assert.equal(log.events.at(-1).type, 'turn/end');
      assert.equal(log.events.at(-1).data.reason.kind, 'completed');
      const turns = requests.slice(before).filter(r => r.purpose !== 'compaction');
      assert.equal(turns.length, 1);
      // The loop suppresses identical snapshots itself. Check that the adapter
      // also withdrew its contribution after the snapshot was committed.
      const assembly = await ctx.systemPrompt.assemble({ agent, session: agent.session });
      assert.ok(!renderContextSections(assembly).some(s => s.name === 'context-continuity'));
      return turns[0].messages.flatMap(m => m.content).map(b => b.text).join('\n');
    };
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
      auto: true, thresholdRatio: 0.2, headroomTokens: 4096, quoteTokens: 0,
    });
    const manualHashes = hashes();
    await ctx.compaction.compactNow(agent, new AbortController().signal);
    verifyPair('manual', manualHashes, await ask('After manual compaction'));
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
    fresh.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Continue' }], source: { kind: 'user' } }));
    await fresh.agent.whenIdle();
    assert.equal(fresh.log.events.at(-1).data.reason.kind, 'completed');
    const request = requests.at(-1);
    assert.equal(request.sessionId, fresh.agent.session.id);
    assert.ok(request.messages.some(m => m.content.some(b => b.text?.includes('Keep {{literal}} unchanged'))));
    assert.equal(rows().length, 5);
  } finally {
    await fresh.dispose();
  }
  console.log('DSH', version, 'Cordis + AgentLoop PASS (scripted LLM, manual, automatic, failure, new session)');
} finally {
  for (const fiber of fibers.reverse()) await fiber.dispose();
  fs.rmSync(cwd, { recursive: true, force: true });
}
