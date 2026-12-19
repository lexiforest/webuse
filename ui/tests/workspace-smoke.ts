import { projectFolderName } from "../shared/lib/project-name";
import { runtime } from "../src/lib/server/runtime";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { initializeProjectGit } from "../src/lib/server/project-git";
import { store } from "../src/lib/server/store";
import { sqlite } from "../src/lib/server/db";
import { cloneWorkspace, lockWorkspace, readWorkspaceFile, projectDirectory, workspaceRoot } from "../src/lib/server/workspace";
import { PATCH as saveFiles } from "../src/routes/api/projects";
import { GET as viewFile } from "../src/routes/api/project-file";
import type { APIEvent } from "../src/lib/server/http";

const project = store.createProject({ name: "Workspace", files: [{ path: "crawler.py", content: "original" }] });
assert.throws(() => store.createProject({ name: "Invalid", files: [{ path: "../escape", content: "bad" }] }), /Invalid/);
const afterFailure = store.createProject({ name: "After failure", files: [] });
assert.ok(afterFailure.id > project.id + 1, "Failed creation must not reuse a filesystem identity");
const root = project.workspacePath;
assert.ok(existsSync(join(root, ".git")), "New projects have a Git repository");
const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" });
assert.notEqual(git(root, "rev-parse", "--verify", "HEAD").status, 0, "Creation does not commit");
assert.equal(git(root, "ls-files").stdout, "", "Creation does not stage files");
for (const path of [".env", ".env.local", "nested/.env.production", ".venv/pyvenv.cfg", "__pycache__/crawler.pyc", ".webuse/state/crawl-test.json", ".webuse/logs/1/000000000001.log", "state/checkpoint", "data/items.jsonl", "logs/run.log", "output/items.csv"]) {
  assert.equal(git(root, "check-ignore", path).status, 0, path);
}
for (const path of ["crawler.py", "webuse.yaml", ".env.example", ".env.sample", ".env.template"]) {
  assert.equal(git(root, "check-ignore", path).status, 1, path);
}
const customIgnore = "private/\n!data/\n";
const customProject = store.createProject({ name: "Custom Git", files: [{ path: ".gitignore", content: customIgnore }] });
const originalIgnore = readFileSync(join(customProject.workspacePath, ".gitignore"), "utf8");
assert.ok(originalIgnore.endsWith(customIgnore));
initializeProjectGit(customProject.workspacePath);
assert.equal(readFileSync(join(customProject.workspacePath, ".gitignore"), "utf8"), originalIgnore);
assert.equal(git(customProject.workspacePath, "check-ignore", "private/file").status, 0);
assert.equal(git(customProject.workspacePath, "check-ignore", "data/items.jsonl").status, 1);
const nested = join(customProject.workspacePath, "nested");
mkdirSync(nested);
initializeProjectGit(nested);
assert.equal(existsSync(join(nested, ".git")), false, "Reuse the containing repository");
const originalPath = process.env.PATH;
try {
  process.env.PATH = "";
  assert.throws(() => store.createProject({ name: "Missing Git", files: [] }), /Git is required/);
  assert.equal(existsSync(projectDirectory("missing_git")), false, "Failed init removes the new workspace");
  assert.ok(!store.listProjects().some(project => project.name === "Missing Git"), "Failed init removes metadata");
} finally {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
}
assert.equal(sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(project.id)?.workspace_path, "workspace");
assert.equal(root, join(workspaceRoot, "workspace"), "New workspace folders use snake_case");
for (const [name, folder] of [
  ["My Crawler", "my_crawler"], ["myHTTPParser", "my_http_parser"], ["ProductPrices", "product_prices"],
  ["Books / Prices: 2026!", "books_prices_2026"], ["Already_snake_case", "already_snake_case"],
  ["Café Books", "café_books"], ["書籍 爬蟲", "書籍_爬蟲"],
]) assert.equal(projectFolderName(name), folder);
for (const name of [".", "..", "", "NUL", "bad\0name", "x".repeat(121)]) {
  assert.throws(() => store.createProject({ name, files: [] }), /name|folder|characters/i);
}
for (const path of ["../escape", "/absolute", "a/b", "a\\b", ".", "..", ""]) {
  assert.throws(() => projectDirectory(path), /name|folder|characters/i);
}
const display = store.createProject({ name: "Books / Prices: 2026!", files: [] });
assert.equal(display.name, "Books / Prices: 2026!");
assert.equal(display.workspacePath, join(workspaceRoot, "books_prices_2026"));
assert.throws(() => store.createProject({ name: "Books Prices 2026", files: [] }), /already exists/);
assert.ok(!store.listProjects().some(project => project.name === "Books Prices 2026"));
const missing = store.createProject({ name: "Missing folder", files: [] });
store.updateProject(missing.id, { ...missing, name: "Renamed missing folder" });
rmSync(missing.workspacePath, { recursive: true });
assert.throws(() => store.createProject({ name: "Missing folder", files: [] }), /already exists/,
  "Registered workspace paths remain reserved even when their directory is missing");
