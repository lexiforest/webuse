import type { DatabaseSync } from "node:sqlite";

/** Consolidate control-plane tables before any readers or workers start. */
export function migrateSchema(db: DatabaseSync) {
  const hasTable = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (hasTable("jobs")) {
      db.exec(`
        ALTER TABLE jobs RENAME TO executions;
        DROP INDEX IF EXISTS jobs_project_id_idx;
        DROP INDEX IF EXISTS jobs_status_idx;
        DROP INDEX IF EXISTS jobs_created_at_idx;
        CREATE INDEX executions_project_id_idx ON executions (project_id);
        CREATE INDEX executions_status_idx ON executions (status);
        CREATE INDEX executions_created_at_idx ON executions (created_at);
      `);
    }

    if (hasTable("execution_samples") && db.prepare("PRAGMA table_info(execution_samples)").all().some(column => column.name === "job_id")) {
      db.exec("ALTER TABLE execution_samples RENAME COLUMN job_id TO execution_id");
    }
    if (hasTable("monitor_projects")) {
      db.exec(`
        ALTER TABLE monitor_projects RENAME TO project_monitoring;
        DROP INDEX IF EXISTS monitor_due_idx;
        CREATE INDEX project_monitoring_due_idx ON project_monitoring (due_at);
      `);
    }

    if (hasTable("projects")) {
      const columns = new Set(db.prepare("PRAGMA table_info(projects)").all().map(column => column.name));
      if (!columns.has("expanded_folders")) db.exec("ALTER TABLE projects ADD COLUMN expanded_folders TEXT NOT NULL DEFAULT '[]'");
      if (!columns.has("sidebar_open")) db.exec("ALTER TABLE projects ADD COLUMN sidebar_open INTEGER NOT NULL DEFAULT 1");
    }
    if (hasTable("project_explorer_layout")) {
      if (db.prepare("SELECT 1 FROM project_explorer_layout l LEFT JOIN projects p ON p.id = l.project_id WHERE p.id IS NULL LIMIT 1").get()) {
        throw new Error("Cannot migrate orphaned project explorer preferences.");
      }
      db.exec(`
        UPDATE projects SET
          expanded_folders = (SELECT expanded_folders FROM project_explorer_layout WHERE project_id = projects.id),
          sidebar_open = (SELECT sidebar_open FROM project_explorer_layout WHERE project_id = projects.id)
        WHERE id IN (SELECT project_id FROM project_explorer_layout);
        DROP TABLE project_explorer_layout;
      `);
    }

    if (hasTable("home_state")) {
      db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)");
      db.prepare(`INSERT INTO settings (key, value, updated_at)
        SELECT 'home-state', json_object('entries', json(entries), 'thinkingLevel', thinking_level), ? FROM home_state WHERE id = 1
      `).run(Date.now());
      db.exec("DROP TABLE home_state");
    }
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
