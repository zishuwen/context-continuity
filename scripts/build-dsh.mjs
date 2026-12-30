import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
if (process.argv.length > 3) throw Error('Usage: node scripts/build-dsh.mjs [output-parent]');
const out = path.resolve(process.argv[2] || path.join(root, 'dist'), 'dsh-context-continuity');

// Preserve the relative imports in the host entry and the core's template paths.
// Ship the runtime and its validation documents. Never copy a project tree or its outputs directory.
const sources = {
  'package.json': 'dsh/package.json',
  'cordis.patch.yml': 'dsh/cordis.patch.yml',
  'README.md': 'docs/dsh.md',
  'LICENSE': 'LICENSE',
  'dsh-v0.2.1-validation.md': 'docs/dsh-v0.2.1-validation.md',
  'dsh-v0.2.0-validation.md': 'docs/dsh-v0.2.0-validation.md',
  'dsh-v0.2.0-live-results.json': 'docs/dsh-v0.2.0-live-results.json',
  'dsh/index.mjs': 'dsh/index.mjs',
  'dsh/SKILL.md': 'dsh/SKILL.md',
  'core/continuity.mjs': 'core/continuity.mjs',
  'templates/task_state.md': 'templates/task_state.md',
  'templates/decision_log.md': 'templates/decision_log.md',
  'templates/evidence_index.md': 'templates/evidence_index.md',
};

const entries = Object.entries(sources).map(([destination, source]) => {
  const content = fs.readFileSync(path.join(root, source));
  // The standalone package ships the DSH guide as its README.
  const packaged = source.startsWith('docs/') && source.endsWith('.md')
    ? content.toString('utf8').replaceAll('](./dsh.md)', '](./README.md)')
    : content;
  return [path.join(out, destination), packaged];
});
for (const [file, content] of entries) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
console.log(out);