store.deleteProject(missing.id);
assert.throws(() => store.createProject({ name: project.name, files: [] }), /already exists/);
const occupied = join(workspaceRoot, "occupied"); mkdirSync(occupied); writeFileSync(join(occupied, "keep.txt"), "keep");
assert.throws(() => store.createProject({ name: "occupied", files: [] }), /already exists/);
assert.equal(readFileSync(join(occupied, "keep.txt"), "utf8"), "keep");
assert.ok(!store.listProjects().some(project => project.name === "occupied"), "Failed creation leaves no project row");
assert.equal(readFileSync(join(root, "crawler.py"), "utf8"), "original");
assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'project_files'").get(), undefined);

writeFileSync(join(root, "crawler.py"), "external edit");
assert.throws(() => store.saveWorkspace(project.id, project.files, project.revision), /changed on disk/);
assert.equal(readFileSync(join(root, "crawler.py"), "utf8"), "external edit", "Stale saves must not overwrite an external editor");
const latest = store.getProject(project.id)!;
assert.notEqual(latest.revision, project.revision);
for (const path of ["../escape", "/absolute", "a/../b", "a\\b", ".git/config", "a\0b"]) {
  assert.throws(() => store.saveWorkspace(project.id, [{ path, content: "bad" }], latest.revision), /Invalid|excluded/);
}
assert.throws(() => store.saveWorkspace(project.id, [{ path: "crawler.py", content: "must not change" }, { path: "crawler.py/nested", content: "bad" }], latest.revision), /conflicts/);
assert.equal(readFileSync(join(root, "crawler.py"), "utf8"), "external edit");
const release = lockWorkspace(project.id);
assert.throws(() => store.updateProject(project.id, { ...latest }), /busy/);
assert.throws(() => store.saveWorkspace(project.id, latest.files, latest.revision), /busy/);
assert.throws(() => store.deleteProject(project.id), /busy/);
release();

mkdirSync(join(root, "fixtures"));
writeFileSync(join(root, "fixtures", "image.bin"), Buffer.from([0, 1, 2, 255]));
writeFileSync(join(root, "large.txt"), "x".repeat(256_001));
writeFileSync(join(root, ".env"), "SECRET=local-only");
mkdirSync(join(root, ".venv"));
writeFileSync(join(root, ".venv", "keep"), "environment");
const beforeSave = store.getProject(project.id)!;
assert.deepEqual(beforeSave.omitted, ["fixtures/image.bin", "large.txt"]);
const firstPage = readWorkspaceFile(root, "large.txt");
assert.equal(firstPage.content.length, 256_000);
assert.equal(firstPage.nextOffset, 256_000);
assert.equal(readWorkspaceFile(root, "large.txt", firstPage.nextOffset!).content, "x");
assert.equal(readWorkspaceFile(root, "large.txt", firstPage.nextOffset!).nextOffset, null);
assert.equal(readWorkspaceFile(root, "fixtures/image.bin").binary, true);
assert.throws(() => readWorkspaceFile(root, "../escape"), /Invalid/);
assert.equal(readWorkspaceFile(root, ".env").content, "SECRET=local-only");
assert.throws(() => readWorkspaceFile(root, "large.txt", -1), /offset/);
assert.throws(() => store.saveWorkspace(project.id, [...beforeSave.files, { path: "large.txt", content: "overwrite" }], beforeSave.revision), /local editor/);
const view = (revision: string, path = "large.txt") => viewFile({ request: new Request(`http://local/api/project-file?${new URLSearchParams({ id: String(project.id), path, revision })}`) } as APIEvent);
assert.equal(view("stale").status, 409);
assert.equal(view(beforeSave.revision, "../escape").status, 400);
assert.equal((await view(beforeSave.revision).json()).content.length, 256_000);
const unicode = "a".repeat(255_999) + "😀中文";
writeFileSync(join(root, "unicode.txt"), unicode);
const unicodePage = readWorkspaceFile(root, "unicode.txt");
assert.equal(unicodePage.nextOffset, 255_999);
assert.equal(unicodePage.content + readWorkspaceFile(root, "unicode.txt", unicodePage.nextOffset!).content, unicode);
rmSync(join(root, "unicode.txt"));
store.saveWorkspace(project.id, beforeSave.files.map(file => file.path === "crawler.py" ? { ...file, content: "second" } : file), beforeSave.revision);
assert.equal(readFileSync(join(root, "fixtures", "image.bin")).length, 4);
assert.ok(existsSync(join(root, "large.txt")));
const queued = store.createJob(project.id)!;
assert.equal(queued.metadata.workspacePath, root);
assert.equal(JSON.parse(sqlite.prepare("SELECT metadata FROM executions WHERE id = ?").get(queued.id)?.metadata as string).workspacePath, "workspace");
assert.equal(existsSync(join(root, "..", "versions")), false);
store.cancelQueuedJob(queued.id);

