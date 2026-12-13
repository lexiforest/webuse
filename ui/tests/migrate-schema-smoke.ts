import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrateSchema } from "../src/lib/server/migrate-schema";
import { migrateHomeThreads } from "../src/lib/server/migrate-home-threads";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE projects(id INTEGER PRIMARY KEY AUTOINCREMENT, project_name TEXT, workspace_path TEXT, panel_layout TEXT);
    CREATE TABLE project_explorer_layout(project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, expanded_folders TEXT, sidebar_open INTEGER);
    CREATE TABLE jobs(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER REFERENCES projects(id), status TEXT, command TEXT, started_at INTEGER, finished_at INTEGER, metadata TEXT, created_at INTEGER, updated_at INTEGER);
    CREATE INDEX jobs_project_id_idx ON jobs(project_id);
    CREATE INDEX jobs_status_idx ON jobs(status);
    CREATE INDEX jobs_created_at_idx ON jobs(created_at);
    CREATE TABLE execution_samples(id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE, sample_id TEXT, item TEXT, UNIQUE(job_id,sample_id));
    CREATE TABLE monitor_projects(project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, due_at INTEGER, notes TEXT, findings TEXT, follow_up_at INTEGER, failures INTEGER);
    CREATE INDEX monitor_due_idx ON monitor_projects(due_at);
    CREATE TABLE settings(key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE home_state(id INTEGER PRIMARY KEY CHECK(id = 1), entries TEXT, thinking_level TEXT);
    CREATE TABLE home_messages(id INTEGER PRIMARY KEY, content TEXT);
    INSERT INTO projects VALUES(1,'first','one','["http"]'),(2,'second','two',NULL);
    INSERT INTO project_explorer_layout VALUES(1,'["spiders","spiders/nested"]',0);
    INSERT INTO jobs VALUES(7,1,'paused','crawler',100,NULL,'{"keep":true}',90,101);
    INSERT INTO jobs(id,project_id) VALUES(50,1);
    DELETE FROM jobs WHERE id = 50;
    INSERT INTO execution_samples VALUES(3,7,'saved','{"title":"saved sample"}');
    INSERT INTO monitor_projects VALUES(2,150,'Keep these notes','[{"message":"check output"}]',200,2);
    INSERT INTO settings VALUES('monitoring-instance','existing-instance',12);
    INSERT INTO home_state VALUES(1,'[{"type":"session","id":"persisted"}]','high');
    INSERT INTO home_messages VALUES(1,'Keep this conversation');
  `);
  return db;
}
const tableExists = (db: DatabaseSync, name: string) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const homeState = (db: DatabaseSync) => JSON.parse(String(db.prepare("SELECT value FROM settings WHERE key='home-state'").get()!.value));

const db = fixture();
try {
  const execution = db.prepare("SELECT * FROM jobs WHERE id=7").get();
  const samples = db.prepare("SELECT id,job_id AS execution_id,sample_id,item FROM execution_samples").all();
  const monitoring = db.prepare("SELECT * FROM monitor_projects").all();
  const messages = db.prepare("SELECT * FROM home_messages").all();
  migrateSchema(db);
  for (const name of ["jobs", "project_explorer_layout", "home_state", "monitor_projects"]) assert.equal(tableExists(db, name), false);
  assert.deepEqual(db.prepare("SELECT * FROM executions WHERE id=7").get(), execution);
  assert.deepEqual(db.prepare("SELECT * FROM execution_samples").all(), samples);
  assert.deepEqual(db.prepare("SELECT * FROM project_monitoring").all(), monitoring);
  assert.equal(db.prepare("PRAGMA table_info(execution_samples)").all().some(column => column.name === "job_id"), false);
  assert.throws(() => db.prepare("INSERT INTO execution_samples(execution_id,sample_id,item) VALUES(7,'saved','{}')").run(), /UNIQUE/);
  assert.throws(() => db.prepare("INSERT INTO execution_samples(execution_id,sample_id,item) VALUES(999,'orphan','{}')").run(), /FOREIGN KEY/);
  assert.equal(db.prepare("SELECT tbl_name FROM sqlite_schema WHERE name='project_monitoring_due_idx'").get()!.tbl_name, "project_monitoring");
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='monitor_due_idx'").get(), undefined);
  assert.deepEqual(db.prepare("SELECT * FROM home_messages").all(), messages);
  const first = db.prepare("SELECT * FROM projects WHERE id=1").get()!;
  assert.equal(first.project_name, "first");
  assert.equal(first.workspace_path, "one");
  assert.equal(first.panel_layout, '["http"]');
  assert.equal(first.expanded_folders, '["spiders","spiders/nested"]');
  assert.equal(first.sidebar_open, 0);
  const second = db.prepare("SELECT * FROM projects WHERE id=2").get()!;
  assert.equal(second.expanded_folders, "[]");
  assert.equal(second.sidebar_open, 1);
  assert.deepEqual(homeState(db), { entries: [{ type: "session", id: "persisted" }], thinkingLevel: "high" });
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='monitoring-instance'").get()!.value, "existing-instance");
  assert.ok(Number(db.prepare("SELECT updated_at FROM settings WHERE key='home-state'").get()!.updated_at) > 0);
  assert.equal(db.prepare("PRAGMA foreign_key_list(execution_samples)").get()!.table, "executions");
  assert.equal(db.prepare("PRAGMA foreign_key_list(execution_samples)").get()!.from, "execution_id");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name LIKE 'executions_%' ORDER BY name").all().map(row => row.name), ["executions_created_at_idx", "executions_project_id_idx", "executions_status_idx"]);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name LIKE 'jobs_%'").get(), undefined);
  assert.equal(db.prepare("INSERT INTO executions(project_id,status) VALUES(1,'queued')").run().lastInsertRowid, 51, "Preserve the autoincrement high-water mark");

  db.exec(`UPDATE projects SET sidebar_open=1 WHERE id=1;
    UPDATE settings SET value=json_set(value,'$.thinkingLevel','low') WHERE key='home-state'`);
  migrateSchema(db);
  assert.equal(db.prepare("SELECT sidebar_open FROM projects WHERE id=1").get()!.sidebar_open, 1);
  assert.equal(homeState(db).thinkingLevel, "low", "Repeated startup must preserve new settings");
  assert.deepEqual(db.prepare("SELECT * FROM project_monitoring").all(), monitoring);
  db.exec("DELETE FROM executions WHERE id=7");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM execution_samples").get()!.n, 0, "Preserve sample cascade deletion");
  db.exec("DELETE FROM projects WHERE id=2");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM project_monitoring").get()!.n, 0, "Preserve monitoring cascade deletion");
} finally { db.close(); }

for (const failure of ["invalid-context", "orphan-layout", "conflicting-setting"]) {
  const db = fixture();
  try {
    if (failure === "invalid-context") db.exec("UPDATE home_state SET entries='invalid json'");
    if (failure === "orphan-layout") db.exec("PRAGMA foreign_keys=OFF; INSERT INTO project_explorer_layout VALUES(999,'[]',0); PRAGMA foreign_keys=ON");
    if (failure === "conflicting-setting") db.exec("INSERT INTO settings VALUES('home-state','{}',1)");
    assert.throws(() => migrateSchema(db));
    assert.equal(db.isTransaction, false);
    assert.equal(tableExists(db, "executions"), false, "Failure rolls back the table rename");
    for (const name of ["jobs", "project_explorer_layout", "home_state", "monitor_projects"]) assert.equal(tableExists(db, name), true);
    assert.equal(tableExists(db, "project_monitoring"), false);
    assert.equal(db.prepare("PRAGMA table_info(projects)").all().some(column => column.name === "expanded_folders"), false);
    assert.equal(db.prepare("PRAGMA foreign_key_list(execution_samples)").get()!.table, "jobs");
    assert.equal(db.prepare("PRAGMA foreign_key_list(execution_samples)").get()!.from, "job_id");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM monitor_projects").get()!.n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM execution_samples").get()!.n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='index' AND name LIKE 'jobs_%'").get()!.n, 3);
    if (failure === "invalid-context") db.exec("UPDATE home_state SET entries='[]'");
    if (failure === "orphan-layout") db.exec("DELETE FROM project_explorer_layout WHERE project_id=999");
    if (failure === "conflicting-setting") db.exec("DELETE FROM settings WHERE key='home-state'");
    migrateSchema(db);
    assert.equal(tableExists(db, "executions"), true, "Migration can be retried after correcting invalid legacy data");
  } finally { db.close(); }
}

// Upgrade databases that already received the projects/executions/home-state migration.
const current = fixture();
try {
  migrateSchema(current);
  current.exec(`ALTER TABLE execution_samples RENAME COLUMN execution_id TO job_id;
    ALTER TABLE project_monitoring RENAME TO monitor_projects;
    DROP INDEX project_monitoring_due_idx;
    CREATE INDEX monitor_due_idx ON monitor_projects(due_at)`);
  migrateSchema(current);
  migrateSchema(current);
  assert.equal(current.prepare("SELECT execution_id FROM execution_samples WHERE id=3").get()!.execution_id, 7);
  assert.equal(current.prepare("SELECT notes FROM project_monitoring WHERE project_id=2").get()!.notes, "Keep these notes");
  assert.deepEqual(current.prepare("PRAGMA foreign_key_check").all(), []);
} finally { current.close(); }

const empty = new DatabaseSync(":memory:");
try { migrateSchema(empty); migrateSchema(empty); }
finally { empty.close(); }

for (const invalid of [false, true]) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);
      CREATE TABLE home_messages(id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, content TEXT, metadata TEXT, pending INTEGER, created_at INTEGER);
      INSERT INTO settings VALUES('home-state', '{"entries":[{"id":"saved-context"}],"thinkingLevel":"high"}', 1);
      INSERT INTO home_messages VALUES(7,'user','Keep this request','{"keep":true}',1,123);
      INSERT INTO home_messages VALUES(8,'assistant','Keep this finding','{"monitor":true}',0,124);`);
    if (invalid) {
      db.exec("UPDATE settings SET value='invalid json'");
      assert.throws(() => migrateHomeThreads(db));
      assert.equal(tableExists(db, "home_threads"), false, "A failed migration rolls back atomically");
      assert.equal(db.prepare("PRAGMA table_info(home_messages)").all().some(column => column.name === "thread_id"), false);
      db.exec(`UPDATE settings SET value='{"entries":[{"id":"saved-context"}],"thinkingLevel":"high"}'`);
    }
    const messages = db.prepare("SELECT * FROM home_messages").all();
    migrateHomeThreads(db);
    const first = db.prepare("SELECT * FROM home_threads WHERE id = 1").get()!;
    assert.equal(first.title, "Webuse");
    assert.deepEqual(JSON.parse(String(first.state)), { entries: [{ id: "saved-context" }], thinkingLevel: "high" });
    assert.deepEqual(db.prepare("SELECT * FROM home_messages").all().map(row => ({ ...row })), messages.map(row => ({ ...row, thread_id: 1 })));
    assert.equal(db.prepare("SELECT * FROM settings WHERE key='home-state'").get(), undefined);
    assert.throws(() => db.exec("INSERT INTO home_messages(thread_id) VALUES(999)"), /FOREIGN KEY/);
    db.exec(`UPDATE home_threads SET title='Webie' WHERE id=1;
      INSERT INTO home_threads VALUES(2, 'Webie', '{}', 1, 1)`);
    migrateHomeThreads(db);
    assert.deepEqual(db.prepare("SELECT * FROM home_threads WHERE id=1").get(), first);
    assert.equal(db.prepare("SELECT title FROM home_threads WHERE id=2").get()!.title, "Webie");
    db.exec("UPDATE home_threads SET title='Preserved title' WHERE id=1");
    migrateHomeThreads(db);
    assert.equal(db.prepare("SELECT title FROM home_threads WHERE id=1").get()!.title, "Preserved title");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
}
console.log("Schema migration passed: preserved records, preferences, context, IDs, indexes, foreign keys, cascade deletion, repeat startup, and atomic rollback/retry.");
