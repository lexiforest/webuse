import { sample as addSample } from "./sample-fixture";
import { GET as dataFiles } from "../src/routes/api/data-files";
import { getSettings, saveSettings } from "../src/lib/server/global-config";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { modelStatus, resolvedLlm, clearModelCache } from "../src/lib/server/models";
import { store } from "../src/lib/server/store";
import { crawlEnvironment, ensureOrchestrator } from "../src/lib/server/orchestrator";
import { visualSpiders } from "../shared/lib/project-config";
import { projectInput } from "../src/lib/server/http";
import { GET as exportData } from "../src/routes/api/data";
import { GET as getLogs } from "../src/routes/api/logs";
import { GET as getProjects } from "../src/routes/api/projects";
import { sqlite } from "../src/lib/server/db";
import { GET as getExecutions, POST as createExecution, DELETE as cancelExecution } from "../src/routes/api/executions";
import type { APIEvent } from "../src/lib/server/http";

const waitFor = async (predicate: () => boolean) => {
  const deadline = Date.now() + 8000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "Timed out waiting for execution evidence");
    await new Promise(resolve => setTimeout(resolve, 30));
  }
};

const apiEvent = (path: string, init?: RequestInit) => ({ request: new Request(`http://localhost/api/${path}`, init) }) as APIEvent;

