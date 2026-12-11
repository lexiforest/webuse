import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { runtime } from "./runtime";
import { readGlobalConfig, updateGlobalConfig } from "./global-config";
import { migrateExecutionData } from "./migrate-data";
import { migrateExecutionState } from "./migrate-executions";
import { migrateLogs } from "./migrate-logs";
import { projectDirectory } from "./workspace";
import { migrateSchema } from "./migrate-schema";
import { migrateHomeThreads } from "./migrate-home-threads";

export const databasePath = resolve(process.env.WEBUSE_DB_PATH || resolve(homedir(), ".webuse", "webuse.db"));
mkdirSync(dirname(databasePath), { recursive: true });

export const sqlite = runtime.database ??= new DatabaseSync(databasePath);
sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");

export function transaction<Args extends unknown[], Result>(callback: (...args: Args) => Result) {
  return (...args: Args): Result => {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const result = callback(...args);
      sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      if (sqlite.isTransaction) sqlite.exec("ROLLBACK");
      throw error;
    }
  };
}

migrateSchema(sqlite);

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    project_name text NOT NULL,
    workspace_path text NOT NULL,
    panel_layout text,
    expanded_folders TEXT NOT NULL DEFAULT '[]',
    sidebar_open INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS executions (
    id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    project_id integer NOT NULL REFERENCES projects(id),
    status text NOT NULL,
    command text NOT NULL,
    started_at integer,
    finished_at integer,
    metadata text,
    created_at integer NOT NULL,
    updated_at integer NOT NULL
  );
  CREATE INDEX IF NOT EXISTS executions_project_id_idx ON executions (project_id);
  CREATE INDEX IF NOT EXISTS executions_status_idx ON executions (status);
  CREATE INDEX IF NOT EXISTS executions_created_at_idx ON executions (created_at);

  CREATE TABLE IF NOT EXISTS execution_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    execution_id INTEGER NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
    sample_id TEXT NOT NULL,
    spider TEXT NOT NULL,
    item TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(execution_id, sample_id)
  );

  CREATE TABLE IF NOT EXISTS settings (
    key text PRIMARY KEY NOT NULL,
    value text NOT NULL,
    updated_at integer NOT NULL
  );


  CREATE TABLE IF NOT EXISTS home_messages (
    id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    metadata text NOT NULL DEFAULT '{}',
    pending integer NOT NULL DEFAULT 0,
    created_at integer NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assistant_sessions (
    id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    project_id integer NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title text,
    thinking_level text NOT NULL DEFAULT 'medium',
    title_pending integer NOT NULL DEFAULT 1,
    created_at integer NOT NULL,
    updated_at integer NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assistant_messages (
    id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    session_id integer NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    role text NOT NULL,
    content text NOT NULL,
    metadata text,
    created_at integer NOT NULL
  );
  CREATE TABLE IF NOT EXISTS assistant_state (
    session_id integer PRIMARY KEY REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    entries text NOT NULL
  );
`);
if (!sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'home_threads'").get()) {
  sqlite.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('home-state', ?, ?)")
    .run(JSON.stringify({ entries: [], thinkingLevel: "medium" }), Date.now());
}
migrateHomeThreads(sqlite);

// Migrate before workers or API readers start. During a development reload,
// active writers must finish before their files can be replaced.
if (!runtime.logWriters.size && !runtime.orchestrator.running.size) migrateLogs(sqlite, projectDirectory);

if (!runtime.orchestrator.running.size) {
  const legacyPath = readGlobalConfig().runtime?.work_directory;
  const legacyRoot = resolve(legacyPath || process.env.WEBUSE_WORK_DIR || (existsSync("./executions") ? "./executions" : resolve(dirname(databasePath), "executions")));
  migrateExecutionData(sqlite, projectDirectory, legacyRoot);
  migrateExecutionState(sqlite, projectDirectory, legacyRoot);
  if (legacyPath !== undefined) updateGlobalConfig({ runtime: { work_directory: undefined } });
}
