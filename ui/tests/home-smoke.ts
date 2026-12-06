import { getSettings, saveSettings } from "../src/lib/server/global-config";
import { encodedResponseChunks } from "./responses-fixture";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIEvent } from "@solidjs/start/server";
import { sqlite } from "../src/lib/server/db";
import { store } from "../src/lib/server/store";
import { runtime } from "../src/lib/server/runtime";
import { homeOverview, inspectStatusExecution, listStatusExecutions } from "../src/lib/server/home-status";
import { homeSnapshot, queueHomeMessage, startHomeTurn } from "../src/lib/server/home-assistant";
import { GET, POST, PATCH, DELETE } from "../src/routes/api/home-assistant";
import { GET as overview } from "../src/routes/api/home";
import { diagnosticsFixture } from "./diagnostics-fixture";

const event = (body: unknown) => ({ request: new Request("http://localhost/api/home-assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }) as APIEvent;
const originalSettings = getSettings(), originalFetch = globalThis.fetch, wasStopping = runtime.orchestrator.stopping;
const waitFor = async (check: () => boolean) => {
  const deadline = Date.now() + 5000;
  while (!check()) { assert.ok(Date.now() < deadline, "Webie did not reach expected state"); await new Promise(resolve => setTimeout(resolve, 10)); }
};
const requests: any[] = [];
let mode: "tools" | "chat" | "hold" | "error" | "settings" = "tools", turn = 0;
let finish: (() => void) | undefined;
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), "http://home.invalid/v1/responses");
  const request = JSON.parse(String(init?.body)); requests.push(request);
  assert.deepEqual(request.tools.map((tool: any) => tool.name).sort(), ["get_global_settings", "inspect_execution", "list_executions", "monitor_project", "monitor_status", "project_status", "update_global_settings"], "Interactive Webie has settings tools, but no native filesystem, shell, or crawler mutation tools");
  assert.ok(!JSON.stringify(request.input).includes("PRIVATE_PROJECT_CONTEXT"));
  assert.ok(!JSON.stringify(request.input).includes("PRIVATE_HOME_SETTINGS_KEY"), "Settings tool results must not expose the configured API key");
  if (mode === "error") return new Response(JSON.stringify({ error: { message: "Model unavailable" } }), { status: 400 });
  const chunk = encodedResponseChunks();
  if (mode === "hold") return new Response(new ReadableStream({ start(output) {
    output.enqueue(chunk({ role: "assistant", content: "Checking runs.", reasoning_content: "Read current evidence." }));
    finish = () => { output.enqueue(chunk({}, "stop")); output.close(); };
    init?.signal?.addEventListener("abort", () => output.error(new DOMException("Aborted", "AbortError")), { once: true });
  } }), { headers: { "content-type": "text/event-stream" } });
  const settingsTool = mode === "settings" ? [
    { name: "get_global_settings", arguments: "{}" },
    { name: "update_global_settings", arguments: JSON.stringify({ runtime: { concurrency: 3 }, harness: { maxToolCalls: 20 } }) },
  ][turn++] : undefined;
  const tools = settingsTool || (mode === "tools" && turn++ === 0);
  return new Response(new ReadableStream({ start(output) {
    output.enqueue(chunk({ role: "assistant", ...(tools ? { content: "Let me check project statuses first.", tool_calls: [{ index: 0, id: `status-${turn}`, type: "function", function: settingsTool || { name: "project_status", arguments: "{}" } }] } : { content: "Review the latest execution in [your project](/projects/1)." }) }));
    output.enqueue(chunk({}, tools ? "tool_calls" : "stop")); output.close();
  } }), { headers: { "content-type": "text/event-stream" } });
};

