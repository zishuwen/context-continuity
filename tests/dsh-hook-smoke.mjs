import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { apply, name } from '../dsh/index.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'DSH 中文 '));
const root = path.join(temp, '项目 A');
const outputs = path.join(root, 'outputs');
const files = ['task_state.md', 'decision_log.md', 'evidence_index.md'];
const state = path.join(outputs, files[0]);
const events = path.join(outputs, 'context_compaction_events.jsonl');
const read = file => fs.readFileSync(file, 'utf8');
const rows = () => read(events).trim().split(/\r?\n/).map(JSON.parse);
const hashes = () => Object.fromEntries(files.map(file => [file,
  createHash('sha256').update(fs.readFileSync(path.join(outputs, file))).digest('hex')]));
const listeners = new Map();
let skill, prompt;
apply({
  skills: { register(entry) { skill = entry; } },
  systemPrompt: { context(entry) { prompt = entry; } },
  workingDirectory: {
    get: session => session.cwd ?? temp,
    host: session => session.remote,
  },
  on(key, callback) { listeners.set(key, callback); },
});
const open = (id, cwd, remote) => {
  const session = { id, header: { cwd }, cwd, remote };
  listeners.get('agent/created')({ agent: { session }, source: 'startup' });
  return session;
};
const text = session => prompt.text({ session });
function send(session, type, data) {
  listeners.get('session/event')(session, { type, data });
}
function compact(session, phase, compactionId, turn = null, extra = {}) {
  send(session, 'compaction/' + phase, { compactionId, ...(phase === 'summary' ? {} : { turn }), ...extra });
}
function acknowledge(session, value) {
  send(session, 'user/message', { source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name, text: value }] } });
}

try {
  assert.equal(skill.name, name);
  assert.equal(skill.source, 'runtime');
  assert.match(skill.content, /outputs\/decision_log\.md/);
  assert.doesNotMatch(skill.content, /ctx_resume|ctx_search/);
  assert.equal(prompt.interpolate, false);
  assert.equal(text(), '');
  fs.mkdirSync(root);
  open('no-workspace');
  open('remote', root, { id: 'elsewhere' });
  assert.ok(!fs.existsSync(outputs) && !fs.existsSync(path.join(temp, 'outputs')));
  fs.mkdirSync(path.join(temp, 'outputs'));
  fs.writeFileSync(path.join(temp, 'outputs', files[0]), 'PARENT_PRIVATE');

  // No backend is a valid configuration. Neither a parent nor a deployment
  // directory should receive project data or contribute startup context.
  const a = open('shared', root);
  assert.deepEqual(fs.readdirSync(outputs).sort(), [...files].sort());
  assert.equal(text(a), '');
  assert.ok(!fs.existsSync(events));
  const before = 'User note with trailing spaces   ' + '\r\n{{literal}}\r\n\r\n';
  fs.writeFileSync(state, before);
  fs.unlinkSync(path.join(outputs, files[1]));
  const b = open('other', root);
  assert.ok(fs.existsSync(path.join(outputs, files[1])));
  assert.equal(read(state), before);
  assert.match(text(b), /\{\{literal\}\}/);
  assert.doesNotMatch(text(b), /PARENT_PRIVATE/);
  acknowledge(b, text(b));

  // A summary is not a committed transaction. Pair by session AND ID, even
  // with interleaved hosts. Preserve user bytes on both sides of the block.
  const initial = hashes();
  compact(a, 'start', 'one');
  compact(a, 'start', 'one');
  assert.deepEqual(rows()[0].stateHashesBeforeHookWrite, initial);
  assert.equal(rows().length, 1);
  compact(b, 'summary', 'one');
  compact(a, 'summary', 'wrong');
  compact(a, 'end', 'wrong');
  assert.equal(text(a), '');
  compact(b, 'start', 'one', 4);
  compact(a, 'summary', 'one');
  compact(b, 'summary', 'one');
  assert.equal(text(a), '');
  const hook = path.resolve(import.meta.dirname, '../hooks/context-continuity-hook.mjs');
  function codex(event) {
    const res = spawnSync(process.execPath, [hook], { cwd: root, encoding: 'utf8',
      env: { ...process.env, HOME: temp, USERPROFILE: temp, CODEX_HOME: temp },
      input: JSON.stringify({ cwd: root, hook_event_name: event, source: 'compact', session_id: 'shared' }) });
    assert.equal(res.status, 0, res.stderr);
  }
  codex('PreCompact');
  const tail = '\n  user postscript\r\n';
  fs.appendFileSync(state, tail);
  const beforeEnd = hashes();
  compact(a, 'end', 'one');
  compact(a, 'end', 'one');
  compact(b, 'end', 'one', 4);
  codex('SessionStart');
  const [manual, auto, cx, done, doneB, doneCx] = rows();
  assert.equal(rows().length, 6);
  assert.equal(manual.host, 'dsh');
  assert.equal(manual.trigger, 'manual');
  assert.equal(auto.trigger, 'auto');
  assert.equal(auto.turnId, '4');
  assert.equal(done.compactionId, 'one');
  assert.deepEqual(done.stateHashesBeforeHookWrite, beforeEnd);
  assert.equal(new Set([manual.eventId, auto.eventId, cx.eventId]).size, 3);
  for (const [start, end] of [[manual, done], [auto, doneB], [cx, doneCx]]) {
    assert.equal(end.eventId, start.eventId);
    assert.equal(end.followsPreCompact, start.eventId);
    assert.equal(end.host, start.host);
  }
  assert.ok(read(state).startsWith(before));
  assert.ok(read(state).endsWith(tail));
  const pending = text(a);
  assert.ok(pending.includes(done.eventId));
  assert.doesNotMatch(pending, /ctx_resume|ctx_search/);
  assert.equal(text(a), pending);
  acknowledge(a, text(b));
  assert.equal(text(a), pending);
  acknowledge(a, pending);
  assert.equal(text(a), '');
  assert.ok(text(b).includes(doneB.eventId));
  acknowledge(b, text(b));

  for (const id of ['incomplete', 'no-summary', 'wrong-turn', 'failed']) {
    compact(a, 'start', id);
    if (id !== 'no-summary') compact(a, 'summary', id);
    if (id !== 'incomplete') compact(a, 'end', id, id === 'wrong-turn' ? 3 : null, id === 'failed' ? { error: '' } : {});
    assert.equal(text(a), '');
  }
  compact(a, 'end', 'incomplete');
  assert.equal(rows().filter(row => row.phase === 'resume').length, 3);

  compact(a, 'start', 'move');
  const second = path.join(temp, 'new');
  fs.mkdirSync(second);
  a.cwd = second;
  send(a, 'workspace-root/change', { cwd: second });
  compact(a, 'summary', 'move');
  compact(a, 'end', 'move');
  assert.equal(text(a), '');
  assert.ok(!fs.existsSync(path.join(second, 'outputs', path.basename(events))));
  const link = path.join(temp, 'linked');
  fs.mkdirSync(link);
  fs.symlinkSync(outputs, path.join(link, 'outputs'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(text(open('link', link)), '');
  console.log('DSH offline lifecycle, isolation and failure handling PASS', process.platform);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
