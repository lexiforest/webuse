import type { DatabaseSync } from "node:sqlite";

export function migrateHomeThreads(db: DatabaseSync) {
  if (db.prepare("PRAGMA table_info(home_messages)").all().some(column => column.name === "thread_id")) {
    db.exec("UPDATE home_threads SET title = 'Webuse' WHERE id = 1 AND title = 'Webie'");
    return;
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE home_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      state TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    const now = Date.now();
    db.prepare(`INSERT INTO home_threads(id, title, state, created_at, updated_at)
      SELECT 1, 'Webuse', json(value), ?, ? FROM settings WHERE key = 'home-state'`).run(now, now);
    db.exec(`ALTER TABLE home_messages ADD COLUMN thread_id INTEGER REFERENCES home_threads(id);
      UPDATE home_messages SET thread_id = 1;
      CREATE INDEX home_messages_thread_idx ON home_messages(thread_id, id);
      DELETE FROM settings WHERE key = 'home-state';`);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
