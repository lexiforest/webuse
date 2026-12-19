import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ExecutionLogWriter, logDirectory, readLogs, type LogStream } from "./execution-logs";
import { managedLogs } from "../../../shared/lib/runtime-paths";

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

function moveLogFile(source: string, target: string) {
  if (!lstatSync(source).isFile()) throw new Error(`Unsafe legacy log: ${source}`);
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (!existing) linkSync(source, target);
  else if (!existing.isFile() || fileHash(source) !== fileHash(target)) {
    throw new Error(`Log migration conflict: ${target}. Both files were retained.`);
  }
  syncPath(dirname(target));
  unlinkSync(source);
}

function finishLogDirectory(source: string, target: string) {
  const remaining = readdirSync(source);
  if (remaining.length === 1 && remaining[0] === ".DS_Store" &&
      lstatSync(join(source, ".DS_Store")).isFile() && !existsSync(join(target, ".DS_Store"))) {
    moveLogFile(join(source, ".DS_Store"), join(target, ".DS_Store"));
  } else if (remaining.length) return;
  rmdirSync(source);
}

// Limit the migration to registered executions and Webuse's segment names.
// Custom log.file paths and unrelated directories must stay where they are.
function migrateLogFiles(db: DatabaseSync, projectDirectory: (workspace: string) => string) {
  const job = db.prepare("SELECT 1 FROM executions WHERE id = ? AND project_id = ?");
  for (const row of db.prepare("SELECT id, workspace_path FROM projects").iterate()) {
    const project = projectDirectory(String(row.workspace_path));
    const legacy = join(project, "logs");
    if (!lstatSync(project, { throwIfNoEntry: false })?.isDirectory() ||
        !lstatSync(legacy, { throwIfNoEntry: false })?.isDirectory()) continue;
    let migrated = false;
    for (const entry of readdirSync(legacy, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[1-9]\d*$/.test(entry.name) || !job.get(entry.name, row.id)) continue;
      const source = join(legacy, entry.name);
      const files = readdirSync(source).filter(name => /^\d{12}\.log$/.test(name) || name === receiptName);
      if (!files.length) continue;
      const target = logDirectory(project, Number(entry.name), true);
      for (const file of files) moveLogFile(join(source, file), join(target, file));
      finishLogDirectory(source, target);
      migrated = true;
    }
    if (migrated) finishLogDirectory(legacy, join(project, managedLogs));
  }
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
  migrateLogFiles(db, projectDirectory);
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
      const project = projectDirectory(job.workspace_path);
      const target = logDirectory(project, job.id, true);
      const parent = dirname(target), stageName = `.sqlite-migration-${job.id}`;
      const state = join(parent, stageName);
      // An older version may have stopped between staging and publishing the export.
      const legacy = join(project, "logs"), oldState = join(legacy, stageName);
      if (lstatSync(legacy, { throwIfNoEntry: false })?.isDirectory() &&
          lstatSync(oldState, { throwIfNoEntry: false })?.isDirectory()) {
        if (existsSync(state)) throw new Error(`Log migration recovery conflict: ${state}`);
        renameSync(oldState, state);
        finishLogDirectory(legacy, parent);
      }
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
