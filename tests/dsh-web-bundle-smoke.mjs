// Opt-in integration test. Requires pnpm and a separate npm project with DSH.
import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import manifest from '../dsh/package.json' with { type: 'json' };

if (!process.argv[2]) {
  console.log('SKIP DSH Web boot (pass the directory containing the test runtime)');
  process.exit(0);
}
const anchor = fs.realpathSync(path.resolve(process.argv[2], 'node_modules/@deepseek-ai/dsh/package.json'));
const runtime = createRequire(anchor)(anchor);
assert.ok(manifest.engines.dsh.split(' || ').includes(runtime.version), 'Unsupported DSH ' + runtime.version);
const repo = path.resolve(import.meta.dirname, '..');
if (!process.send) {
  // The child owns all runtime file handles. Wait for it to exit before
  // removing the profile, including on Windows where open files are locked.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-web-test-'));
  const env = {
    HOME: temp, USERPROFILE: temp, TEMP: temp, TMP: temp, TMPDIR: temp,
    APPDATA: path.join(temp, 'roaming'), LOCALAPPDATA: path.join(temp, 'local'),
    DSH_HOME: path.join(temp, 'dsh'), PNPM_HOME: path.join(temp, 'pnpm'),
    DSH_TELEMETRY_DISABLED: '1', CI: '1', NO_UPDATE_NOTIFIER: '1',
  };
  for (const key of Object.keys(process.env)) {
    if (/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|LANG)$/i.test(key)) env[key] = process.env[key];
  }
  try {
    const child = fork(import.meta.filename, [path.resolve(process.argv[2])], {
      cwd: temp, env, timeout: 90000, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    let result;
    child.on('message', message => { result = message; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0);
    assert.equal(result, 'loaded');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log('DSH', runtime.version, 'Web install, boot and skill lookup PASS');
} else {
  assert.equal(process.env.DSH_HOME, path.join(process.cwd(), 'dsh'));
  assert.equal(process.env.HOME, process.cwd());
  const run = args => execFileSync(process.execPath, args, { timeout: 45000, windowsHide: true });
  run([path.join(repo, 'scripts/build-dsh.mjs'), 'dist']);
  const bin = path.resolve(path.dirname(anchor), runtime.bin.dsh);
  run([bin, 'plugin', '--profile', 'web', 'add', './dist/dsh-context-continuity', '--offline']);
  const load = name => import(pathToFileURL(createRequire(anchor).resolve('@deepseek-ai/' + name)));
  const { runProfile } = await load('dsh/profile-boot');
  const { createLaunchEnvironmentSnapshot } = await load('dsh-launch-environment');
  const { ctx, shutdown } = await runProfile({
    environment: createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }]),
    profile: 'web', patchFiles: [], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  });
  try {
    const skill = await ctx.skills.get('context-continuity');
    assert.equal(skill?.content, fs.readFileSync(path.join(repo, 'dsh/SKILL.md'), 'utf8'));
    assert.ok(ctx.systemPrompt && ctx.workingDirectory);
  } finally {
    await shutdown.shutdown(0);
  }
  process.send('loaded');
}
