import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { createWebuseTools } from "../src/lib/server/assistant-tools";
import { cancelExecution, ensureOrchestrator } from "../src/lib/server/orchestrator";
import { runtime } from "../src/lib/server/runtime";
import { store } from "../src/lib/server/store";

const originalPython = process.env.WEBUSE_PYTHON_COMMAND;
const python = process.platform === "win32" ? resolve("../.venv/Scripts/python.exe") : resolve("../.venv/bin/python");
assert.ok(existsSync(python), "Pause/resume integration test requires the Python dev environment (uv sync --extra dev)");
process.env.WEBUSE_PYTHON_COMMAND = python;
const source = `from pathlib import Path
from time import sleep
from webuse import Spider
from pydantic import BaseModel

class Item(BaseModel):
    url: str
from webuse.http import Response

class Client:
    def request(self, method, url, **kwargs):
        if url.endswith('/1') and not Path('release').exists():
            Path('waiting').write_text('ready')
            sleep(60)
        return Response(url=url, status_code=200, content=b'<h1>ok</h1>')

class Books(Spider):
    item_model = Item
    pipelines = [{"type": "jsonl"}]
    concurrency = 1
    start_urls = ['https://example.com/' + str(i) for i in range(3)]
    def parse(self, response):
        return {'url': response.url}
    def run(self, **options):
        return super().run(client=Client(), **options)
`;
const project = store.createProject({ name: "Pause resume", files: [
  { path: "webuse.yaml", content: "spiders:\n  first: first.py\n  books: books.py\n  last: last.py\n" },
  { path: "first.py", content: source.replace("range(3)", "range(1)") },
  { path: "books.py", content: source },
  { path: "last.py", content: source.replace("range(3)", "range(1)") },
] });
const tools = createWebuseTools(project.id, project.workspacePath);
async function control(action: string, executionId?: number) {
  const result = await tools.find(tool => tool.name === "control_execution")!.execute("test", { action, executionId } as never, undefined, undefined, {} as never);
  return JSON.parse((result.content[0] as { text: string }).text);
}
async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 15000;
  while (!check()) { assert.ok(Date.now() < deadline, JSON.stringify(store.listJobs(project.id))); await delay(25); }
}
let id: number | undefined;
try {
  // A queued pause does not require an existing crawl checkpoint.
  const queued = store.createJob(project.id)!;
  await control("pause", queued.id);
  assert.equal(store.getJob(queued.id)!.status, "paused");
  assert.throws(() => store.createJob(project.id), /paused execution/);
  store.reconcileRunningJobs();
  assert.equal(store.getJob(queued.id)!.status, "paused", "Paused jobs survive server restart reconciliation");
  await control("stop", queued.id);
  assert.equal(store.getJob(queued.id)!.status, "cancelled");

  id = (await control("start")).execution.id;
  await waitFor(() => existsSync(join(project.workspacePath, "waiting")));
  const paused = await control("pause", id);
  assert.equal(paused.execution.status, "paused");
  assert.equal(runtime.orchestrator.active.has(id!), false);
  assert.equal(runtime.orchestrator.running.has(id!), false);
  const records = () => readFileSync(join(project.workspacePath, "data", String(id), "items.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(records().length, 2, "Completed spider and first item are retained");
  assert.throws(() => store.createJob(project.id), /paused execution/);
  const db = new DatabaseSync(join(project.workspacePath, ".webuse/state/request.sqlite"), { readOnly: true });
  try {
    const states = db.prepare("SELECT status FROM requests WHERE namespace='books' ORDER BY rowid").all().map(row => row.status);
    assert.deepEqual(states, ["succeeded", "in_flight", "enqueued"]);
  } finally { db.close(); }
  const checkpoint = join(project.workspacePath, ".webuse", "executions", String(id), "checkpoint.json");
  const manifest = JSON.parse(readFileSync(checkpoint, "utf8"));
  assert.deepEqual(manifest.completed, ["first"]);
  assert.equal(manifest.current, "books");
  // Simulate upgrading a project while its execution is paused.
  const state = realpathSync(join(project.workspacePath, ".webuse", "state"));
  const legacy = join(realpathSync(project.workspacePath), "state");
  renameSync(state, legacy);
  for (const entry of [manifest, ...Object.values(manifest.checkpoints)]) {
    entry.path = join(legacy, "request.sqlite");
  }
  writeFileSync(checkpoint, JSON.stringify(manifest));
  writeFileSync(join(project.workspacePath, "release"), "resume");
  await control("resume", id);
  await waitFor(() => !["queued", "running"].includes(store.getJob(id!)!.status));
  assert.equal(store.getJob(id!)!.status, "succeeded", JSON.stringify(store.listLogs(id!)));
  assert.match(store.getJob(id!)!.command, /--resume/);
  assert.equal(existsSync(legacy), false);
  const restored = JSON.parse(readFileSync(checkpoint, "utf8"));
  assert.equal(restored.checkpoints.first.path, join(state, "request.sqlite"));
  assert.equal(restored.path, join(state, "request.sqlite"));
  assert.equal(records().length, 5, "Resume skips completed spiders, preserves records, and starts later spiders");
  assert.deepEqual(records().map((row: { url: string }) => row.url), ["https://example.com/0", "https://example.com/0", "https://example.com/1", "https://example.com/2", "https://example.com/0"]);
  await assert.rejects(control("resume", id), /cannot resume/);

  store.updateProjectSettings(project.id, { crawlCommand: "node -e 'setInterval(() => {}, 1000)'" });
  const custom = store.createJob(project.id)!;
  await assert.rejects(control("pause", custom.id), /default Webuse command/);
  cancelExecution(custom.id);
} finally {
  if (id !== undefined) { cancelExecution(id); await runtime.orchestrator.running.get(id); }
  process.env.WEBUSE_PYTHON_COMMAND = originalPython;
  ensureOrchestrator();
}
console.log("Pause/resume passed: real Python checkpoints, in-flight replay, multi-spider progress, output preservation, agent controls, and queued pause/restart.");