writeFileSync(join(root, "crawler.py"), "third");
store.updateProjectSettings(project.id, { cron: "* * * * *" });
runtime.projectSchedules.set(project.id, { cron: "* * * * *", nextRunAt: 1 });
store.enqueueDueJobs();
const scheduled = store.listJobs(project.id).find(job => job.status === "queued")!;
assert.equal(scheduled.metadata.workspacePath, root);
store.cancelQueuedJob(scheduled.id);
const sample = store.createJob(project.id, { assistantSample: { maxRequests: 1, deadline: Date.now() + 60_000 } })!;
writeFileSync(join(root, "crawler.py"), "fourth after enqueue");
assert.equal(sample.metadata.workspacePath, root);
assert.equal(readFileSync(join(root, "crawler.py"), "utf8"), "fourth after enqueue");
store.finishJob(sample.id, "succeeded", { itemCount: 1 });
assert.equal(store.getJob(sample.id)!.metadata.workspacePath, root);
assert.equal(readFileSync(join(root, ".env"), "utf8"), "SECRET=local-only");
assert.equal(readFileSync(join(root, ".venv", "keep"), "utf8"), "environment");
if (process.platform !== "win32") {
  const revision = store.getProject(project.id)!.revision;
  chmodSync(join(root, "crawler.py"), 0o755);
  assert.notEqual(store.getProject(project.id)!.revision, revision, "Executable modes participate in editor conflict detection");
  symlinkSync(join(root, "crawler.py"), join(root, "linked"));
  assert.throws(() => store.getProject(project.id), /Symlinks/);
  rmSync(join(root, "linked"));
}

// Save the same payload as the UI: new env files, nested variants, then edits.
const envFiles = [".env", ".env.local", "nested/.env.production"];
const envProject = store.createProject({ name: "Env editor", files: [] });
const saveEnv = async (files: { path: string; content: string }[], revision: string) => saveFiles({ request: new Request(`http://local/api/projects?id=${envProject.id}`, {
  method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ files, revision }),
}) } as APIEvent);
const envCreated = await saveEnv(envFiles.map(path => ({ path, content: "TEST_VALUE=first\n" })), envProject.revision);
assert.equal(envCreated.status, 200);
const envCurrent = (await envCreated.json()).project;
assert.deepEqual(envCurrent.files.map((file: { path: string }) => file.path), envFiles);
const envEdited = await saveEnv(envCurrent.files.map((file: { path: string }) => ({ ...file, content: "TEST_VALUE=edited\n" })), envCurrent.revision);
assert.equal(envEdited.status, 200);
for (const path of envFiles) assert.equal(readFileSync(join(envProject.workspacePath, path), "utf8"), "TEST_VALUE=edited\n");
assert.equal((await saveEnv(envCurrent.files, envCurrent.revision)).status, 409, "Env edits participate in revision checks");
const envLatest = store.getProject(envProject.id)!;
for (const path of ["../.env", ".git/config", ".venv/.env"]) assert.equal((await saveEnv([{ path, content: "bad" }], envLatest.revision)).status, 400);
store.deleteProject(envProject.id);

