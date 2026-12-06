import { lstatSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export function executionStateDirectory(project: string, id: number, create = false) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Invalid execution ID.");
  const root = resolve(project);
  const paths = [root, join(root, ".webuse"), join(root, ".webuse", "executions"), join(root, ".webuse", "executions", String(id))];
  if (create) for (const path of paths) {
    try {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`Unsafe execution directory: ${path}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      mkdirSync(path);
    }
  }
  return paths.at(-1)!;
}