if (process.platform !== "win32") {
  const originalPython = process.env.WEBUSE_PYTHON_COMMAND;
  const originalEnvironment = { ...process.env };
  const originalSettings = getSettings();
  const probe = join(process.env.WEBUSE_TEST_DIR!, "model-probe");
  const probes = probe + "-calls";
  writeFileSync(probe, `#!${process.execPath}
const fs = require('node:fs');
let input = '';
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
  const value = JSON.parse(input);
  fs.appendFileSync(${JSON.stringify(probes)}, 'probe\\n');
  const localModels = value.model === 'offline' ? [] : [{model:'local-model',baseUrl:'http://localhost:1234/v1',provider:'lmstudio'}];
  console.log(JSON.stringify({localModels,configured:value,models:value.apiKey === 'test-key' ? ['configured-model'] : []}));
});
`, { mode: 0o755 });
  try {
    process.env.WEBUSE_PYTHON_COMMAND = probe;
    for (const key of Object.keys(process.env)) if (key.startsWith("WEBUSE_LLM_") || key.startsWith("OPENAI_")) delete process.env[key];
    saveSettings({}); clearModelCache();
    const [selected, status] = await Promise.all([resolvedLlm(), modelStatus()]);
    assert.equal(selected.model, "local-model");
    assert.equal(status.connected, true);
    assert.equal(status.source, "discovered");
    assert.equal(readFileSync(probes, "utf8"), "probe\n", "Concurrent discovery must share one probe");
    saveSettings({ llm: { model: "configured-model", baseUrl: "http://model.invalid/v1", apiKey: "test-key" } });
    assert.equal((await resolvedLlm()).model, "configured-model");
    const explicit = await modelStatus();
    assert.equal(explicit.connected, true);
    assert.equal(JSON.stringify(explicit).includes("test-key"), false);
    saveSettings({ llm: { model: "offline", baseUrl: "http://model.invalid/v1" } });
    assert.equal((await modelStatus()).connected, false);
    assert.equal((await resolvedLlm()).model, "offline", "Do not silently switch an explicit selection to a local model");
    process.env.WEBUSE_LLM_MODEL = "configured-model"; process.env.WEBUSE_LLM_BASE_URL = "http://env.invalid/v1"; process.env.WEBUSE_LLM_API_KEY = "test-key";
    saveSettings({});
    assert.equal((await resolvedLlm()).baseUrl, "http://env.invalid/v1");
    delete process.env.WEBUSE_LLM_MODEL; delete process.env.WEBUSE_LLM_BASE_URL; delete process.env.WEBUSE_LLM_API_KEY;
    saveSettings({ llm: { model: "local-model", baseUrl: "http://localhost:1234/v1", apiKey: "" } });
    assert.equal((await resolvedLlm()).apiKey, "", "Do not send environment credentials to a saved local endpoint");
    assert.equal(crawlEnvironment().WEBUSE_LLM_API_KEY, "webuse-local");
    for (const key of Object.keys(process.env)) if (key.startsWith("WEBUSE_LLM_") || key.startsWith("OPENAI_")) delete process.env[key];
    saveSettings({}); clearModelCache();
    writeFileSync(probe, `#!${process.execPath}\nprocess.stdin.resume(); process.stdin.on('end',()=>console.log(JSON.stringify({localModels:[],models:[],configured:{model:'',baseUrl:'',apiKey:''}})));\n`, { mode: 0o755 });
    assert.equal((await modelStatus()).connected, false);
    assert.equal((await resolvedLlm()).model, "");
  } finally {
    process.env.WEBUSE_PYTHON_COMMAND = originalPython;
    for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
    Object.assign(process.env, originalEnvironment);
    saveSettings(originalSettings); clearModelCache();
  }

  const command = `${JSON.stringify(process.execPath)} crawler.cjs`;
  const project = store.createProject({ name: "Custom command", crawlCommand: command, files: [{ path: "crawler.cjs", content: `
const fs = require('node:fs');
const output = require("node:path").join(process.env.WEBUSE_DATA_DIR, "custom.jsonl");
fs.writeFileSync(output, JSON.stringify({cwd:process.cwd(), max:process.env.WEBUSE_MAX_REQUESTS, executionId:process.env.WEBUSE_EXECUTION_ID}) + '\\n');
const bytes = Buffer.from(JSON.stringify({title:'書籍'}) + '\\n');
fs.appendFileSync(output, bytes.subarray(0, 12));
setTimeout(() => { fs.appendFileSync(output, bytes.subarray(12)); fs.appendFileSync(output, 'invalid\\n' + JSON.stringify({last:true})); process.exit(7); }, 1200);
` }] });
  const created = await createExecution(apiEvent("executions", { method: "POST", body: JSON.stringify({ projectId: project.id }) }));
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.deepEqual(Object.keys(createdBody), ["execution"]);
  const execution = createdBody.execution;
  await waitFor(() => existsSync(join(project.workspacePath, "data", String(execution.id), "custom.jsonl")));
  assert.equal(store.getJob(execution.id)!.status, "running", "Records should appear while the command runs");
  await waitFor(() => store.getJob(execution.id)!.status === "failed");
  assert.equal(store.getJob(execution.id)!.command, command);
  assert.equal(store.getJob(execution.id)!.sampleCount, 0, "Output files are never imported, including malformed JSONL");
  assert.equal(store.listLogs(execution.id).filter(row => String(row.message).includes("malformed JSONL")).length, 0);
  const exported = dataFiles(apiEvent(`data-files?execution_id=${execution.id}&path=custom.jsonl`));
  assert.ok(exported.headers.get("content-disposition")?.includes("custom.jsonl"));
  assert.equal(await exported.text(), readFileSync(join(project.workspacePath, "data", String(execution.id), "custom.jsonl"), "utf8"));
  const listed = await getExecutions(apiEvent(`executions?project_id=${project.id}`)).json();
  assert.deepEqual(Object.keys(listed), ["executions"]);
  assert.deepEqual(listed.executions.map((item: { id: number }) => item.id), [execution.id]);
  const detail = await getExecutions(apiEvent(`executions?id=${execution.id}`)).json();
  assert.equal(detail.execution.status, "failed");
  const logs = await getLogs(apiEvent(`logs?execution_id=${execution.id}`)).json();
  assert.equal(logs.hasMore, false);
  assert.deepEqual(logs.logs, store.readLogs(execution.id).logs);
  assert.equal(getLogs(apiEvent("logs")).status, 400);
  assert.equal(getLogs(apiEvent("logs?execution_id=9999999")).status, 404);
  assert.equal(getLogs(apiEvent(`logs?execution_id=${execution.id}&cursor=../bad`)).status, 400);
  assert.equal(getLogs(apiEvent(`logs?execution_id=${execution.id}&limit=NaN`)).status, 400);
  const searched = await getLogs(apiEvent(`logs?execution_id=${execution.id}&q=malformed&stream=stderr`)).json();
  assert.equal(searched.logs.length, 0);

  const data = await exportData(apiEvent(`data?execution_id=${execution.id}`)).json();
  assert.deepEqual(data.samples, store.listSamples(execution.id));
  for (let index = 0; index < 23; index++) addSample(execution.id, { index });
  const allItems = store.listSamples(execution.id);
  const middle = await exportData(apiEvent(`data?execution_id=${execution.id}&page=2&page_size=10`)).json();
  assert.deepEqual(middle.samples, allItems.slice(10, 20));
  assert.deepEqual(middle.pagination, { page: 2, pageSize: 10, totalItems: 23, totalPages: 3 });
  const last = await exportData(apiEvent(`data?execution_id=${execution.id}&page=999&page_size=10`)).json();
  assert.equal(last.pagination.page, 3);
  assert.deepEqual(last.samples, allItems.slice(20));
  assert.equal(exportData(apiEvent(`data?execution_id=${execution.id}&format=jsonl`)).status, 400);
  for (let index = 0; index < 22; index++) sqlite.prepare("INSERT INTO executions(project_id,status,command,created_at,updated_at,finished_at) VALUES(?,'succeeded','fixture',1,1,1)").run(project.id);
  const jobs = store.listJobs(project.id);
  const jobPage = await getExecutions(apiEvent(`executions?project_id=${project.id}&page=2&page_size=10`)).json();
  assert.deepEqual(jobPage.executions.map((row: { id: number }) => row.id), jobs.slice(10, 20).map(row => row.id));
  assert.equal(jobPage.pagination.totalItems, 23, "Execution totals respect the project filter");
  const finalJobs = await getExecutions(apiEvent(`executions?project_id=${project.id}&page=999&page_size=20`)).json();
  assert.equal(finalJobs.pagination.page, 2);
  assert.equal(finalJobs.executions.length, 3);
  const projects = store.listProjects();
  const projectPage = await getProjects(apiEvent("projects?page=2&page_size=1")).json();
  assert.deepEqual(projectPage.projects.map((row: { id: number }) => row.id), projects.slice(1, 2).map(row => row.id));
  assert.equal(projectPage.pagination.totalItems, projects.length);
  for (const [name, get] of [["projects", getProjects], ["executions", getExecutions], ["data", exportData]] as const) {
    for (const query of ["page=0", "page=-1", "page=1.5", "page=NaN", "page=9007199254740992", "page_size=0", "page_size=101", "page_size=", "page_size=2.5"]) {
      assert.equal(get(apiEvent(`${name}?${query}${name === "data" ? `&execution_id=${execution.id}` : ""}`)).status, 400, `${name}: ${query}`);
    }
  }
  const emptyPage = await getExecutions(apiEvent("executions?project_id=999999&page=99&page_size=20")).json();
  assert.deepEqual(emptyPage.pagination, { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 });

  const current = store.getProject(project.id)!;
  store.updateProject(project.id, { ...current, files: [{ path: "crawler.cjs", content: `const fs = require('node:fs'); fs.writeFileSync(require('node:path').join(process.env.WEBUSE_DATA_DIR, 'custom.jsonl'), JSON.stringify({max:process.env.WEBUSE_MAX_REQUESTS})+'\\n'); setInterval(()=>{},1000);` }] });
  const sample = store.createJob(project.id, { assistantSample: { maxRequests: 2, deadline: Date.now() + 60_000 } })!;
  ensureOrchestrator();
  await waitFor(() => existsSync(join(project.workspacePath, "data", String(sample.id), "custom.jsonl")));
  assert.equal(cancelExecution(apiEvent(`executions?id=${sample.id}`, { method: "DELETE" })).status, 200);
  await waitFor(() => store.getJob(sample.id)!.status === "cancelled");
  assert.deepEqual(JSON.parse(readFileSync(join(project.workspacePath, "data", String(sample.id), "custom.jsonl"), "utf8")), { max: "2" });

  const broken = store.createProject({ name: "Log write failure", crawlCommand: "exit 0", files: [] });
  mkdirSync(join(broken.workspacePath, ".webuse"), { recursive: true });
  writeFileSync(join(broken.workspacePath, ".webuse/logs"), "Not a directory");
  try {
    const failed = store.createJob(broken.id)!;
    ensureOrchestrator();
    await waitFor(() => store.getJob(failed.id)!.status === "failed");
    assert.match(String(store.getJob(failed.id)!.metadata.logError), /directory|EEXIST/);
    assert.equal(store.getJob(failed.id)!.metadata.reason, "orchestrator_error");
  } finally {
    rmSync(join(broken.workspacePath, ".webuse/logs"));
    store.deleteProject(broken.id);
  }

}

assert.ok(projectInput({ name: "Bad", files: [], crawlCommand: 42 }).error);
const files = [
  { path: "spiders/books.py", content: 'class BooksSpider:\n    spider_config_path = "spiders/books.yaml"' },
  { path: "spiders/books.yaml", content: 'start_urls: [https://example.com]\npages:\n  default:\n    extract:\n      books:\n        fields:\n          title: title' },
];
const visual = visualSpiders({ spiders: { books: { path: "spiders/books.py" }, direct: "spiders/books.yaml", missing: { config: "missing.yaml" } } }, files, { "spiders/books.py": { classes: [{ name: "BooksSpider", configPath: "spiders/books.yaml", startUrls: [], routes: {}, handlers: [] }] } });
assert.equal(visual.spiders.length, 2);
assert.deepEqual(visual.spiders[0].config.start_urls, ["https://example.com"]);
assert.ok(visual.notes.some(note => note.includes("missing.yaml")));
console.log("Features passed: model discovery/precedence/status, custom commands, original file downloads, bounded previews, and referenced YAML visualization.");