// Clone an empty local repository without network access or modifying the user's Git history.
const gitSource = join(workspaceRoot, "git-source");
const gitInit = spawnSync("git", ["init", "--bare", gitSource], { encoding: "utf8" });
assert.equal(gitInit.status, 0, gitInit.stderr);
const imported = store.createProject({ name: "Git import", files: [] });
rmSync(imported.workspacePath, { recursive: true }); // Git clone needs a destination without scaffold files or Git metadata.
await cloneWorkspace(imported.id, gitSource, imported.workspacePath);
writeFileSync(join(imported.workspacePath, "crawler.py"), "editable clone");
const importedSaved = store.getProject(imported.id)!;
assert.equal(importedSaved.files[0].content, "editable clone");
assert.ok(existsSync(join(imported.workspacePath, ".git")));

const renameProject = store.createProject({ name: "before-rename", files: [{ path: "crawler.py", content: "preserved" }] });
const session = store.getOrCreateSession(renameProject.id)!;
store.appendMessage(session.id, "user", "Keep my conversation");
store.saveAssistantState(session.id, [{ type: "session", cwd: renameProject.workspacePath }, { type: "message", text: "keep" }]);
const renameJob = store.createJob(renameProject.id)!;
const storedState = sqlite.prepare("SELECT entries FROM assistant_state WHERE session_id = ?").get(session.id)?.entries;
const storedMetadata = sqlite.prepare("SELECT metadata FROM executions WHERE id = ?").get(renameJob.id)?.metadata;
assert.throws(() => store.updateProject(renameProject.id, { ...renameProject, name: project.name }), /already exists/);
assert.throws(() => store.updateProject(renameProject.id, { ...renameProject, name: "bad\0name" }), /control characters/);
// A folder with this name already exists, but display-name updates never touch it.
let renamed = store.updateProject(renameProject.id, { ...renameProject, name: "occupied" })!;
assert.equal(renamed.name, "occupied");
assert.equal(readFileSync(join(occupied, "keep.txt"), "utf8"), "keep");
renamed = store.updateProject(renameProject.id, { ...renamed, name: "After rename: Books / Prices" })!;
assert.equal(renamed.name, "After rename: Books / Prices");
assert.equal(renamed.workspacePath, renameProject.workspacePath);
assert.equal(renamed.workspacePath, join(workspaceRoot, "before_rename"));
assert.equal(readFileSync(join(renamed.workspacePath, "crawler.py"), "utf8"), "preserved");
assert.equal(store.listMessages(session.id)[0].content, "Keep my conversation");
assert.equal((store.getAssistantState(session.id)[0] as { cwd: string }).cwd, renameProject.workspacePath);
assert.equal(store.getJob(renameJob.id)?.status, "queued", "Renaming is safe with queued executions");
assert.equal(store.getJob(renameJob.id)?.metadata.workspacePath, renameProject.workspacePath);
assert.equal(sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(renamed.id)?.workspace_path, "before_rename");
assert.equal(sqlite.prepare("SELECT entries FROM assistant_state WHERE session_id = ?").get(session.id)?.entries, storedState);
assert.equal(sqlite.prepare("SELECT metadata FROM executions WHERE id = ?").get(renameJob.id)?.metadata, storedMetadata);
store.finishJob(renameJob.id, "succeeded");
// A failed display-name update leaves the name and workspace intact.
sqlite.exec(`CREATE TRIGGER reject_test_rename BEFORE UPDATE OF project_name ON projects WHEN NEW.project_name = 'rollback-rename' BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
assert.throws(() => store.updateProject(renamed.id, { ...renamed, name: "rollback-rename" }), /test rollback/);
sqlite.exec("DROP TRIGGER reject_test_rename");
assert.equal(store.getProject(renamed.id)?.name, renamed.name);
assert.equal(store.getProject(renamed.id)?.workspacePath, renamed.workspacePath);
assert.equal(existsSync(join(workspaceRoot, "rollback-rename")), false);
console.log("Workspaces passed: snake_case folders, collision/path rejection, independent display names, preserved conversations, disk persistence, conflict detection, binary files, live-source scheduling, and Git import.");
