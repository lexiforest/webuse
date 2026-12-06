import { sample } from "./sample-fixture";
import { getSettings, saveSettings } from "../src/lib/server/global-config";
import { encodedResponseChunks } from "./responses-fixture";
import assert from "node:assert/strict";
import { sqlite } from "../src/lib/server/db";
import { store } from "../src/lib/server/store";
import { runtime } from "../src/lib/server/runtime";
import { createStatusTools } from "../src/lib/server/home-status";
import { investigateMonitor, parseMonitorReport } from "../src/lib/server/monitor-agent";
import { monitorTick, stopMonitor } from "../src/lib/server/monitor";
import { cancelMonitorFollowUp, claimMonitorCheck, failMonitorCheck, finishMonitorCheck, monitorConfig, monitorDefaults, monitorEvidence, monitorRow, observeMonitorProject, queueMonitorEvent, recoverMonitor, requestMonitorCheck, saveMonitorConfig, scheduleMonitorFollowUp, type MonitorReport } from "../src/lib/server/monitor-store";
import { POST } from "../src/routes/api/monitor";
import type { APIEvent } from "@solidjs/start/server";

const originalSettings = getSettings(), originalFetch = globalThis.fetch, originalConfig = monitorConfig();
const projects: number[] = [];
const project = () => { const p = store.createProject({ name: `Monitor fixture ${projects.length}`, files: [] }); projects.push(p.id); return p.id; };
const now = Date.now();
const notifications = () => Number((sqlite.prepare("SELECT COUNT(*) n FROM home_messages WHERE json_extract(metadata, '$.monitor') = 1").get() as { n: number }).n);
const report = (message = "Execution failed; inspect its error log.", severity = 2, resolved = false): MonitorReport => ({ findings: [{ key: "execution_failure", message, severity, resolved }], notes: "Track this failure." });
const silent: MonitorReport = { findings: [], notes: "No actionable change." };
const finish = (id: number, value: MonitorReport, at = now + 30_000) => { requestMonitorCheck(id, at); const check = claimMonitorCheck(at)!; assert.equal(check.row.project_id, id); finishMonitorCheck(check, value, at); return check; };
const waitFor = async (condition: () => boolean) => { const deadline = Date.now() + 5000; while (!condition()) { assert.ok(Date.now() < deadline, "Monitor did not settle"); await new Promise(resolve => setTimeout(resolve, 10)); } };

