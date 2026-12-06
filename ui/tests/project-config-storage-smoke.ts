import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { store } from "../src/lib/server/store";

const project = store.createProject({ name: "File settings source", files: [{ path: "webuse.yaml", content: "# Keep me\nspiders: {}\ncrawl_command: original\ncron: '* * * * *'\n" }] });
try {
  const path = join(project.workspacePath, "webuse.yaml");
  writeFileSync(path, readFileSync(path, "utf8").replace("original", "external"));
  assert.equal(store.getProject(project.id)!.crawlCommand, "external");
  store.updateProjectSettings(project.id, { cron: "0 * * * *" });
  assert.match(readFileSync(path, "utf8"), /# Keep me/);
  assert.equal(parse(readFileSync(path, "utf8")).crawl_command, "external");
  const due = store.projectMetadata(project.id)!.nextRunAt!;
  store.enqueueDueJobs(due);
  store.enqueueDueJobs(due);
  const jobs = store.listJobs(project.id);
  assert.equal(jobs.length, 1, "Same scheduled time cannot enqueue twice");
  store.cancelQueuedJob(jobs[0].id);
  writeFileSync(path, "spiders: {}\ncron: ''\ncrawl_command: echo changed\n");
  assert.equal(store.projectMetadata(project.id)!.nextRunAt, null);
  assert.equal(store.projectMetadata(project.id)!.crawlCommand, "echo changed");
  store.enqueueDueJobs(due + 60_000);
  assert.equal(store.listJobs(project.id).length, 1, "External YAML edits disable scheduling");
} finally { store.deleteProject(project.id); }
console.log("Project config passed: YAML edits, scheduler updates, and duplicate prevention.");
