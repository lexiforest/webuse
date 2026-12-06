import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIEvent } from "@solidjs/start/server";
import { store } from "../src/lib/server/store";
import { sqlite } from "../src/lib/server/db";
import { GET, POST, PUT } from "../src/routes/api/projects";

const event = (method: string, value?: unknown, id?: number) => ({ request: new Request(`http://localhost/api/projects${id ? `?id=${id}` : ""}`, { method, ...(value ? { headers: { "content-type": "application/json" }, body: JSON.stringify(value) } : {}) }) }) as APIEvent;
const columns = (sqlite.prepare("PRAGMA table_info(projects)").all() as { name: string }[]).map(column => column.name);
assert.deepEqual(columns, ["id", "project_name", "workspace_path", "panel_layout"]);
const files = [{ path: "webuse.yaml", content: "spiders: {}\ncrawl_command: python crawler.py\n" }, { path: "crawler.py", content: "print('crawler')\n" }];
const response = await POST(event("POST", { name: "Model fixture", files }));
assert.equal(response.status, 201);
const { project, session } = await response.json();
try {
  assert.equal(project.crawlCommand, "python crawler.py");
  assert.equal(project.files.length, 2);
  assert.equal(session.thinkingLevel, "medium");
  store.appendMessage(session.id, "user", "Keep this conversation");
  store.saveMonitoringPanels(project.id, ["http", "errors"]);
  const execution = store.createJob(project.id)!;
  assert.equal(execution.metadata.workspacePath, project.workspacePath);
  store.cancelQueuedJob(execution.id);
  const updated = await PUT(event("PUT", { name: "Renamed model fixture", cron: "0 2 * * *", files: project.files, revision: project.revision }, project.id));
  assert.equal(updated.status, 200);
  const saved = store.getProject(project.id)!;
  assert.equal(saved.name, "Renamed model fixture");
  assert.equal(saved.workspacePath, project.workspacePath);
  assert.equal(readFileSync(join(project.workspacePath, "crawler.py"), "utf8"), "print('crawler')\n");
  assert.equal(store.listMessages(session.id)[0].content, "Keep this conversation");
  assert.deepEqual(store.monitoringPanels(project.id), ["http", "errors"]);
  const beforeInvalid = store.listProjects().length;
  assert.equal((await POST(event("POST", { name: "Unknown field", unexpected: true, files: [] }))).status, 400);
  assert.equal(store.listProjects().length, beforeInvalid);
  assert.ok((await GET(event("GET")).json()).projects.some((row: { id: number }) => row.id === project.id));
  assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(), []);
} finally { store.deleteProject(project.id); }
console.log("Project model passed: four-column schema, project API, preserved workspaces/conversations/layout, mixed files, and input validation.");
