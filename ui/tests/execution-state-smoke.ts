import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { executionStateDirectory } from "../src/lib/server/execution-state";
import { migrateExecutionState } from "../src/lib/server/migrate-executions";
import { includedPath } from "../src/lib/server/workspace";

const root = mkdtempSync(join(tmpdir(), "webuse-state-"));
const db = new DatabaseSync(":memory:");
const projectPath = (name: string) => join(root, name);
const legacy = join(root, "executions");
try {
  db.exec(`CREATE TABLE projects(id INTEGER PRIMARY KEY, workspace_path TEXT);
    CREATE TABLE executions(id INTEGER PRIMARY KEY, project_id INTEGER, status TEXT);
    INSERT INTO projects VALUES(1,'one'),(2,'two');
    INSERT INTO executions VALUES(1,1,'paused'),(2,2,'succeeded');`);
  mkdirSync(projectPath("one")); mkdirSync(projectPath("two"));
  mkdirSync(join(legacy, "1", "nested"), { recursive: true });
  mkdirSync(join(legacy, "2"));
  const checkpoint = '{"execution_id":"1","ready":true,"completed":["first"],"checkpoints":{"books":{"path":"/project/state/request.sqlite"}}}';
  writeFileSync(join(legacy, "1", "checkpoint.json"), checkpoint);
  const binary = Buffer.alloc(2 * 1024 * 1024, 42);
  writeFileSync(join(legacy, "1", "nested", "state.bin"), binary);
  writeFileSync(join(legacy, "2", "diagnostics.json"), '{"original":true}');
  const first = executionStateDirectory(projectPath("one"), 1, true);
  const second = executionStateDirectory(projectPath("two"), 2, true);
  // Simulate a crash after publishing one file but before removing its source.
  writeFileSync(join(first, "checkpoint.json"), checkpoint);
  writeFileSync(join(second, "diagnostics.json"), "conflicting destination");
  assert.throws(() => migrateExecutionState(db, projectPath, legacy), /conflicts/);
  assert.equal(readFileSync(join(first, "checkpoint.json"), "utf8"), checkpoint);
  assert.deepEqual(readFileSync(join(first, "nested", "state.bin")), binary);
  assert.equal(existsSync(join(legacy, "1")), false);
  assert.equal(readFileSync(join(legacy, "2", "diagnostics.json"), "utf8"), '{"original":true}');
  assert.equal(readFileSync(join(second, "diagnostics.json"), "utf8"), "conflicting destination");
  rmSync(join(second, "diagnostics.json"));
  migrateExecutionState(db, projectPath, legacy);
  migrateExecutionState(db, projectPath, legacy);
  assert.equal(existsSync(legacy), false);
  assert.equal(db.prepare("SELECT status FROM executions WHERE id=1").get()!.status, "paused");
  assert.equal(readFileSync(join(second, "diagnostics.json"), "utf8"), '{"original":true}');
  assert.equal(includedPath(".webuse/executions/1/checkpoint.json"), false);
  assert.equal(includedPath(".webuse/executions"), false);
  assert.equal(includedPath(".webuse/state"), false);
  assert.equal(includedPath("spiders/.webuse/state/request.sqlite"), false);
  assert.equal(includedPath("state/helpers.py"), true);
  assert.equal(includedPath(".webuse/state/request.sqlite"), false);
  assert.equal(includedPath(".webuse/notes.md"), true);

  mkdirSync(join(legacy, "1"), { recursive: true });
  symlinkSync(join(first, "checkpoint.json"), join(legacy, "1", "linked.json"));
  assert.throws(() => migrateExecutionState(db, projectPath, legacy), /Unsafe legacy file/);
  assert.equal(existsSync(join(first, "linked.json")), false);
  rmSync(join(legacy, "1", "linked.json"));
  mkdirSync(join(legacy, "orphan"));
  migrateExecutionState(db, projectPath, legacy);
  assert.equal(existsSync(join(legacy, "orphan")), true, "Unregistered files must not be removed");

  mkdirSync(projectPath("linked"));
  symlinkSync(join(projectPath("one"), ".webuse"), join(projectPath("linked"), ".webuse"));
  assert.throws(() => executionStateDirectory(projectPath("linked"), 3, true), /Unsafe execution directory/);
} finally { db.close(); rmSync(root, { recursive: true, force: true }); }
console.log("Execution state passed: project paths, migration retries, conflict preservation, symlink rejection, and explorer exclusions.");