try {
  runtime.orchestrator.stopping = false; runtime.monitor.stopping = false;
  runtime.monitor.sweepAt = Infinity;
  sqlite.exec("DELETE FROM project_monitoring");
  saveMonitorConfig(monitorDefaults);
  assert.throws(() => saveMonitorConfig({ maxTokens: 0 }));
  assert.throws(() => saveMonitorConfig({ enabled: "true" }));
  assert.throws(() => scheduleMonitorFollowUp(9999999, 1, false, "missing"));

  const id = project();
  const healthy = store.createJob(id)!; sample(healthy.id, { name: "one" }); store.finishJob(healthy.id, "succeeded");
  observeMonitorProject(id, now);
  assert.equal(monitorRow(id)!.due_at, null, "A healthy workspace never queues an LLM check");
  runtime.monitor.notify = projectId => queueMonitorEvent(projectId, now);
  const failed = store.createJob(id)!; store.finishJob(failed.id, "failed");
  assert.equal(monitorRow(id)!.due_at, now + 20_000, "Execution completion persists a trigger immediately");
  runtime.monitor.notify = undefined;
  observeMonitorProject(id, now);
  assert.equal(monitorRow(id)!.due_at, now + 20_000);
  observeMonitorProject(id, now + 10_000);
  assert.equal(monitorRow(id)!.due_at, now + 20_000, "Repeated events do not postpone the batch indefinitely");
  assert.equal(claimMonitorCheck(now + 19_999), undefined);
  const first = claimMonitorCheck(now + 20_000)!;
  const before = notifications();
  finishMonitorCheck(first, report(), now + 20_000);
  assert.equal(notifications(), before + 1);
  observeMonitorProject(id, now + 60_000);
  assert.equal(claimMonitorCheck(now + 60_000), undefined, "Unchanged sweep does not invoke the model");
  finish(id, report("Same problem, different wording."));
  assert.equal(notifications(), before + 1, "Wording changes are silent");
  finish(id, report("Failure has become urgent.", 3));
  assert.equal(notifications(), before + 2);
  finish(id, report("Recovery was verified.", 1, true));
  assert.equal(notifications(), before + 3);
  finish(id, report("Recovered again.", 1, true));
  assert.equal(notifications(), before + 3, "Recovery is delivered once");
  finish(id, report());
  assert.equal(notifications(), before + 4, "A genuinely reopened issue is new");

  requestMonitorCheck(id, now);
  const stale = claimMonitorCheck(now)!;
  const newer = store.createJob(id)!; store.finishJob(newer.id, "failed"); observeMonitorProject(id, now + 1);
  finishMonitorCheck(stale, report("Stale advice.", 3), now + 2);
  assert.equal(notifications(), before + 4, "An obsolete snapshot cannot publish advice");
  assert.ok(monitorRow(id)!.due_at !== null, "Events arriving during an investigation survive completion");
  const refreshed = claimMonitorCheck(now + 1_000_000)!; finishMonitorCheck(refreshed, silent, now + 1_000_000);

  scheduleMonitorFollowUp(id, 60, true, "Check next run.", now);
  observeMonitorProject(id, now + 30_000);
  assert.equal(monitorRow(id)!.due_at, null, "Existing runs do not satisfy a new next-run follow-up");
  const next = store.createJob(id)!; store.finishJob(next.id, "succeeded");
  observeMonitorProject(id, now + 31_000);
  const follow = claimMonitorCheck(now + 31_000)!;
  assert.ok(JSON.parse(follow.row.reasons).includes("follow_up"));
  failMonitorCheck(follow, false, now + 31_000);
  assert.equal(monitorRow(id)!.retry_at, now + 91_000);
  observeMonitorProject(id, now + 32_000);
  assert.equal(claimMonitorCheck(now + 32_000), undefined, "A due follow-up cannot bypass failure backoff");
  const retry = claimMonitorCheck(now + 91_000)!; finishMonitorCheck(retry, silent, now + 91_000);
  assert.equal(monitorRow(id)!.follow_up_at, null, "Successful retry consumes its follow-up");

  scheduleMonitorFollowUp(id, 1, false, "Deadline.", now);
  observeMonitorProject(id, now + 60_000); const deadline = claimMonitorCheck(now + 60_000)!;
  scheduleMonitorFollowUp(id, 120, true, "A newer user instruction.", now);
  finishMonitorCheck(deadline, { ...silent, followUp: { minutes: 30, afterNextRun: false, reason: "Old model instruction." } }, now + 60_000);
  assert.equal(monitorRow(id)!.follow_up_note, "A newer user instruction.");
  cancelMonitorFollowUp(id);
  scheduleMonitorFollowUp(id, 1, false, "Cancel after it is queued.", now);
  observeMonitorProject(id, now + 60_000); cancelMonitorFollowUp(id);
  assert.equal(claimMonitorCheck(now + 60_000), undefined, "Cancellation removes an already queued follow-up");
  scheduleMonitorFollowUp(id, 1, false, "Replace after it is queued.", now);
  observeMonitorProject(id, now + 60_000); scheduleMonitorFollowUp(id, 120, false, "Later.", now);
  assert.equal(claimMonitorCheck(now + 60_000), undefined, "A replacement deadline does not run at the old deadline");
  cancelMonitorFollowUp(id);
  scheduleMonitorFollowUp(id, 1, false, "Survive a crash.", now);
  observeMonitorProject(id, now + 60_000); claimMonitorCheck(now + 60_000);
  recoverMonitor(); const restartedFollowUp = claimMonitorCheck(now + 60_000)!;
  assert.ok(JSON.parse(restartedFollowUp.row.reasons).includes("follow_up"));
  finishMonitorCheck(restartedFollowUp, silent, now + 60_000);
  assert.equal(monitorRow(id)!.follow_up_at, null);
  scheduleMonitorFollowUp(id, 1, false, "Cancel active check.", now);
  observeMonitorProject(id, now + 60_000); const cancelledCheck = claimMonitorCheck(now + 60_000)!;
  cancelMonitorFollowUp(id); failMonitorCheck(cancelledCheck, false, now + 60_000);
  assert.equal(claimMonitorCheck(now + 3_600_000), undefined, "A cancelled follow-up is not resurrected by a failed investigation");
  requestMonitorCheck(id, now); const crashed = claimMonitorCheck(now)!;
  recoverMonitor(); const recovered = claimMonitorCheck(now)!;
  assert.equal(recovered.row.project_id, crashed.row.project_id);
  finishMonitorCheck(recovered, silent, now);

  const stalledProject = project(); const stalled = store.createJob(stalledProject)!;
  sqlite.prepare("UPDATE executions SET status = 'running', started_at = ? WHERE id = ?").run(now - 31 * 60_000, stalled.id);
  assert.ok(monitorEvidence(stalledProject, now)!.issues.includes("possibly_stalled"));
  store.appendLog(stalled.id, "stdout", "Still working");
  assert.ok(!monitorEvidence(stalledProject, now)!.issues.includes("possibly_stalled"));
  store.updateProjectSettings(stalledProject, { cron: "* * * * *" });
  runtime.projectSchedules.set(stalledProject, { cron: "* * * * *", nextRunAt: now - 31 * 60_000 });
  assert.ok(monitorEvidence(stalledProject, now)!.issues.includes("schedule_overdue"));
  store.finishJob(stalled.id, "cancelled");
  const inspect = createStatusTools(id).find(tool => tool.name === "inspect_execution")!;
  await assert.rejects(() => inspect.execute("outside", { executionId: stalled.id }, undefined, undefined, {} as never), /outside/);
  assert.throws(() => parseMonitorReport(JSON.stringify({ ...report(), findings: [{ ...report().findings[0], executionId: stalled.id }] }), recovered), /outside/);
  assert.throws(() => parseMonitorReport(JSON.stringify({ ...silent, followUp: { minutes: 1, afterNextRun: true, reason: "too soon" } }), recovered), /follow-up/);

  // Exercise the real Pi loop with a fake streaming endpoint, including scope, tool and token limits.
  saveSettings({ llm: { model: "monitor", baseUrl: "http://monitor.invalid/v1", contextWindow: "131072", maxOutputTokens: "8192" } });
  let mode: "answer" | "tool" | "loop" | "hold" | "error" = "tool", calls = 0, toolUsed = false;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "http://monitor.invalid/v1/responses");
    calls++;
    const request = JSON.parse(String(init?.body));
    assert.deepEqual(request.tools.map((tool: any) => tool.name).sort(), ["inspect_execution", "list_executions", "project_status"]);
    assert.ok(request.max_output_tokens <= 2048);
    if (mode === "error") return new Response(JSON.stringify({ error: { message: "Model unavailable" } }), { status: 400 });
    const chunk = encodedResponseChunks();
    return new Response(new ReadableStream({ start(output) {
      if (mode === "hold") { init?.signal?.addEventListener("abort", () => output.error(new DOMException("Aborted", "AbortError")), { once: true }); return; }
      const useTool = mode === "loop" || mode === "tool" && !toolUsed;
      toolUsed = true;
      output.enqueue(chunk({ role: "assistant", ...(useTool ? { tool_calls: [{ index: 0, id: `inspect-${calls}`, type: "function", function: { name: "inspect_execution", arguments: JSON.stringify({ executionId: next.id }) } }] } : { content: JSON.stringify(silent) }) }));
      output.enqueue(chunk({}, useTool ? "tool_calls" : "stop")); output.close();
    } }), { headers: { "content-type": "text/event-stream" } });
  };
  requestMonitorCheck(id); const real = claimMonitorCheck()!;
  const interactiveState = (sqlite.prepare("SELECT json_extract(value, '$.entries') AS entries FROM settings WHERE key = 'home-state'").get() as { entries: string }).entries;
  assert.deepEqual(await investigateMonitor(real, monitorConfig(), new AbortController().signal), silent);
  assert.equal(calls, 2); finishMonitorCheck(real, silent);
  assert.equal((sqlite.prepare("SELECT json_extract(value, '$.entries') AS entries FROM settings WHERE key = 'home-state'").get() as { entries: string }).entries, interactiveState);
  mode = "loop"; calls = 0;
  await assert.rejects(() => investigateMonitor(real, { ...monitorConfig(), maxToolCalls: 1 }, new AbortController().signal));
  assert.ok(calls <= 2, "A tool loop is bounded");
  calls = 0;
  await assert.rejects(() => investigateMonitor(real, { ...monitorConfig(), maxTokens: 4096 }, new AbortController().signal));
  assert.ok(calls <= 2, "Missing usage accounting cannot create an unbounded model loop");
  mode = "error"; calls = 0;
  requestMonitorCheck(id); await monitorTick();
  assert.equal(calls, 1); assert.ok(monitorRow(id)!.retry_at > Date.now());
  await monitorTick(); assert.equal(calls, 1);

  mode = "hold"; calls = 0; requestMonitorCheck(id);
  const working = monitorTick(); await waitFor(() => calls === 1);
  await monitorTick(); assert.equal(calls, 1, "Only one background investigation may run");
  await stopMonitor(); await working;
  assert.equal(runtime.monitor.task, undefined); assert.equal(monitorRow(id)!.running, 0);
  assert.ok(monitorRow(id)!.due_at !== null, "Shutdown retains interrupted work");
  runtime.monitor.stopping = false; mode = "answer";
  const priorCalls = calls;
  saveMonitorConfig({ enabled: false }); await monitorTick(); assert.equal(calls, priorCalls);
  assert.throws(() => requestMonitorCheck(id), /Enable/);

  const event = (body: unknown) => ({ request: new Request("http://localhost/api/monitor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }) as APIEvent;
  assert.equal((await POST(event({ action: "now", projectId: "1" }))).status, 400);
  assert.equal((await POST(event({ action: "follow_up", projectId: id, minutes: -1, afterNextRun: true, reason: "bad" }))).status, 400);
  assert.equal((await POST(event({ action: "now", projectId: id }))).status, 400);
  console.log("Monitor passed: event batching, unchanged suppression, findings/recovery dedupe, stale evidence, follow-ups, restart recovery, backoff, scoped Pi tools, budgets, shutdown, pause, and API validation.");
} finally {
  await stopMonitor(); globalThis.fetch = originalFetch; saveSettings(originalSettings); saveMonitorConfig(originalConfig);
  runtime.monitor.stopping = false; runtime.monitor.sweepAt = Infinity;
  sqlite.exec("DELETE FROM project_monitoring; DELETE FROM home_messages WHERE json_extract(metadata, '$.monitor') = 1");
  for (const id of projects) { sqlite.prepare("UPDATE executions SET status = 'cancelled' WHERE project_id = ? AND status = 'running'").run(id); store.deleteProject(id); }
}
