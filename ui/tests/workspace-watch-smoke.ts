import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appendFileSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { APIEvent } from "../src/lib/server/http";
import { WorkspaceWatchCache, stopWorkspaceWatches } from "../src/lib/server/workspace-watch";
import { readWorkspace, workspaceRoot } from "../src/lib/server/workspace";
import { store } from "../src/lib/server/store";
import { runtime } from "../src/lib/server/runtime";
import { sqlite } from "../src/lib/server/db";
import { GET } from "../src/routes/api/projects";
import { GET as getFile } from "../src/routes/api/project-file";

const root = join(workspaceRoot, "watch-tests");
mkdirSync(root);
writeFileSync(join(root, "crawler.py"), "original");
let now = 10_000, scans = 0;
class Watcher extends EventEmitter {
  closed = false;
  close() { this.closed = true; }
}
const watchers: Watcher[] = [];
const cache = new WorkspaceWatchCache({
  now: () => now,
  read: path => { scans++; return readWorkspace(path); },
  watch: (_path, changed) => {
    const watcher = new Watcher();
    watcher.on("change", changed); watchers.push(watcher);
    return watcher;
  },
});
try {
  const original = cache.read(root);
  for (let n = 0; n < 10; n++) assert.equal(cache.read(root), original);
  assert.equal(scans, 1, "Unchanged polls must not read or hash file contents");
  assert.equal(watchers.length, 1, "Editors share a watcher for the same workspace");
  writeFileSync(join(root, "crawler.py"), "external");
  watchers[0].emit("change", "change", "crawler.py");
  now += 100;
  watchers[0].emit("change", "change", "crawler.py");
  now += 100;
  assert.equal(cache.read(root), original, "Burst is still being debounced");
  now += 100;
  assert.equal(cache.read(root).files[0].content, "external");
  assert.equal(scans, 2);
  for (const path of [".git/index", "nested/.venv/file", "node_modules/a", ".webuse/selectors.json", "logs/custom.log", ".webuse/logs/1/000000000001.log", "nested\\__pycache__\\a"]) {
    watchers[0].emit("change", "change", path);
  }
  now += 1000; cache.read(root);
  assert.equal(scans, 2, "Excluded paths must not invalidate the cache");
  watchers[0].emit("change", "rename", null);
  now += 200; cache.read(root);
  assert.equal(scans, 3, "Missing filenames still invalidate the workspace");
  for (let n = 0; n < 11; n++) {
    watchers[0].emit("change", "change", "crawler.py");
    now += 100;
  }
  cache.read(root);
  assert.equal(scans, 4, "Continuous activity cannot postpone a refresh indefinitely");
  writeFileSync(join(root, "crawler.py"), "missed event");
  now += 60_000;
  assert.equal(cache.read(root).files[0].content, "missed event");
  writeFileSync(join(root, "crawler.py"), "manual reload");
  assert.equal(cache.read(root, true).files[0].content, "manual reload");
  writeFileSync(join(root, "crawler.py"), "internal write");
  cache.invalidate(root);
  assert.equal(cache.read(root).files[0].content, "internal write");
  watchers[0].emit("error", new Error("watch failed"));
  assert.ok(watchers[0].closed);
  writeFileSync(join(root, "crawler.py"), "fallback");
  assert.equal(cache.read(root).files[0].content, "fallback");
  assert.equal(watchers.length, 1, "Failed watchers retry with backoff");
  now += 60_000; cache.read(root);
  assert.equal(watchers.length, 2);
  renameSync(root, `${root}-old`);
  mkdirSync(root); writeFileSync(join(root, "replacement.py"), "new inode");
  assert.equal(cache.read(root).files[0].path, "replacement.py");
  assert.ok(watchers[1].closed, "Replacing the root closes the old inode watcher");
  assert.equal(watchers.length, 3);
  rmSync(root, { recursive: true });
  assert.throws(() => cache.read(root), /ENOENT/);
  assert.ok(watchers[2].closed, "Missing workspaces release their watcher");
} finally { cache.close(); rmSync(`${root}-old`, { recursive: true, force: true }); }

