import { sqlite } from "./db";
import { runtime } from "./runtime";
import { investigateMonitor } from "./monitor-agent";
import { claimMonitorCheck, failMonitorCheck, finishMonitorCheck, monitorConfig, observeMonitorProject, queueMonitorEvent, recoverMonitor } from "./monitor-store";

const state = runtime.monitor;

function sweep() {
  // Page the workspace and yield between pages so a large workspace does not monopolize the UI event loop.
  const projects = sqlite.prepare("SELECT id FROM projects WHERE id > ? ORDER BY id LIMIT 50").all(state.cursor) as { id: number }[];
  for (const project of projects) observeMonitorProject(project.id);
  state.cursor = projects.length === 50 ? projects.at(-1)!.id : 0;
  state.sweepAt = state.cursor ? 0 : Date.now() + monitorConfig().pollSeconds * 1000;
}

export async function monitorTick(investigate = investigateMonitor) {
  if (state.stopping || state.task || runtime.orchestrator.stopping) return;
  const config = monitorConfig(); if (!config.enabled) return;
  if (Date.now() >= state.sweepAt) sweep();
  // Interactive work takes priority; it never waits on monitoring's context or queue.
  if (runtime.homeAssistant || runtime.assistantTurns.size) return;
  const check = claimMonitorCheck(); if (!check) return;
  const controller = new AbortController(); state.controller = controller;
  const timer = setTimeout(() => controller.abort(new Error("Monitor time budget exhausted.")), config.timeoutSeconds * 1000);
  state.task = Promise.resolve().then(async () => {
    try {
      const report = await investigate(check, config, controller.signal);
      controller.signal.throwIfAborted();
      finishMonitorCheck(check, report);
    } catch {
      failMonitorCheck(check, state.stopping || !monitorConfig().enabled);
    } finally {
      clearTimeout(timer); state.controller = undefined; state.task = undefined;
    }
  });
  await state.task;
}

function kick() { void monitorTick().catch(() => { console.error("Monitoring check failed; retrying on the next tick."); }); }
export function ensureMonitor() {
  if (state.stopping || runtime.orchestrator.stopping) return;
  if (!state.timer) {
    recoverMonitor();
    state.sweepAt = 0; state.cursor = 0;
    state.notify = id => {
      try { queueMonitorEvent(id); } catch { console.error("The monitoring agent could not queue an execution check; the next sweep will retry."); }
    };
    state.timer = setInterval(kick, 1000); state.timer.unref();
  }
  kick();
}
export function refreshMonitor() {
  if (!monitorConfig().enabled) state.controller?.abort();
  state.sweepAt = 0;
  ensureMonitor();
}
export async function stopMonitor() {
  state.stopping = true;
  clearInterval(state.timer); state.timer = undefined; state.notify = undefined;
  state.controller?.abort();
  await state.task;
}
