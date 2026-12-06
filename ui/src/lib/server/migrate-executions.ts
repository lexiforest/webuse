import type { DatabaseSync } from "node:sqlite";
import { lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { executionStateDirectory } from "./execution-state";
import { copyMigrationFile } from "./migrate-data";

function directoryExists(path: string) {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Unsafe migration directory: ${path}`);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

// Publish and verify files before removing the originals. Identical destinations
// are safe to retry after interruption; conflicting destinations are never replaced.
function moveDirectory(source: string, destination: string) {
  if (!directoryExists(destination)) mkdirSync(destination);
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name), to = join(destination, entry.name);
    if (entry.isDirectory()) moveDirectory(from, to);
    else {
      copyMigrationFile(from, to);
      unlinkSync(from);
    }
  }
  rmdirSync(source);
}

export function migrateExecutionState(db: DatabaseSync, projectDirectory: (name: string) => string, legacyRoot: string) {
  if (!directoryExists(legacyRoot)) return;
  for (const job of db.prepare("SELECT j.id,p.workspace_path FROM executions j JOIN projects p ON p.id=j.project_id ORDER BY j.id").iterate()) {
    const id = Number(job.id), source = join(legacyRoot, String(id));
    const project = projectDirectory(String(job.workspace_path));
    const destination = executionStateDirectory(project, id);
    if (resolve(source) === destination || !directoryExists(source)) continue;
    executionStateDirectory(project, id, true);
    moveDirectory(source, destination);
  }
  // Unknown directories may belong to deleted projects; preserve them.
  if (!readdirSync(legacyRoot).length) rmdirSync(legacyRoot);
}