mkdirSync(root); writeFileSync(join(root, "crawler.py"), "first");
let attempts = 0;
const unsupported = new WorkspaceWatchCache({ now: () => now, watch: () => { attempts++; throw new Error("Unsupported"); } });
try {
  unsupported.read(root);
  writeFileSync(join(root, "crawler.py"), "second");
  assert.equal(unsupported.read(root).files[0].content, "second");
  assert.equal(attempts, 1);
} finally { unsupported.close(); }

// Idle expiry requires no further HTTP requests, including after a tab closes.
mock.timers.enable({ apis: ["setTimeout"] });
const idleWatcher = new Watcher();
const idle = new WorkspaceWatchCache({ watch: () => idleWatcher });
try {
  idle.read(root);
  mock.timers.tick(119_000);
  assert.equal(idleWatcher.closed, false);
  idle.read(root);
  mock.timers.tick(119_000);
  assert.equal(idleWatcher.closed, false, "Polling renews the idle deadline");
  mock.timers.tick(1000);
  assert.equal(idleWatcher.closed, true);
} finally { idle.close(); mock.timers.reset(); }

// Exercise the actual OS watcher, including atomic saves and nested additions/removals.
const native = new WorkspaceWatchCache();
async function eventually(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    assert.ok(Date.now() < deadline, "Native watcher did not invalidate the editor cache");
    await delay(50);
  }
}
try {
  const initial = native.read(root);
  assert.equal(native.read(root), initial, "Native watching must be active, not using the scan-on-poll fallback");
  writeFileSync(join(root, "temporary"), "atomic edit");
  renameSync(join(root, "temporary"), join(root, "crawler.py"));
  assert.equal(native.read(root), initial, "Disk writes wait for the watcher debounce before refreshing");
  await eventually(() => native.read(root).files[0].content === "atomic edit");
  mkdirSync(join(root, "spiders"));
  writeFileSync(join(root, "spiders", "new.py"), "new file");
  await eventually(() => native.read(root).files.some(file => file.path === "spiders/new.py"));
  rmSync(join(root, "spiders"), { recursive: true });
  await eventually(() => native.read(root).files.length === 1);
} finally { native.close(); rmSync(root, { recursive: true, force: true }); }

