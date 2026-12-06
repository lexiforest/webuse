import type { DatabaseSync } from "node:sqlite";
import { constants, closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, readSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, extname, join } from "node:path";
import { executionDataDirectory } from "./execution-files";

type Job = { id: number; workspace_path: string; metadata: string | null };
function digest(path: string) {
  const hash = createHash("sha256"), buffer = Buffer.alloc(64 * 1024);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { for (let size; (size = readSync(fd, buffer, 0, buffer.length, null));) hash.update(buffer.subarray(0, size)); }
  finally { closeSync(fd); }
  return hash.digest("hex");
}
function writeAll(fd: number, value: string | Buffer) {
  const data = typeof value === "string" ? Buffer.from(value) : value;
  let offset = 0;
  while (offset < data.length) offset += writeSync(fd, data, offset, data.length - offset);
}
function publish(path: string, write: (fd: number) => void) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  try { write(fd); fsyncSync(fd); } catch (error) { closeSync(fd); unlinkSync(temporary); throw error; }
  closeSync(fd);
  try {
    if (existsSync(path)) {
      if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink() || digest(path) !== digest(temporary)) throw new Error(`Migration output conflicts with ${path}`);
    } else linkSync(temporary, path);
    const directory = openSync(dirname(path), "r");
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } finally { unlinkSync(temporary); }
}

export function copyMigrationFile(source: string, destination: string) {
  if (lstatSync(source).isSymbolicLink() || !lstatSync(source).isFile()) throw new Error(`Unsafe legacy file: ${source}`);
  publish(destination, fd => {
    const input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW), buffer = Buffer.alloc(65536);
    try { for (let size; (size = readSync(input, buffer, 0, buffer.length, null));) writeAll(fd, buffer.subarray(0, size)); }
    finally { closeSync(input); }
  });
  if (digest(source) !== digest(destination)) throw new Error("Legacy file changed during migration.");
}

/** Export and verify every legacy record before dropping full-record storage.
 * Published files are deterministic, so interruption before COMMIT is retryable.
 */
export function migrateExecutionData(db: DatabaseSync, projectDirectory: (name: string) => string, workDirectory?: string) {
  const cleanup = () => {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='data_migration_cleanup'").get()) return;
    for (const row of db.prepare("SELECT source,destination,digest FROM data_migration_cleanup").all()) {
      const source = String(row.source), destination = String(row.destination);
      if (existsSync(source)) {
        if (digest(destination) !== row.digest || digest(source) !== row.digest) throw new Error("Legacy output changed before migration cleanup.");
        unlinkSync(source);
      }
    }
    db.exec("DROP TABLE data_migration_cleanup; VACUUM");
  };
  cleanup();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='data_items'").get()) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("CREATE TABLE data_migration_cleanup(source TEXT PRIMARY KEY, destination TEXT NOT NULL, digest TEXT NOT NULL)");
    const orphan = db.prepare("SELECT 1 FROM data_items d LEFT JOIN executions j ON j.id=d.job_id LEFT JOIN projects p ON p.id=j.project_id WHERE p.id IS NULL LIMIT 1").get();
    if (orphan) throw new Error("Cannot migrate orphaned execution records.");
    const jobs = db.prepare("SELECT j.id,p.workspace_path,j.metadata FROM executions j JOIN projects p ON p.id=j.project_id ORDER BY j.id");
    for (const job of jobs.iterate() as Iterable<Job>) {
      const metadata = JSON.parse(job.metadata || "{}");
      const hasRecords = db.prepare("SELECT 1 FROM data_items WHERE job_id=? LIMIT 1").get(job.id);
      const source = typeof metadata.outputPath === "string" ? metadata.outputPath : workDirectory ? join(workDirectory, String(job.id), "items.jsonl") : undefined;
      const sources = [
        ...(source ? [{ source, name: `output${extname(source) || ".jsonl"}` }] : []),
        ...(workDirectory ? [{ source: join(workDirectory, String(job.id), "metrics.json"), name: "metrics.json" }] : []),
      ].filter(file => existsSync(file.source));
      if (hasRecords || sources.length || metadata.monitoring || metadata.itemCount !== undefined) {
        const root = executionDataDirectory(projectDirectory(job.workspace_path), job.id, true);
        const directory = join(root, ".webuse-migration");
        if (existsSync(directory) && (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory())) throw new Error("Unsafe migration directory.");
        mkdirSync(directory, { recursive: true });
        if (hasRecords) {
          const existing = db.prepare("SELECT COUNT(*) count, COALESCE(SUM(length(CAST(item AS BLOB))),0) bytes FROM execution_samples WHERE execution_id=?").get(job.id)!;
          let count = Number(existing.count), bytes = Number(existing.bytes);
          publish(join(directory, "records.jsonl"), fd => {
            for (const row of db.prepare("SELECT id,item,created_at FROM data_items WHERE job_id=? ORDER BY id").iterate(job.id)) {
              const item = String(row.item);
              const value = JSON.parse(item); // Abort rather than lose malformed legacy data.
              writeAll(fd, item + "\n");
              const size = Buffer.byteLength(item);
              if (value && typeof value === "object" && !Array.isArray(value) && count < 100 && size <= 65536 && bytes + size <= 1048576) {
                db.prepare("INSERT OR IGNORE INTO execution_samples(execution_id,sample_id,spider,item,created_at) VALUES(?,?,'',?,?)").run(job.id, `legacy-${row.id}`, item, row.created_at as number);
                count++; bytes += size;
              }
            }
          });
        }
        for (const { source, name } of sources) {
          const destination = join(directory, name);
          copyMigrationFile(source, destination);
          db.prepare("INSERT OR REPLACE INTO data_migration_cleanup VALUES(?,?,?)").run(source, destination, digest(destination));
        }
        if (metadata.monitoring || metadata.itemCount !== undefined) publish(join(directory, "execution.json"), fd => writeAll(fd, JSON.stringify({ monitoring: metadata.monitoring, itemCount: metadata.itemCount }) + "\n"));
      }
      const checkpoint = workDirectory && join(workDirectory, String(job.id), "checkpoint.json");
      if (checkpoint && existsSync(checkpoint)) {
        if (lstatSync(checkpoint).isSymbolicLink()) throw new Error("Unsafe legacy checkpoint.");
        const state = JSON.parse(readFileSync(checkpoint, "utf8"));
        state.execution_id = String(job.id);
        const temporary = `${checkpoint}.${randomUUID()}.tmp`;
        writeFileSync(temporary, JSON.stringify(state), { flag: "wx", mode: 0o600 });
        renameSync(temporary, checkpoint);
      }
      delete metadata.monitoring;
      delete metadata.itemCount;
      delete metadata.outputPath;
      db.prepare("UPDATE executions SET metadata=? WHERE id=?").run(JSON.stringify(metadata), job.id);
    }
    db.exec("DROP TABLE data_items; COMMIT;");
  } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; }
  cleanup();
}
