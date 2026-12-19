import { existsSync, lstatSync, readFileSync, statSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { projectSettings, patchProjectSettings, type ProjectSettings } from "../../../shared/lib/project-settings";
import { projectDirectory, type ProjectFile } from "./workspace";
import { nextCronTime } from "../../../shared/lib/cron";
import { runtime } from "./runtime";

function projectConfigPath(root: string) {
  const path = join(root, "webuse.yaml");
  try { if (lstatSync(path).isSymbolicLink()) throw new Error("Symlinks are not supported for webuse.yaml."); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return path;
}
function writeConfig(path: string, source: string) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, source, { flag: "wx", mode: existsSync(path) ? statSync(path).mode & 0o777 : 0o644 });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}
export function readProjectSettings(root: string) {
  return projectSettings(readFileSync(projectConfigPath(root), "utf8"));
}
export function projectFilesWithSettings(files: ProjectFile[], patch: Partial<ProjectSettings> = {}) {
  const current = files.find(file => file.path === "webuse.yaml");
  const content = patchProjectSettings(current?.content || "spiders: {}\n", patch);
  return [...files.filter(file => file.path !== "webuse.yaml"), { path: "webuse.yaml", content }];
}
export function writeProjectSettings(root: string, patch: Partial<ProjectSettings>) {
  const path = projectConfigPath(root);
  const content = existsSync(path) ? readFileSync(path, "utf8") : "spiders: {}\n";
  writeConfig(path, patchProjectSettings(content, patch));
  runtime.workspaceWatches?.invalidate(root);
}

export function projectModifiedAt(root: string) {
  try { return statSync(join(root, "webuse.yaml")).mtimeMs; }
  catch { try { return statSync(root).mtimeMs; } catch { return 0; } }
}
export function projectSchedule(id: number, cron: string, now = Date.now()) {
  if (!cron) { runtime.projectSchedules.delete(id); return null; }
  let value = runtime.projectSchedules.get(id);
  if (!value || value.cron !== cron) {
    value = { cron, nextRunAt: nextCronTime(cron, now) };
    runtime.projectSchedules.set(id, value);
  }
  return value.nextRunAt;
}

