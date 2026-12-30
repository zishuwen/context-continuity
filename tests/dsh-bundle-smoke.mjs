import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = path.resolve(import.meta.dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'DSH 打包 '));
const pkg = 'dsh-context-continuity';
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
try {
  process.env.DSH_HOME = temp;
  execFileSync(process.execPath, [path.join(repo, 'scripts/build-dsh.mjs'), temp], { cwd: temp });
  const bundle = path.join(temp, pkg);
  const manifest = readJson(path.join(bundle, 'package.json'));
  assert.equal(manifest.name, pkg);
  for (const host of ['.claude-plugin', '.codex-plugin']) {
    assert.equal(manifest.version, readJson(path.join(repo, host, 'plugin.json')).version);
  }
  assert.equal(manifest.engines.dsh, '0.3.0-rc.5 || 0.4.0-rc.1 || 0.4.0-rc.2');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  const files = fs.readdirSync(bundle, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(bundle, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  assert.deepEqual(files.sort(), [
    'LICENSE', 'README.md', 'cordis.patch.yml', 'core/continuity.mjs',
    'dsh-v0.2.0-live-results.json', 'dsh-v0.2.0-validation.md',
    'dsh-v0.2.1-validation.md', 'dsh/SKILL.md',
    'dsh/index.mjs', 'package.json', 'templates/decision_log.md', 'templates/evidence_index.md',
    'templates/task_state.md',
  ].sort());
  const readme = fs.readFileSync(path.join(bundle, 'README.md'), 'utf8');
  assert.ok(readme.includes(`](./dsh-v${manifest.version}-validation.md)`));
  for (const file of files.filter(name => name.endsWith('.md') && !name.includes('/'))) {
    const doc = fs.readFileSync(path.join(bundle, file), 'utf8');
    for (const [, link] of doc.matchAll(/\]\((\.\/[\w./-]+)(?:#[^)]*)?\)/g)) {
      assert.ok(files.includes(link.slice(2)), `Missing link in ${file}: ${link}`);
    }
  }

  // Optional: resolve the actual bundle patch using the target DSH runtime.
  let boot, anchor, version;
  if (process.argv[2]) {
    anchor = fs.realpathSync(path.resolve(process.argv[2], 'node_modules/@deepseek-ai/dsh/package.json'));
    const runtime = readJson(anchor);
    assert.equal(runtime.name, '@deepseek-ai/dsh');
    version = runtime.version;
    assert.ok(manifest.engines.dsh.split(' || ').includes(version), 'Unsupported DSH ' + version);
    boot = await import(pathToFileURL(createRequire(anchor).resolve('@deepseek-ai/dsh-app-boot')));
  }

  for (const profile of ['desktop', 'web']) {
    const dir = path.join(temp, 'profiles', profile);
    const profileFile = path.join(dir, 'package.json');
    const installed = path.join(dir, 'node_modules', pkg);
    fs.cpSync(bundle, installed, { recursive: true });
    fs.writeFileSync(profileFile, JSON.stringify({
      name: 'dsh-profile-' + profile,
      dependencies: { [pkg]: manifest.version },
      dsh: { profile: { bundles: [pkg] } },
    }));
    if (boot) {
      const loaded = boot.loadProfileDirectory('dsh', dir, anchor);
      assert.deepEqual(loaded.skippedBundles, []);
      const rows = boot.composeEntries(loaded.layers.map(layer => layer.patches));
      assert.deepEqual(rows.map(row => [row.id, row.name]), [['context-continuity', pkg]]);
    }
    const plugin = await import(pathToFileURL(createRequire(profileFile).resolve(pkg)));
    assert.equal(typeof plugin.apply, 'function');
    assert.ok(plugin.inject);
  }
  console.log('DSH bundle PASS', boot ? '(DSH ' + version + ' profile loader + package imports)' : '(package imports only)');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
