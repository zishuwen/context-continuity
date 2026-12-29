import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = path.resolve(import.meta.dirname, '..');
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'claude install-'));
const config = path.join(cwd, 'custom home');
const settings = path.join(config, 'settings.json');
const skill = path.join(config, 'skills', 'context-continuity');
const hook = path.join(skill, 'hooks', 'context-continuity-hook.mjs');
const env = { ...process.env, HOME: cwd, USERPROFILE: cwd, CLAUDE_CONFIG_DIR: config,
  CODEX_HOME: path.join(cwd, '.codex'), PLUGIN_DATA: '' };
const run = (file, input) => spawnSync(process.execPath, [file], {
  cwd, env, input: JSON.stringify(input ?? {}), encoding: 'utf8',
});
const install = () => run(path.join(repo, 'scripts', 'install-claude.mjs'));
const read = file => fs.readFileSync(file, 'utf8');
try {
  fs.mkdirSync(config);
  for (const invalid of ['{', '{"hooks":{"PreCompact":{}}}']) {
    fs.writeFileSync(settings, invalid);
    assert.notEqual(install().status, 0);
    assert.equal(read(settings), invalid);
    assert(!fs.existsSync(skill));
  }
  const other = { hooks: [{ type: 'command', command: 'echo existing' }] };
  const original = JSON.stringify({ env: { KEEP: 'yes' }, hooks: { SessionStart: [other] } });
  fs.writeFileSync(settings, original);
  for (let i = 0; i < 2; i++) {
    const result = install();
    assert.equal(result.status, 0, result.stderr);
  }
  const backups = path.join(config, 'context-continuity', 'backups');
  assert(fs.readdirSync(backups).some(d => read(path.join(backups, d, 'settings.json')) === original));
  const data = JSON.parse(read(settings));
  assert.equal(data.env.KEEP, 'yes');
  assert.deepEqual(data.hooks.SessionStart.shift(), other);
  for (const event of ['SessionStart', 'PreCompact']) {
    assert.deepEqual(data.hooks[event], [{ hooks: [{
      type: 'command', command: 'node "' + hook.split(path.sep).join('/') + '"', timeout: 10,
    }] }]);
  }
  assert.equal(read(path.join(skill, 'SKILL.md')), read(path.join(repo, 'SKILL.md')));
  assert.equal(JSON.parse(read(path.join(skill, '.context-continuity-host.json'))).host, 'claude');
  fs.writeFileSync(path.join(config, 'context-continuity', 'context-mode-upgrade-status.json'),
    JSON.stringify({ CheckedAt: new Date(), Status: 'upgrade-available', LatestVersion: 'CLAUDE_NOTICE' }));
  function event(hook_event_name, details) {
    const result = run(hook, { hook_event_name, session_id: 'isolated', cwd, ...details });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  assert.equal(read(path.join(skill, 'LICENSE')), read(path.join(repo, 'LICENSE')));
  const startup = event('SessionStart', { source: 'startup' }).hookSpecificOutput.additionalContext;
  assert.match(startup, /Claude Code session/);
  assert.match(startup, /CLAUDE_NOTICE/);
  delete env.CLAUDE_CONFIG_DIR;
  const markerSelectedHost = event('SessionStart', { source: 'startup' }).hookSpecificOutput.additionalContext;
  assert.match(markerSelectedHost, /Claude Code session/);
  env.CLAUDE_CONFIG_DIR = config;
  const outputs = path.join(cwd, 'outputs');
  for (const file of ['task_state.md', 'decision_log.md', 'evidence_index.md']) {
    assert.equal(read(path.join(outputs, file)), read(path.join(skill, 'templates', file)));
  }
  assert.deepEqual(event('PreCompact', { trigger: 'manual' }), { continue: true });
  const resume = event('SessionStart', { source: 'compact' }).hookSpecificOutput.additionalContext;
  assert.match(resume, /completed Claude Code compaction/);
  const rows = read(path.join(outputs, 'context_compaction_events.jsonl')).trim().split(/\r?\n/).map(JSON.parse);
  assert.deepEqual(rows.map(r => r.phase), ['precompact', 'resume']);
  assert.equal(rows[1].eventId, rows[0].eventId);
  assert.equal(rows[1].followsPreCompact, rows[0].eventId);
  assert(resume.includes(rows[0].eventId));
  assert(!fs.existsSync(env.CODEX_HOME));
  assert(!fs.existsSync(path.join(cwd, '.claude')));
  delete env.CLAUDE_CONFIG_DIR;
  const fresh = install();
  assert.equal(fresh.status, 0, fresh.stderr);
  assert(fs.existsSync(path.join(cwd, '.claude', 'settings.json')));
  console.log('Claude install and hook lifecycle PASS', process.platform);
} finally {
  fs.rmSync(cwd, { recursive: true, force: true });
}
