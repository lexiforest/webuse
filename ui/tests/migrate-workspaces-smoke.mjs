import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
for (const inPlace of [false, true]) {
const root = mkdtempSync(join(tmpdir(), 'webuse-migration-test-'));
try {
  const database = join(root, 'webuse.db'), source = join(root, 'old'), destination = inPlace ? source : join(root, 'new'), original = join(source, '1', 'working'), target = join(destination, '1');
  mkdirSync(join(original, '.git'), { recursive: true });
  if (inPlace) writeFileSync(join(source, '1', '.DS_Store'), 'finder metadata');
  writeFileSync(join(original, '.env'), 'LOCAL_SECRET=preserved');
  writeFileSync(join(original, '.git', 'config'), 'git history stays here');
  writeFileSync(join(original, 'crawler.py'), 'print("existing")'); chmodSync(join(original, 'crawler.py'), 0o755);
  writeFileSync(join(original, 'data.bin'), Buffer.from([0, 255, 1]));
  symlinkSync('crawler.py', join(original, 'relative-link'));
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE projects (id INTEGER PRIMARY KEY, workspace_path TEXT); CREATE TABLE assistant_sessions (id INTEGER PRIMARY KEY, project_id INTEGER); CREATE TABLE assistant_messages (id INTEGER PRIMARY KEY, content TEXT, metadata TEXT); CREATE TABLE assistant_state (session_id INTEGER PRIMARY KEY, entries TEXT); CREATE TABLE jobs (project_id INTEGER, status TEXT, metadata TEXT); CREATE TABLE logs (content TEXT); CREATE TABLE data_items (item TEXT);');
  db.prepare('INSERT INTO projects VALUES (1, ?)').run(original);
  db.exec("INSERT INTO assistant_sessions VALUES (1,1); INSERT INTO assistant_messages VALUES (1,'keep the conversation','{}');");
  db.prepare('INSERT INTO assistant_state VALUES (1, ?)').run(JSON.stringify([{ type: 'session', cwd: original }, { type: 'message', message: 'unchanged' }]));
  const args = [resolve('scripts/migrate-workspaces.mjs'), '--database', database, '--source', source, '--destination', destination, '--backup-dir', join(root, 'backup')];
  let result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); assert.equal(existsSync(join(target, 'crawler.py')), false, 'Planning must not copy files');
  db.exec("INSERT INTO jobs VALUES (1, 'running', '{}')");
  result = spawnSync(process.execPath, [...args, '--apply'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0); assert.equal(existsSync(join(target, 'crawler.py')), false);
  db.exec("UPDATE jobs SET status = 'succeeded'; UPDATE assistant_messages SET metadata = '{\"queued\":true}'");
  result = spawnSync(process.execPath, [...args, '--apply'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0); assert.equal(existsSync(join(original, 'crawler.py')), true);
  db.exec("UPDATE assistant_messages SET metadata = '{}'");
  // A DB error after moving files must restore the original disk and database layout.
  db.exec("CREATE TRIGGER refuse_migration BEFORE UPDATE ON projects BEGIN SELECT RAISE(ABORT, 'test rollback'); END;");
  result = spawnSync(process.execPath, [...args, '--apply'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(original, 'crawler.py')), true);
  assert.equal(db.prepare('SELECT workspace_path FROM projects').get().workspace_path, original);
  db.exec('DROP TRIGGER refuse_migration');
  rmSync(join(root, 'backup'), { recursive: true });
  result = spawnSync(process.execPath, [...args, '--apply'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(db.prepare('SELECT workspace_path FROM projects').get().workspace_path, '1');
  assert.equal(readFileSync(join(target, '.env'), 'utf8'), 'LOCAL_SECRET=preserved');
  assert.equal(existsSync(original), !inPlace);
  assert.equal(readFileSync(join(root, 'backup', 'projects', '1', '.env'), 'utf8'), 'LOCAL_SECRET=preserved');
  assert.equal(readFileSync(join(target, '.git', 'config'), 'utf8'), 'git history stays here');
  assert.equal(JSON.parse(db.prepare('SELECT metadata FROM jobs').get().metadata).workspacePath, '1');
  assert.equal(lstatSync(join(target, 'crawler.py')).mode & 0o777, 0o755);
  assert.equal(lstatSync(join(target, 'relative-link')).isSymbolicLink(), true);
  assert.deepEqual(readFileSync(join(target, 'data.bin')), Buffer.from([0, 255, 1]));
  const entries = JSON.parse(db.prepare('SELECT entries FROM assistant_state').get().entries);
  assert.equal(entries[0].cwd, '1'); assert.equal(entries[1].message, 'unchanged');
  assert.equal(db.prepare('SELECT content FROM assistant_messages').get().content, 'keep the conversation');
  if (inPlace) assert.equal(readFileSync(join(root, 'backup', 'finder-metadata', '1'), 'utf8'), 'finder metadata');
  const old = new DatabaseSync(join(root, 'backup', 'webuse.db'), { readOnly: true });
  assert.equal(old.prepare('SELECT workspace_path FROM projects').get().workspace_path, original); old.close();
  result = spawnSync(process.execPath, [...args, '--apply'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /"plan": \[\]/);
  db.close();
  console.log('Migration passed: dry run, busy-job refusal, backup, verified copies, modes/symlinks, preserved history, updated cwd, rollback, relative paths, flattened folders, and repeat runs.');
} finally { rmSync(root, { recursive: true, force: true }); }

}
