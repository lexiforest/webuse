import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { migrateLogs } from "../src/lib/server/migrate-logs";
import { ExecutionLogWriter, logDirectory, readLogs } from "../src/lib/server/execution-logs";

const root = mkdtempSync(join(tmpdir(), "webuse-migrate-logs-"));
const env = { ...process.env };
const db = new DatabaseSync(join(root, "test.sqlite"));
const project = (name: string) => join(root, name);
const seed = () => db.exec(`
  CREATE TABLE logs (id INTEGER PRIMARY KEY, job_id INTEGER, stream TEXT, message TEXT, created_at INTEGER);
  CREATE INDEX logs_job_id_idx ON logs(job_id);
  CREATE INDEX logs_created_at_idx ON logs(created_at);
`);
const insert = (id: number, job: number, message: string, stream = "stdout") => db.prepare("INSERT INTO logs VALUES (?, ?, ?, ?, ?)").run(id, job, stream, message, 1700000000000 + id);
const hasLogs = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='logs'").get();
try {
  process.env.WEBUSE_LOG_MAX_BYTES = "65536";
  process.env.WEBUSE_LOG_MAX_FILES = "2";
  db.exec("CREATE TABLE projects(id INTEGER PRIMARY KEY, workspace_path TEXT); CREATE TABLE executions(id INTEGER PRIMARY KEY, project_id INTEGER); CREATE TABLE data_items(id INTEGER PRIMARY KEY, item TEXT); INSERT INTO data_items VALUES(1, 'untouched'); INSERT INTO projects VALUES(1, 'one'),(2, 'two'); INSERT INTO executions VALUES(1,1),(2,2);");
  mkdirSync(project("one")); mkdirSync(project("two"));
  seed();
  for (let i = 1; i <= 300; i++) insert(i, 1, `${i}: ${"漢😀".repeat(300)}`);
  insert(301, 2, "second execution", "stderr");
  const legacy = join(project("one"), "logs");
  mkdirSync(join(legacy, "1"), { recursive: true });
  writeFileSync(join(legacy, ".DS_Store"), "metadata");
  const existing = new ExecutionLogWriter(join(legacy, "1"));
  existing.append("stderr", "newer file log", 1800000000000); existing.close();
  mkdirSync(join(project("two"), ".webuse"));
  writeFileSync(join(project("two"), ".webuse/logs"), "block migration");
  assert.throws(() => migrateLogs(db, project));
  assert.equal(hasLogs(), true, "Any export failure must retain the SQL table");
  assert.equal(db.prepare("SELECT count(*) n FROM logs").get()!.n, 301);
  assert.equal(db.isTransaction, false);
  const directory = logDirectory(project("one"), 1);
  assert.equal(existsSync(legacy), false);
  assert.equal(readFileSync(join(project("one"), ".webuse/logs/.DS_Store"), "utf8"), "metadata");
  const exported = readdirSync(directory).filter(name => name.endsWith(".log"));
  assert.equal(exported.length, 2, "Migration applies configured retention");
  const bytes = exported.map(name => readFileSync(join(directory, name), "utf8"));
  assert.ok(!bytes.join("").includes("stdout 1: "));
  assert.ok(bytes.join("").includes("2027-01-15T08:00:00.000Z stderr newer file log"));
  rmSync(join(project("two"), ".webuse/logs"));
  assert.deepEqual(migrateLogs(db, project), { executions: 2, rows: 301 });
  assert.equal(hasLogs(), false);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'logs%'").all(), [], "Drop log indexes with the table");
  assert.equal(db.prepare("SELECT item FROM data_items").get()!.item, "untouched");
  assert.deepEqual(exported.map(name => readFileSync(join(directory, name), "utf8")), bytes, "Retry does not duplicate or re-rotate published logs");
  assert.equal(readLogs(logDirectory(project("two"), 2), 2).logs[0].message, "second execution");
  assert.deepEqual(migrateLogs(db, project), { executions: 0, rows: 0 });

  rmSync(join(project("one"), ".webuse/logs"), { recursive: true });
  const prior = new ExecutionLogWriter(logDirectory(project("one"), 1, true));
  prior.append("stdout", "file survives interrupted rename"); prior.close();
  const state = join(legacy, ".sqlite-migration-1");
  mkdirSync(join(state, "output"), { recursive: true });
  renameSync(logDirectory(project("one"), 1), join(state, "original"));
  seed(); insert(1, 1, "old database log");
  migrateLogs(db, project);
  assert.deepEqual(readLogs(logDirectory(project("one"), 1), 1).logs.map(line => line.message), ["old database log", "file survives interrupted rename"]);
  assert.equal(existsSync(state), false);
  assert.equal(existsSync(join(project("one"), ".webuse/logs/.sqlite-migration-1")), false);

  // File-only upgrades must work after the SQLite table has already been dropped.
  const old = join(legacy, "1"), segment = "000000000001.log";
  mkdirSync(join(legacy, "999"), { recursive: true });
  renameSync(directory, old);
  writeFileSync(join(legacy, "999", segment), "unregistered");
  writeFileSync(join(old, "custom.log"), "custom");
  const saved = readFileSync(join(old, segment));
  const receipt = readFileSync(join(old, ".sqlite-migration.json"));
  migrateLogs(db, project);
  assert.deepEqual(readdirSync(old), ["custom.log"]);
  assert.equal(readFileSync(join(legacy, "999", segment), "utf8"), "unregistered");
  assert.deepEqual(readFileSync(join(directory, segment)), saved);
  assert.deepEqual(readFileSync(join(directory, ".sqlite-migration.json")), receipt);
  writeFileSync(join(old, segment), "different");
  assert.throws(() => migrateLogs(db, project), /migration conflict/);
  assert.deepEqual(readFileSync(join(directory, segment)), saved);
  assert.equal(readFileSync(join(old, segment), "utf8"), "different");
  writeFileSync(join(old, segment), saved);
  migrateLogs(db, project);
  assert.deepEqual(readdirSync(old), ["custom.log"]);

  seed(); insert(1, 9999, "orphan");
  assert.throws(() => migrateLogs(db, project), /orphaned/);
  assert.equal(hasLogs(), true);
  db.exec("DELETE FROM logs");
  assert.deepEqual(migrateLogs(db, project), { executions: 0, rows: 0 });
  assert.equal(hasLogs(), false, "Empty legacy tables should also be removed");
  console.log("Log migration passed: retention, existing file logs, timestamps, verification, rollback/retry, interrupted publication, orphan protection, and table/index removal.");
} finally {
  db.close(); rmSync(root, { recursive: true, force: true });
  for (const key of ["WEBUSE_LOG_MAX_BYTES", "WEBUSE_LOG_MAX_FILES"]) {
    if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
  }
}
