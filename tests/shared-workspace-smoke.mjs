import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-host-'));
const env = { ...process.env, HOME: cwd, USERPROFILE: cwd,
  CODEX_HOME: path.join(cwd, 'cx'), CLAUDE_CONFIG_DIR: path.join(cwd, 'cc') };
const script = path.resolve(import.meta.dirname, '../hooks/context-continuity-hook.mjs');
function run(host, source) {
  const args = host === 'claude' ? [script, '--host=claude'] : [script];
  const input = { cwd, session_id: 'shared', hook_event_name: source ? 'SessionStart' : 'PreCompact', source };
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', input: JSON.stringify(input) });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).hookSpecificOutput?.additionalContext;
}
try {
  const hash = createHash('sha256').update(cwd.toLowerCase()).digest('hex').slice(0, 8);
  for (const name of ['Codex', 'Claude']) {
    const dir = path.join(cwd, 'Documents', name, 'context-index', path.basename(cwd) + '-' + hash);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'summary.md'), '# summary\n\nWorkspace: ' + cwd + '\n\n' + name + '_ONLY\n');
  }
  for (const host of ['codex', 'claude']) {
    const summary = run(host, 'startup');
    assert(summary.includes(host === 'codex' ? 'Codex_ONLY' : 'Claude_ONLY'), JSON.stringify({host,summary}));
    assert(!summary.includes(host === 'codex' ? 'Claude_ONLY' : 'Codex_ONLY'));
  }
  run('codex');
  run('claude');
  assert.match(run('codex', 'compact'), /completed Codex compaction/);
  assert.match(run('claude', 'compact'), /completed Claude Code compaction/);
  const rows = fs.readFileSync(path.join(cwd, 'outputs/context_compaction_events.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse);
  assert.deepEqual(rows.map(row => row.host), ['codex','claude','codex','claude']);
  assert.notEqual(rows[0].eventId, rows[1].eventId);
  assert.equal(rows[2].followsPreCompact, rows[0].eventId);
  assert.equal(rows[3].followsPreCompact, rows[1].eventId);
  console.log('Shared workspace isolation PASS');
} finally {
  fs.rmSync(cwd, { recursive: true, force: true });
}