try {
  runtime.orchestrator.stopping = false;
  sqlite.exec("DELETE FROM home_messages; UPDATE settings SET value = json_object('entries', json('[]'), 'thinkingLevel', 'medium') WHERE key = 'home-state'");
  saveSettings({ llm: { model: "home", baseUrl: "http://home.invalid/v1", contextWindow: "131072", maxOutputTokens: "8192" } });
  assert.equal((await overview().json()).counts.projects, store.listProjects().length);
  assert.equal(requests.length, 0, "Dashboard and loading chat must not invoke a model");
  GET(); assert.equal(requests.length, 0);
  assert.equal(homeOverview({ projectId: 999999 }).counts.projects, 0);
  const project = store.createProject({ name: "Home status fixture", files: [{ path: "crawler.py", content: "do not edit" }] });
  const thread = store.getOrCreateSession(project.id)!;
  store.appendMessage(thread.id, "user", "PRIVATE_PROJECT_CONTEXT");
  const failed = store.createJob(project.id)!; store.finishJob(failed.id, "failed");
  let status = homeOverview({ projectId: project.id });
  assert.equal(status.counts.attention, 1);
  assert.equal(status.projects[0].href, `/projects/${project.id}/threads/${thread.id}`);
  assert.equal(status.attention[0].href, `/executions/${failed.id}/logs`);
  const succeeded = store.createJob(project.id)!; store.finishJob(succeeded.id, "succeeded");
  assert.equal(homeOverview({ projectId: project.id }).counts.attention, 0, "A new successful execution clears the older failure");
  assert.equal(inspectStatusExecution(succeeded.id).diagnostics, null, "Missing diagnostics remain unknown");
  store.updateJobMetadata(succeeded.id, { diagnostics: diagnosticsFixture });
  assert.match(homeOverview({ projectId: project.id }).attention[0].detail, /challenge/);
  assert.equal(listStatusExecutions({ projectId: project.id, status: "failed" }).executions[0].id, failed.id);
  assert.equal(listStatusExecutions({ projectId: project.id, since: new Date(Date.now() + 100000).toISOString() }).executions.length, 0);
  assert.throws(() => listStatusExecutions({ since: "invalid" }));
  assert.throws(() => inspectStatusExecution(999999));
  for (let i = 0; i < 25; i++) store.appendLog(failed.id, "stderr", `log-${i}: ${"x".repeat(2000)}`);
  const details = inspectStatusExecution(failed.id);
  assert.equal(details.logs.length, 20); assert.equal(details.logs[0].message.length, 1000); assert.equal(details.truncated, true);
  assert.ok(!("command" in details)); assert.ok(!("metadata" in details));
  const queued = store.createJob(project.id)!;
  const running = store.createJob(project.id)!;
  sqlite.prepare("UPDATE executions SET status = 'running', started_at = ? WHERE id = ?").run(Date.now(), running.id);
  store.appendMessage(thread.id, "assistant", "Model failed", { error: "Model failed" });
  assert.equal(homeOverview({ projectId: project.id }).counts.attention, 1);
  runtime.assistantTurns.set(project.id, { sessionId: thread.id, text: "", thinking: "", tools: [], status: "", listeners: new Set() });
  store.appendMessage(thread.id, "user", "queued", { pending: true });
  status = homeOverview({ projectId: project.id });
  assert.equal(status.counts.running, 2); assert.equal(status.counts.queued, 1); assert.equal(status.counts.attention, 0);
  runtime.assistantTurns.delete(project.id);
  assert.equal(homeOverview({ projectId: project.id }).counts.queued, 2);
  store.appendMessage(thread.id, "assistant", "Stopped", { error: "Cancelled", stopped: true });
  assert.equal(homeOverview({ projectId: project.id }).counts.attention, 0);
  const before = { messages: store.listMessages(thread.id), state: store.getAssistantState(thread.id), projects: store.listProjects() };

  assert.equal((await POST(event({ message: "" }))).status, 400);
  assert.equal((await POST(event({ message: "x".repeat(32001) }))).status, 400);
  assert.equal((await PATCH(event({ thinkingLevel: "invalid" }))).status, 400);
  assert.equal((await PATCH(event({ thinkingLevel: "high" }))).status, 200);
  assert.equal((await POST(event({ message: "HOME_FIRST: what needs attention?" }))).status, 202);
  await waitFor(() => !runtime.homeAssistant);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].reasoning?.effort, "high");
  assert.ok(requests[1].input.some((message: any) => message.type === "function_call_output" && message.output.includes("Home status fixture")));
  assert.equal(homeSnapshot().messages.at(-1)?.metadata.toolResults[0].status, "succeeded");
  assert.equal(homeSnapshot().messages.at(-1)?.content, "Review the latest execution in [your project](/projects/1).");
  assert.equal(homeSnapshot().messages.at(-1)?.metadata.thinking, "Let me check project statuses first.");
  assert.equal(homeSnapshot().thinkingLevel, "high");
  assert.match((sqlite.prepare("SELECT json_extract(value, '$.entries') AS entries FROM settings WHERE key = 'home-state'").get() as { entries: string }).entries, /HOME_FIRST/);
  mode = "chat"; queueHomeMessage("HOME_SECOND: create a crawler"); await waitFor(() => !runtime.homeAssistant);
  assert.ok(JSON.stringify(requests.at(-1).input).includes("HOME_FIRST"), "Home restores its own Pi session");
  assert.deepEqual(store.listProjects(), before.projects, "Home conversation does not create projects");
  assert.deepEqual(store.listMessages(thread.id), before.messages);
  assert.deepEqual(store.getAssistantState(thread.id), before.state);
  assert.equal(readFileSync(join(project.workspacePath, "crawler.py"), "utf8"), "do not edit");

  mode = "hold"; queueHomeMessage("HOME_HOLD"); await waitFor(() => !!finish && !!homeSnapshot().progress?.thinking);
  queueHomeMessage("HOME_QUEUED");
  assert.equal(homeSnapshot().messages.at(-1)?.metadata.queued, true);
  mode = "chat"; finish!(); await waitFor(() => !runtime.homeAssistant);
  assert.match(JSON.stringify(requests.at(-1).input.at(-1)), /HOME_QUEUED/);
  mode = "hold"; finish = undefined; queueHomeMessage("HOME_STOP"); await waitFor(() => !!finish);
  queueHomeMessage("HOME_CANCELLED");
  const projectController = new AbortController(); runtime.assistants.set(project.id, projectController);
  DELETE(); await waitFor(() => !runtime.homeAssistant);
  assert.equal(projectController.signal.aborted, false, "Stopping Webie leaves project agents running"); runtime.assistants.delete(project.id);
  assert.ok(homeSnapshot().messages.some(message => message.content === "HOME_CANCELLED" && message.metadata.cancelled));
  assert.ok(!requests.some(request => JSON.stringify(request.input.at(-1)).includes("HOME_CANCELLED")));

  mode = "error"; queueHomeMessage("HOME_ERROR"); await waitFor(() => !runtime.homeAssistant);
  assert.ok(homeSnapshot().messages.at(-1)?.metadata.error);
  assert.equal(overview().status, 200, "Model failure does not break the status dashboard");
  mode = "chat";
  runtime.orchestrator.stopping = true; queueHomeMessage("HOME_RESTART_QUEUE");
  assert.equal(homeSnapshot().messages.at(-1)?.metadata.queued, true);
  runtime.orchestrator.stopping = false; startHomeTurn(); await waitFor(() => !runtime.homeAssistant);
  assert.match(JSON.stringify(requests.at(-1).input.at(-1)), /HOME_RESTART_QUEUE/);
  assert.equal(store.getSession(thread.id)?.thinkingLevel, "medium", "Home thinking is independent of projects");
  store.finishJob(queued.id, "cancelled"); store.finishJob(running.id, "cancelled");
  saveSettings({ llm: { apiKey: "PRIVATE_HOME_SETTINGS_KEY", model: "home", baseUrl: "http://home.invalid/v1", contextWindow: "131072", maxOutputTokens: "8192" }, monitoring: { prometheusUrl: "http://metrics.invalid" } });
  mode = "settings"; turn = 0;
  queueHomeMessage("Set global concurrency to 3 and Harness turns to 20 tool calls.");
  await waitFor(() => !runtime.homeAssistant);
  assert.equal((getSettings().runtime as { concurrency: string }).concurrency, "3");
  assert.equal((getSettings().harness as { maxToolCalls: string }).maxToolCalls, "20");
  assert.equal((getSettings().llm as { apiKey: string }).apiKey, "PRIVATE_HOME_SETTINGS_KEY");
  assert.equal(homeSnapshot().messages.at(-1)?.metadata.error, undefined);
  assert.deepEqual(homeSnapshot().messages.at(-1)?.metadata.toolResults.map((tool: { name: string; status: string }) => [tool.name, tool.status]), [["get_global_settings", "succeeded"], ["update_global_settings", "succeeded"]]);
  console.log("Home passed: live statuses, diagnostics, history filters, bounded logs, scoped Pi tools, isolated persistent context, queue/Stop, restart queue, thinking, validation, and model failure.");
} finally {
  DELETE(); await waitFor(() => !runtime.homeAssistant);
  globalThis.fetch = originalFetch; saveSettings(originalSettings); runtime.orchestrator.stopping = wasStopping;
  sqlite.exec("DELETE FROM home_messages; UPDATE settings SET value = json_object('entries', json('[]'), 'thinkingLevel', 'medium') WHERE key = 'home-state'");
}
