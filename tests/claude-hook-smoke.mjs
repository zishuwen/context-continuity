import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'context-continuity-claude-'));
const outputs = path.join(root, 'outputs');
fs.mkdirSync(outputs, { recursive: true });
for (const name of ['task_state.md', 'decision_log.md', 'evidence_index.md']) {
  fs.writeFileSync(path.join(outputs, name), `# ${name}\n`, 'utf8');
}

const hook = path.resolve('hooks/context-continuity-hook.mjs');
function run(payload) {
  const result = spawnSync(process.execPath, [hook, '--host=claude'], {
    cwd: root,
    input: JSON.stringify(payload),
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr || `hook exit ${result.status}`);
  return JSON.parse(result.stdout);
}

const session = 'claude-isolated-smoke';
const startup = run({ hook_event_name: 'SessionStart', source: 'startup', session_id: session, cwd: root });
if (!startup.hookSpecificOutput?.additionalContext?.includes('Claude Code session')) throw new Error('startup context missing');
run({ hook_event_name: 'PreCompact', trigger: 'manual', session_id: session, cwd: root });
const resumed = run({ hook_event_name: 'SessionStart', source: 'compact', session_id: session, cwd: root });
if (!resumed.hookSpecificOutput?.additionalContext?.includes('压缩后恢复')) throw new Error('resume context missing');
const events = fs.readFileSync(path.join(outputs, 'context_compaction_events.jsonl'), 'utf8').trim().split(/\r?\n/);
if (events.length !== 2) throw new Error(`expected 2 events, got ${events.length}`);
console.log(JSON.stringify({ passed: true, root, events: events.length }));
