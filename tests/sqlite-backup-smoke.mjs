import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

const directory = await mkdtemp(path.join(os.tmpdir(), 'context-continuity-test-'));
const sourcePath = path.join(directory, 'source.db');
const backupPath = path.join(directory, 'backup.db');
let source;
let snapshot;
try {
  source = new DatabaseSync(sourcePath);
  source.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY, value TEXT);');
  source.prepare('INSERT INTO sample(value) VALUES (?)').run('snapshot-ok');

  const backupResult = await backup(source, backupPath);
  snapshot = new DatabaseSync(backupPath, { readOnly: true });
  const rows = snapshot.prepare('SELECT value FROM sample').all();
  const integrity = snapshot.prepare('PRAGMA integrity_check').all();

  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, 'snapshot-ok');
  assert.equal(integrity.length, 1);
  assert.equal(Object.values(integrity[0])[0], 'ok');
  assert.ok(backupResult);
  process.stdout.write('SQLite online-backup smoke test: PASS\n');
} finally {
  snapshot?.close();
  source?.close();
  await rm(directory, { recursive: true, force: true });
}
