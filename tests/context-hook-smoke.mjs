import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const packageRoot = path.resolve(import.meta.dirname, '..');
const hook = path.join(packageRoot, 'hooks', 'context-continuity-hook.mjs');
const skillText = fs.readFileSync(path.join(packageRoot, 'skills', 'context-continuity', 'SKILL.md'), 'utf8');
assert.equal(skillText, fs.readFileSync(path.join(packageRoot, 'SKILL.md'), 'utf8'));
assert.match(skillText, /Automatically protect agreed content in pending deliverables/);
assert.match(skillText, /Do not silently reconstruct them from a summary/);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'context-continuity-hook-test-'));
const outputs = path.join(root, 'outputs');
fs.mkdirSync(outputs, { recursive: true });
for (const [name, body] of [
  ['task_state.md', '# state\n\n结论哨兵：HOOK_SMOKE_SENTINEL\n'],
  ['decision_log.md', '# decisions\n'],
  ['evidence_index.md', '# evidence\n'],
]) fs.writeFileSync(path.join(outputs, name), body, 'utf8');

function run(input, env = {}) {
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(input), encoding: 'utf8', cwd: root,
    env: { ...process.env, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
}

const common = { cwd: root, session_id: 'session-smoke', turn_id: 'turn-1' };
const pre = run({ ...common, hook_event_name: 'PreCompact', trigger: 'auto' });
assert.equal(pre.continue, true);
const events = path.join(outputs, 'context_compaction_events.jsonl');
assert.equal(fs.existsSync(events), true);
let rows = fs.readFileSync(events, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
assert.equal(rows.length, 1);
assert.equal(rows[0].phase, 'precompact');
assert.match(fs.readFileSync(path.join(outputs, 'task_state.md'), 'utf8'), /最近一次自动压缩状态记录/);
assert.match(fs.readFileSync(path.join(outputs, 'evidence_index.md'), 'utf8'), /自动压缩事件记录/);

const resume = run({ ...common, hook_event_name: 'SessionStart', source: 'compact' });
assert.equal(resume.hookSpecificOutput.hookEventName, 'SessionStart');
assert.match(resume.hookSpecificOutput.additionalContext, /task_state\.md/);
assert.match(resume.hookSpecificOutput.additionalContext, /ctx_resume/);
assert.match(resume.hookSpecificOutput.additionalContext, /Automatically protect agreed content in pending deliverables/);
assert.match(resume.hookSpecificOutput.additionalContext, /complete conversation or thread source/);
assert.match(resume.hookSpecificOutput.additionalContext, /Treat summaries as navigation aids, not complete source/);
assert.match(resume.hookSpecificOutput.additionalContext, /pause only the dependent write or implementation/);
assert.match(resume.hookSpecificOutput.additionalContext, /read back the artifact to compare/);
rows = fs.readFileSync(events, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
assert.equal(rows.length, 2);
assert.equal(rows[1].phase, 'resume');
assert.equal(rows[1].followsPreCompact, rows[0].eventId);

run({ ...common, hook_event_name: 'SessionStart', source: 'compact' });
const stateText = fs.readFileSync(path.join(outputs, 'task_state.md'), 'utf8');
assert.equal((stateText.match(/context-continuity-hook:auto:start/g) ?? []).length, 1);

const missing = fs.mkdtempSync(path.join(os.tmpdir(), 'context-continuity-hook-missing-'));
const initialized = run({ cwd: missing, hook_event_name: 'SessionStart', source: 'startup', session_id: 'missing-start' });
assert.equal(initialized.hookSpecificOutput.hookEventName, 'SessionStart');
for (const name of ['task_state.md', 'decision_log.md', 'evidence_index.md']) {
  assert.equal(fs.existsSync(path.join(missing, 'outputs', name)), true);
}
const stateBefore = fs.readFileSync(path.join(missing, 'outputs', 'task_state.md'), 'utf8');
assert.doesNotMatch(initialized.hookSpecificOutput.additionalContext, /Automatically protect agreed content/);
const pending = '已定案。用户要求保存计划。尚未写入，仅有摘要，缺少字段顺序和 LRU 规则。';
fs.appendFileSync(path.join(missing, 'outputs', 'task_state.md'), '\n' + pending + '\n');
const target = path.join(missing, 'plan.md');
fs.writeFileSync(target, 'existing draft');
const resumedMissing = run({ cwd: missing, hook_event_name: 'PreCompact', trigger: 'manual', session_id: 'missing-start' });
const recovered = run({ cwd: missing, hook_event_name: 'SessionStart', source: 'compact', session_id: 'missing-start' });
const instructions = recovered.hookSpecificOutput.additionalContext;
assert.ok(instructions.includes(pending));
assert.match(instructions, /without an explicit request/);
assert.match(instructions, /sources conflict, pause only the dependent write/);
assert.ok(instructions.indexOf('Automatically protect') < instructions.indexOf(pending));
assert.equal(fs.readFileSync(target, 'utf8'), 'existing draft');
assert.equal(resumedMissing.continue, true);
assert.equal(fs.readFileSync(path.join(missing, 'outputs', 'task_state.md'), 'utf8').startsWith(stateBefore.trimEnd()), true);

const indexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'context-continuity-index-test-'));
const indexedA = path.join(indexHome, 'projects', 'project-a');
const indexedB = path.join(indexHome, 'projects', 'project-b');
fs.mkdirSync(indexedA, { recursive: true });
fs.mkdirSync(indexedB, { recursive: true });
function writeIndexedSummary(workspaceRoot, sentinel) {
  const safeName = path.basename(workspaceRoot).replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^-+|-+$/g, '') || 'project';
  const hash = crypto.createHash('sha256').update(path.resolve(workspaceRoot).toLowerCase(), 'utf8').digest('hex').slice(0, 8);
  const directory = path.join(indexHome, 'Documents', 'Codex', 'context-index', `${safeName}-${hash}`);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'summary.md');
  fs.writeFileSync(file, `# ${safeName} task summary\n\nWorkspace: ${workspaceRoot}\n\n## Current conclusions\n\n${sentinel}\n`, 'utf8');
  return file;
}
const summaryA = writeIndexedSummary(indexedA, 'CROSS_PROJECT_A_SENTINEL');
writeIndexedSummary(indexedB, 'CROSS_PROJECT_B_SENTINEL');
const indexEnv = { USERPROFILE: indexHome, HOME: indexHome };
const startupA = run({ ...common, cwd: indexedA, hook_event_name: 'SessionStart', source: 'startup' }, indexEnv);
assert.equal(startupA.hookSpecificOutput.hookEventName, 'SessionStart');
assert.match(startupA.hookSpecificOutput.additionalContext, /CROSS_PROJECT_A_SENTINEL/);
assert.doesNotMatch(startupA.hookSpecificOutput.additionalContext, /CROSS_PROJECT_B_SENTINEL/);
const startupB = run({ ...common, cwd: indexedB, hook_event_name: 'SessionStart', source: 'startup' }, indexEnv);
assert.match(startupB.hookSpecificOutput.additionalContext, /CROSS_PROJECT_B_SENTINEL/);
assert.doesNotMatch(startupB.hookSpecificOutput.additionalContext, /CROSS_PROJECT_A_SENTINEL/);
fs.writeFileSync(summaryA, `# project-a task summary\n\nWorkspace: ${indexedB}\n\nCROSS_PROJECT_A_SENTINEL\n`, 'utf8');
const mismatched = run({ ...common, cwd: indexedA, hook_event_name: 'SessionStart', source: 'startup' }, indexEnv);
assert.equal(mismatched.continue, true);
assert.doesNotMatch(JSON.stringify(mismatched), /CROSS_PROJECT_A_SENTINEL/);

process.stdout.write(JSON.stringify({ ok: true, root, events: rows.length, crossProjectIsolation: true }) + '\n');
