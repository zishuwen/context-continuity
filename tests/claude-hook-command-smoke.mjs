import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'context-continuity-claude-command-'));
const outputs = path.join(root, 'outputs');
fs.mkdirSync(outputs, { recursive: true });
for (const name of ['task_state.md', 'decision_log.md', 'evidence_index.md']) fs.writeFileSync(path.join(outputs, name), `# ${name}\n`);
const pluginRoot = path.resolve('.');
const command = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/context-continuity-hook.mjs" --host=claude';
const { hooks } = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'hooks', 'hooks.json'), 'utf8'));
for (const event of ['SessionStart', 'PreCompact']) {
  const definition = hooks[event][0].hooks[0];
  if (definition.command !== command || definition.timeout !== 10) throw Error('Unexpected ' + event + ' command');
}
const hook = command.split('"')[1].replace('${CLAUDE_PLUGIN_ROOT}', pluginRoot);
const result = spawnSync(process.execPath, [hook, command.split(' ').at(-1)], {
  cwd: root,
  env: { ...process.env, CLAUDE_PLUGIN_ROOT: pluginRoot },
  input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'claude-command-smoke', cwd: root }),
  encoding: 'utf8',
});
if (result.status !== 0) throw new Error(result.stderr || `command exit ${result.status}`);
const output = JSON.parse(result.stdout);
if (!output.hookSpecificOutput?.additionalContext?.includes('Claude Code session')) throw new Error('plugin command output missing');
console.log(JSON.stringify({ passed: true, root, command }));