const project = store.createProject({ name: "Watched editor", files: [
  { path: "crawler.py", content: "a" }, { path: ".webuse/notes.md", content: "editable" },
] });
const get = (query = "") => GET({ request: new Request(`http://local/api/projects?id=${project.id}&watch=1${query}`) } as APIEvent);
try {
  const first = await get().json();
  assert.equal(first.project.files.find((file: { path: string }) => file.path === ".webuse/notes.md").content, "editable");
  assert.equal(first.project.files.find((file: { path: string }) => file.path === "crawler.py").content, "a");
  assert.deepEqual(await get(`&since=${first.version}`).json(), { unchanged: true, version: first.version });
  const log = ".webuse/logs/42/000000000001.log";
  const file = (path: string, offset = 0) => getFile({ request: new Request(
    `http://local/api/project-file?id=${project.id}&path=${encodeURIComponent(path)}&revision=${first.project.revision}&offset=${offset}`
  ) } as APIEvent);
  mkdirSync(join(project.workspacePath, ".webuse/logs", "42"), { recursive: true });
  writeFileSync(join(project.workspacePath, log), "x".repeat(256_000));
  if (process.platform !== "win32") {
    symlinkSync(project.workspacePath, join(project.workspacePath, ".webuse/logs", "linked"));
    assert.equal(file(".webuse/logs/linked/crawler.py").status, 400);
  }
  mkdirSync(join(project.workspacePath, ".webuse/state"), { recursive: true });
  mkdirSync(join(project.workspacePath, ".webuse/executions/42"), { recursive: true });
  mkdirSync(join(project.workspacePath, ".webuse/executions/43"));
  const runtimeText = [
    ".webuse/logs/42/.sqlite-migration.json", ".webuse/selectors.json", ".webuse/state/crawl.json",
    ".webuse/executions/42/checkpoint.json", ".webuse/executions/42/diagnostics.json", ".webuse/executions/42/metrics.json",
  ];
  for (const path of runtimeText) writeFileSync(join(project.workspacePath, path), "{}");
  const database = ".webuse/state/request.sqlite";
  writeFileSync(join(project.workspacePath, database), "SQLite format 3\0");
  mkdirSync(join(project.workspacePath, "logs"));
  writeFileSync(join(project.workspacePath, "logs/custom.log"), "custom");
  const listed = await get("&force=1").json();
  assert.deepEqual(listed.project.logPaths, [log, "logs/custom.log"]);
  assert.deepEqual(listed.project.runtimePaths, [...runtimeText, database].sort());
  assert.deepEqual(listed.project.emptyFolders, [".webuse/executions/43"]);
  assert.equal((await file(database).json()).binary, true);
  for (const path of runtimeText) assert.equal((await file(path).json()).content, "{}");
  for (const path of [...runtimeText, database, ".webuse/state/new.json"]) {
    assert.throws(() => store.saveWorkspace(project.id, [{ path, content: "replace" }], first.project.revision), /excluded/);
  }
  writeFileSync(join(project.workspacePath, runtimeText[2]), "updated");
  assert.equal((await file(runtimeText[2]).json()).content, "updated");
  assert.equal((await file("logs/custom.log").json()).content, "custom");
  assert.notEqual(listed.version, first.version);
  assert.equal(listed.project.revision, first.project.revision);
  assert.deepEqual(listed.project.files, first.project.files);
  appendFileSync(join(project.workspacePath, log), "new output");
  const page = await file(log).json();
  assert.equal(page.nextOffset, 256_000);
  assert.equal((await file(log, page.nextOffset).json()).content, "new output");
  assert.equal(file(".webuse/logs/../crawler.py").status, 400);
  assert.throws(() => store.saveWorkspace(project.id, [{ path: log, content: "replace" }], first.project.revision), /excluded/);
  store.saveWorkspace(project.id, first.project.files, first.project.revision);
  assert.equal((await file(runtimeText[2]).json()).content, "updated");
  assert.equal((await file(database).json()).binary, true);
  assert.equal((await file(log, page.nextOffset).json()).content, "new output");
  // Metadata changes must not disappear behind a file-only revision.
  store.updateProjectSettings(project.id, { crawlCommand: "echo changed" });
  const metadata = await get(`&since=${listed.version}`).json();
  assert.equal(metadata.project.crawlCommand, "echo changed");
  assert.notEqual(metadata.version, listed.version);
  writeFileSync(join(project.workspacePath, "crawler.py"), "external edit");
  assert.throws(() => store.saveWorkspace(project.id, project.files, project.revision), /changed on disk/,
    "Saves check disk even before a watcher event is delivered");
  const forced = await get(`&since=${metadata.version}&force=1`).json();
  assert.equal(forced.project.files.find((file: { path: string }) => file.path === "crawler.py").content, "external edit");
  const saved = store.saveWorkspace(project.id, [{ path: "crawler.py", content: "saved" }], forced.project.revision)!;
  assert.equal((await get(`&since=${forced.version}`).json()).project.files[0].content, "saved", "UI writes invalidate immediately");
  const renamed = store.updateProject(project.id, { ...saved, name: "Watched renamed" })!;
  assert.equal((await get().json()).project.workspacePath, renamed.workspacePath);
  store.deleteProject(project.id);
  assert.equal(get().status, 404);
} finally { stopWorkspaceWatches(); }
assert.ok(runtime.workspaceWatches, "The cache lives in shared runtime state");
console.log("Workspace watchers passed: cached polls, debounce, ignored paths, missed events, fallback, expiry, native atomic/nested edits, API versions, and uncached save conflicts.");
