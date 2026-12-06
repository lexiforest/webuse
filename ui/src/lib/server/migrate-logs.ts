import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ExecutionLogWriter, logDirectory, readLogs, type LogStream } from "./execution-logs";

const receiptName = ".sqlite-migration.json";
type Source = { count: number; hash: string };
type Receipt = { version: 1; source: Source; files: { name: string; hash: string }[] };
type LegacyLog = { id: number; stream: LogStream; message: string; created_at: number };

function syncPath(path: string) {
  // Windows does not support opening directories for fsync.
  if (process.platform === "win32" && lstatSync(path).isDirectory()) return;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function fileHash(path: string) {
  const hash = createHash("sha256"), buffer = Buffer.alloc(64 * 1024);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!lstatSync(path).isFile()) throw new Error("Migration output must be a regular file.");
    for (let size; (size = readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, size));
    return hash.digest("hex");
  } finally { closeSync(fd); }
}

function outputFiles(directory: string) {
  return readdirSync(directory).filter(name => /^\d{12}\.log$/.test(name)).sort().map(name => ({ name, hash: fileHash(join(directory, name)) }));
}

function verify(directory: string, source: Source) {
  const path = join(directory, receiptName);
  if (lstatSync(path).isSymbolicLink()) throw new Error("Migration receipt must not be a symlink.");
  const receipt = JSON.parse(readFileSync(path, "utf8")) as Receipt;
  if (receipt.version !== 1 || receipt.source.count !== source.count || receipt.source.hash !== source.hash
    || JSON.stringify(receipt.files) !== JSON.stringify(outputFiles(directory))) {
    throw new Error(`Log migration verification failed: ${directory}. Database logs were retained.`);
  }
}

/** Run before starting workers. Keep SQLite intact until every retained export is durable. */
export function migrateLogs(db: DatabaseSync, projectDirectory: (workspace: string) => string) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'logs'").get()) return { executions: 0, rows: 0 };
  db.exec("BEGIN IMMEDIATE");
  let executions = 0, rows = 0;
  try {
    if (db.prepare("SELECT 1 FROM logs l LEFT JOIN executions j ON j.id = l.job_id LEFT JOIN projects p ON p.id = j.project_id WHERE p.id IS NULL LIMIT 1").get()) {
      throw new Error("Cannot migrate orphaned logs without their project. Database logs were retained.");
    }
    const jobs = db.prepare("SELECT DISTINCT j.id, p.workspace_path FROM logs l JOIN executions j ON j.id = l.job_id JOIN projects p ON p.id = j.project_id ORDER BY j.id");
    const entries = db.prepare("SELECT id, stream, message, created_at FROM logs WHERE job_id = ? ORDER BY id");
    for (const job of jobs.iterate() as Iterable<{ id: number; workspace_path: string }>) {
      const digest = createHash("sha256");
      const source: Source = { count: 0, hash: "" };
      for (const row of entries.iterate(job.id) as Iterable<LegacyLog>) {
        if (!["stdout", "stderr"].includes(row.stream) || typeof row.message !== "string" || !Number.isFinite(row.created_at)) throw new Error(`Invalid legacy log ${row.id}.`);
        digest.update(JSON.stringify(row)); source.count++;
      }
      source.hash = digest.digest("hex");
      const target = logDirectory(projectDirectory(job.workspace_path), job.id, true);
      const parent = dirname(target), state = join(parent, `.sqlite-migration-${job.id}`);
      const staged = join(state, "output"), original = join(state, "original");
      if (existsSync(state) && (!lstatSync(state).isDirectory() || lstatSync(state).isSymbolicLink())) throw new Error("Invalid log migration staging directory.");
      if (existsSync(join(target, receiptName))) {
        // A previous attempt published this execution before another export failed.
        verify(target, source);
      } else {
        if (existsSync(original)) {
          // A crash between the two renames left the original safely staged.
          if (!lstatSync(original).isDirectory() || lstatSync(original).isSymbolicLink()) throw new Error("Invalid original log directory.");
          if (readdirSync(target).length) throw new Error(`Log migration recovery conflict: ${target}`);
          rmSync(target, { recursive: true }); renameSync(original, target);
        }
        rmSync(state, { recursive: true, force: true });
        mkdirSync(staged, { recursive: true });
        const writer = new ExecutionLogWriter(staged, true);
        try {
          for (const row of entries.iterate(job.id) as Iterable<LegacyLog>) writer.append(row.stream, row.message, row.created_at);
          // Preserve newer file logs after the imported database history, applying
          // the same retention policy to the combined execution.
          let cursor: string | undefined;
          for (;;) {
            const page = readLogs(target, job.id, { direction: "forward", cursor, limit: 500 });
            for (const line of page.logs) writer.append(line.stream, line.message, line.createdAt);
            if (!page.hasMore) break;
            if (page.cursor === cursor) throw new Error("Log migration reader did not advance.");
            cursor = page.cursor;
          }
        } finally { writer.close(); }
        const receipt: Receipt = { version: 1, source, files: outputFiles(staged) };
        writeFileSync(join(staged, receiptName), JSON.stringify(receipt), { mode: 0o600 });
        syncPath(join(staged, receiptName)); syncPath(staged); syncPath(state); syncPath(parent);
        renameSync(target, original); syncPath(state); syncPath(parent);
        renameSync(staged, target); syncPath(state); syncPath(parent);
        verify(target, source);
      }
      rmSync(state, { recursive: true, force: true });
      syncPath(parent);
      executions++; rows += source.count;
    }
    // SQLite drops the table's indexes too. Unrelated tables are unchanged.
    db.exec("DROP TABLE logs; COMMIT");
    return { executions, rows };
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
