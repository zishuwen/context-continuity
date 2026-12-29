import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const source = path.resolve(import.meta.dirname, '..');
const config = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
const settings = path.join(config, 'settings.json');
const target = path.join(config, 'skills', 'context-continuity');
const script = path.join(target, 'hooks', 'context-continuity-hook.mjs').split(path.sep).join('/');
if (/["$`\r\n]/.test(script)) throw Error('Unsupported shell characters in Claude configuration path');
if (process.argv.length > 2) throw Error('Use CLAUDE_CONFIG_DIR to select the Claude user directory.');

const previous = fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : null;
const data = previous === null ? {} : JSON.parse(previous.replace(/^\uFEFF/, ''));
const object = value => value && typeof value === 'object' && !Array.isArray(value);
assert(object(data), 'Expected settings.json to contain an object');
if (!Object.hasOwn(data, 'hooks')) data.hooks = {};
assert(object(data.hooks), 'Expected hooks to be an object');
const command = 'node "' + script + '"';
for (const event of ['PreCompact', 'SessionStart']) {
  if (!Object.hasOwn(data.hooks, event)) data.hooks[event] = [];
  const groups = data.hooks[event];
  assert(Array.isArray(groups), 'Invalid ' + event);
  let found = false;
  for (const group of groups) {
    assert(Array.isArray(group?.hooks), 'Invalid hook group in ' + event);
    for (const hook of group.hooks) {
      if (hook.type !== 'command' || !hook.command?.includes('context-continuity-hook.mjs')) continue;
      if (found || group.matcher || hook.command.replaceAll('\\', '/') !== command) {
        throw Error('Review conflicting Context Continuity registration for ' + event);
      }
      hook.timeout = 10;
      found = true;
    }
  }
  if (!found) groups.push({ hooks: [{ type: 'command', command, timeout: 10 }] });
}

const backups = path.join(config, 'context-continuity', 'backups');
fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
const backup = fs.mkdtempSync(path.join(backups, 'install-'));
const staged = path.join(backup, 'new-skill');
const saved = path.join(backup, 'context-continuity');
const pending = path.join(backup, 'new-settings.json');
if (previous !== null) fs.copyFileSync(settings, path.join(backup, 'settings.json'));
fs.writeFileSync(pending, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
fs.mkdirSync(path.join(staged, 'hooks'), { recursive: true });
fs.writeFileSync(path.join(staged, '.context-continuity-host.json'), JSON.stringify({
  host: 'claude', configDirectory: config,
}, null, 2) + '\n', { mode: 0o600 });
fs.copyFileSync(path.join(source, 'skills', 'context-continuity', 'SKILL.md'), path.join(staged, 'SKILL.md'));
fs.copyFileSync(path.join(source, 'hooks', path.basename(script)), path.join(staged, 'hooks', path.basename(script)));
fs.cpSync(path.join(source, 'core'), path.join(staged, 'core'), { recursive: true });
fs.copyFileSync(path.join(source, 'LICENSE'), path.join(staged, 'LICENSE'));
fs.cpSync(path.join(source, 'templates'), path.join(staged, 'templates'), { recursive: true });
fs.mkdirSync(path.dirname(target), { recursive: true });
console.log('Backup directory:', backup);
if ((fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : null) !== previous) {
  throw Error('Claude settings changed during installation. Retry after closing the editor.');
}
if (fs.existsSync(target)) fs.renameSync(target, saved);
let installed = false;
try {
  fs.renameSync(staged, target);
  installed = true;
  fs.renameSync(pending, settings);
} catch (error) {
  if (installed) fs.renameSync(target, staged);
  if (fs.existsSync(saved)) fs.renameSync(saved, target);
  throw error;
}
console.log('Installed:', target, '\nReview PreCompact and SessionStart in /hooks.');
