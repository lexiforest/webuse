import { getSettings, saveSettings } from "../src/lib/server/global-config";
import { responseChunks } from "./responses-fixture";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createWebuseTools } from "../src/lib/server/assistant-tools";
import { runAssistant } from "../src/lib/server/assistant";
import { store } from "../src/lib/server/store";
import { sqlite } from "../src/lib/server/db";
import { lockWorkspace } from "../src/lib/server/workspace";
import { cancelExecution } from "../src/lib/server/orchestrator";
import { runtime } from "../src/lib/server/runtime";

const project = store.createProject({ name: "Agent controls", files: [
  { path: "runner.cjs", content: "console.log('ready'); setInterval(() => {}, 1000);" },
] });
const other = store.createProject({ name: "Other agent controls", files: [] });
const tools = createWebuseTools(project.id, project.workspacePath);
const invoke = async (name: string, args: unknown, signal?: AbortSignal) => {
  const result = await tools.find(tool => tool.name === name)!.execute("test", args as never, signal, undefined, {} as never);
  return JSON.parse((result.content[0] as { text: string }).text);
};
const cronState = () => { const value = store.projectMetadata(project.id)!; return { cron: value.cron, next_run_at: value.nextRunAt }; };
const jobs: number[] = [];
async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    assert.ok(Date.now() < deadline, "Execution did not reach the expected state");
    await delay(25);
  }
}
const originalFetch = globalThis.fetch;
const settings = getSettings();
try {
  const release = lockWorkspace(project.id);
  try {
    const updated = await invoke("update_project_settings", { cron: "0 2 * * *", crawlCommand: "node runner.cjs" });
    assert.equal(updated.settings.cron, "0 2 * * *");
    assert.equal(updated.settings.timezone, "UTC");
    assert.equal(updated.settings.crawlCommand, "node runner.cjs");
    await assert.rejects(invoke("update_project_settings", { unexpected: true }));
    const scheduled = cronState();
    assert.ok(Number(scheduled?.next_run_at) > Date.now());
    await invoke("update_project_settings", { crawlCommand: "node runner.cjs" });
    assert.deepEqual(cronState(), scheduled, "Unrelated settings must not shift the next run");
    await invoke("update_project_settings", { cron: "0 2 * * *" });
    assert.deepEqual(cronState(), scheduled, "Reapplying the same cron must not shift the next run");
    await assert.rejects(invoke("update_project_settings", { cron: "invalid" }), /five-field/);
    assert.equal(store.getProject(project.id)!.crawlCommand, "node runner.cjs");
    for (const patch of [{ cron: "* * * * * *" }, { cron: null }, { crawlCommand: "bad\0command" }, { crawlCommand: "x".repeat(16001) }, { name: "renamed" }, { projectId: other.id }, {}]) {
      await assert.rejects(invoke("update_project_settings", patch));
    }
    assert.throws(() => store.updateProject(project.id, { ...project, name: "renamed" }), /busy/);
    assert.notEqual(store.getProject(project.id)!.revision, project.revision, "Settings updates write webuse.yaml");
    assert.equal(readFileSync(join(project.workspacePath, "runner.cjs"), "utf8"), project.files.find(file => file.path === "runner.cjs")!.content);
    assert.equal(store.getProject(other.id)!.crawlCommand, "");
    await invoke("update_project_settings", { cron: "" });
    assert.deepEqual({ ...cronState() }, { cron: "", next_run_at: null });
    const aborted = AbortSignal.abort();
    await assert.rejects(invoke("update_project_settings", { crawlCommand: "aborted" }, aborted));
    assert.equal(store.getProject(project.id)!.crawlCommand, "node runner.cjs");
  } finally { release(); }

  const foreign = store.createJob(other.id)!;
  await assert.rejects(invoke("control_execution", { action: "stop", executionId: foreign.id }), /not found in this project/);
  assert.equal(store.getJob(foreign.id)!.status, "queued");
  store.cancelQueuedJob(foreign.id);
  for (const args of [{ action: "pause" }, { action: "resume" }, { action: "stop" }, { action: "stop", executionId: 0 }, { action: "start", executionId: foreign.id }]) {
    await assert.rejects(invoke("control_execution", args));
  }
  await assert.rejects(invoke("control_execution", { action: "start" }, AbortSignal.abort()));
  assert.equal(store.listJobs(project.id).length, 0);
  const queued = store.createJob(project.id)!;
  assert.equal((await invoke("control_execution", { action: "stop", executionId: queued.id })).execution.status, "cancelled");
  assert.equal((await invoke("control_execution", { action: "stop", executionId: queued.id })).stopRequested, false);

  const started = await invoke("control_execution", { action: "start" });
  jobs.push(started.execution.id);
  assert.equal(store.getJob(started.execution.id)!.metadata.assistantSample, undefined, "Full crawls must not inherit sample limits");
  await waitFor(() => store.listLogs(started.execution.id).some(log => log.message === "ready"));
  const listed = await invoke("list_executions", { limit: 1 });
  assert.deepEqual(listed.executions.map((job: { id: number }) => job.id), [started.execution.id]);
  assert.equal((await invoke("inspect_execution", { executionId: started.execution.id })).status, "running");
  const stopped = await invoke("control_execution", { action: "stop", executionId: started.execution.id });
  assert.equal(stopped.stopRequested, true);
  assert.match(stopped.message, /confirm termination/);
  await waitFor(() => store.getJob(started.execution.id)!.status === "cancelled");
  assert.equal(runtime.orchestrator.active.has(started.execution.id), false);
  await assert.rejects(invoke("list_executions", { limit: 51 }), /Limit/);

  // Verify the actual Pi loop can update metadata while holding the workspace lock,
  // and that a full execution outlives the conversation turn.
  saveSettings({ llm: { apiKey: "test", baseUrl: "http://model.invalid/v1", model: "test", contextWindow: "131072", maxOutputTokens: "8192" } });
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    for (const name of ["update_project_settings", "control_execution", "list_executions"]) {
      assert.ok(request.tools.some((tool: any) => tool.name === name));
    }
    assert.ok(runtime.workspaceLocks.has(project.id));
    const operation = [
      { name: "update_project_settings", arguments: JSON.stringify({ cron: "0 3 * * *" }) },
      { name: "control_execution", arguments: JSON.stringify({ action: "start" }) },
    ][calls++];
    const delta = operation ? { tool_calls: [{ index: 0, id: `control-${calls}`, type: "function", function: operation }] } : { content: "Schedule updated and full crawl queued." };
    const chunk = responseChunks();
    return new Response(chunk({ role: "assistant", ...delta }) + chunk({}, operation ? "tool_calls" : "stop"), { headers: { "content-type": "text/event-stream" } });
  };
  const session = store.getOrCreateSession(project.id)!;
  const result = await runAssistant({ projectId: project.id, sessionId: session.id, message: "Schedule this daily at 03:00 UTC and start a full crawl now." });
  assert.equal(result.error, undefined, result.content);
  assert.deepEqual(result.toolResults.map(tool => tool.name), ["update_project_settings", "control_execution"]);
  assert.equal(store.getProject(project.id)!.cron, "0 3 * * *");
  const full = store.listJobs(project.id, 1)[0];
  jobs.push(full.id);
  assert.equal(full.status, "running", "Ending the chat must not stop a requested full crawl");
  await invoke("control_execution", { action: "stop", executionId: full.id });
  await waitFor(() => store.getJob(full.id)!.status === "cancelled");
  assert.equal(store.getProject(project.id)!.cron, "0 3 * * *", "Stopping an execution leaves its schedule intact");
  await invoke("update_project_settings", { cron: "", crawlCommand: "" });
  assert.equal(store.getProject(project.id)!.crawlCommand, "");
} finally {
  globalThis.fetch = originalFetch;
  for (const id of jobs) cancelExecution(id);
  for (const id of jobs) await runtime.orchestrator.running.get(id);
  store.updateProjectSettings(project.id, { cron: "" });
  saveSettings(settings);
}
console.log("Project controls passed: locked-turn settings updates, cron validation and timing, project isolation, queued/running cancellation, full-run lifetime, and actual Pi tool calls.");
