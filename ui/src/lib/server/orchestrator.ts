import { getSettings } from "./global-config";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, delimiter, isAbsolute, join, resolve } from "node:path";
import { LogLines } from "./execution-logs";
import { setTimeout as delay } from "node:timers/promises";

import { store } from "./store";
import { runtime } from "./runtime";
import { pythonCommand } from "./python";
import { recordCollector } from "./records";
import { effectiveSettings } from "./settings";
import { readDiagnostics } from "./diagnostics";
import { recordTelemetry, durationBucket } from "./telemetry";
export { pythonCommand } from "./python";

type Settings = {
  runtime?: { workDirectory?: string; concurrency?: string };
  llm?: { apiKey?: string; baseUrl?: string; model?: string };
};

const state = runtime.orchestrator;
const { active, running, cancelling, pausing } = state;

function settings() { return getSettings() as Settings; }
function workDirectory() { return resolve(settings().runtime?.workDirectory || process.env.WEBUSE_WORK_DIR || "./executions"); }
function concurrency() { return Math.max(1, Number(settings().runtime?.concurrency || process.env.WEBUSE_CONCURRENCY || 1) || 1); }

export function crawlEnvironment() {
  const value = effectiveSettings();
  return {
    ...process.env,
    WEBUSE_TELEMETRY_OWNER: "node",
    ...(value.llm.baseUrl ? { WEBUSE_LLM_API_KEY: value.llm.apiKey || "webuse-local" } : {}),
    ...(value.llm?.baseUrl ? { WEBUSE_LLM_BASE_URL: value.llm.baseUrl } : {}),
    ...(value.llm?.model ? { WEBUSE_LLM_MODEL: value.llm.model } : {}),
  };
}

async function runJob(job: NonNullable<ReturnType<typeof store.getJob>>) {
  const telemetryStarted = Date.now();
  const telemetryWorkflow = store.getProject(job.projectId)?.crawlCommand ? "custom_command" : "ui";
  const telemetryKind = job.metadata.assistantSample ? "sample" : job.metadata.scheduled ? "scheduled" : "manual";
  recordTelemetry("crawl_started", { workflow: telemetryWorkflow, kind: telemetryKind });
  const root = workDirectory();
  const jobDirectory = join(root, String(job.id));
  const projectDirectory = job.metadata.workspacePath as string;
  let child: ReturnType<typeof spawn> | undefined;
  let closed: Promise<void> | undefined;
  let sampleTimeout: ReturnType<typeof setTimeout> | undefined;
  let records: ReturnType<typeof recordCollector> | undefined;
  let diagnosticsTimer: ReturnType<typeof setInterval> | undefined;
  let lastDiagnostics = "";
  let logError: unknown;
  const appendLog = (stream: "stdout" | "stderr", message: string) => {
    if (logError) return;
    try { store.appendLog(job.id, stream, message); }
    catch (error) {
      logError = error;
      console.error(`Execution ${job.id} log write failed`, error);
      store.updateJobMetadata(job.id, { logError: String(error) });
      if (child) void terminateProcess(child).catch(error => console.error("Log failure cleanup failed", error));
    }
  };
  const collectDiagnostics = () => {
    const diagnostics = readDiagnostics(join(jobDirectory, "diagnostics.json"));
    const serialized = JSON.stringify(diagnostics);
    if (diagnostics && serialized !== lastDiagnostics) {
      store.updateJobMetadata(job.id, { diagnostics });
      lastDiagnostics = serialized;
    }
  };
  mkdirSync(jobDirectory, { recursive: true });
  try {
    const sample = job.metadata as { assistantSample?: { maxRequests: number; deadline: number } };
    if (sample.assistantSample) {
      if (sample.assistantSample.deadline <= Date.now()) {
        store.finishJob(job.id, "cancelled", { reason: "sample_timeout" }); return;
      }
    }
    const output = join(jobDirectory, "items.jsonl");
    const project = store.getProject(job.projectId);
    if (project?.configError) throw new Error(project.configError);
    const custom = project?.crawlCommand;
    const python = pythonCommand();
    const command = custom ? (process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "/bin/sh") : python;
    const args = custom ? (process.platform === "win32" ? ["/d", "/s", "/c", custom] : ["-c", custom])
      : ["-m", "webuse.cli", "crawl", projectDirectory, "-o", output];
    if (job.metadata.resume && custom) throw new Error("Cannot resume with a custom crawl command.");
    if (job.metadata.resume) args.push("--resume");
    store.updateJobMetadata(job.id, { checkpointCapable: !custom && !sample.assistantSample });
    if (!custom && sample.assistantSample) args.push("--max-requests", String(sample.assistantSample.maxRequests));
    const commandText = custom || [command, ...args].join(" ");
    store.updateJobCommand(job.id, commandText);
    appendLog("stdout", commandText);
    if (logError) throw logError;
    const env = {
      ...crawlEnvironment(),
      PATH: [isAbsolute(python) ? dirname(python) : "", process.env.PATH].filter(Boolean).join(delimiter),
      WEBUSE_PYTHON_COMMAND: python,
      WEBUSE_OUTPUT_PATH: output,
      WEBUSE_PROJECT_ID: String(job.projectId),
      WEBUSE_EXECUTION_ID: String(job.id),
      WEBUSE_METRICS_ENABLED: process.env.WEBUSE_METRICS_ENABLED || "1",
      WEBUSE_METRICS_INSTANCE: store.monitoringInstance(),
      WEBUSE_METRICS_SUMMARY_PATH: join(jobDirectory, "metrics.json"),
      WEBUSE_DIAGNOSTICS_PATH: join(jobDirectory, "diagnostics.json"),
      WEBUSE_CHECKPOINT_PATH: join(jobDirectory, "checkpoint.json"),
      WEBUSE_MAX_REQUESTS: sample.assistantSample ? String(sample.assistantSample.maxRequests) : "",
    };
    let outputOffset = 0;
    if (job.metadata.resume) {
      try { outputOffset = statSync(output).size; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    records = recordCollector(job.id, output, outputOffset);
    child = spawn(command, args, { cwd: projectDirectory, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    diagnosticsTimer = setInterval(collectDiagnostics, 1000);
    const worker = child;
    closed = new Promise(resolve => worker.once("close", () => resolve()));
    active.set(job.id, child);
    if (sample.assistantSample) sampleTimeout = setTimeout(() => cancelExecution(job.id), Math.max(1, sample.assistantSample.deadline - Date.now()));
    const pipe = (stream: NodeJS.ReadableStream, name: "stdout" | "stderr") => {
      const lines = new LogLines(line => appendLog(name, line));
      stream.on("data", chunk => lines.write(chunk));
      stream.on("end", () => lines.end());
    };
    pipe(child.stdout!, "stdout"); pipe(child.stderr!, "stderr");
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolvePromise, reject) => {
      worker.once("error", reject);
      worker.once("exit", (code, signal) => resolvePromise({ code, signal }));
    });
    // A crawler may leave descendants or inherited log pipes behind on exit.
    await terminateProcess(child);
    await closed;
    await records.stop(); records = undefined;
    collectDiagnostics();
    if (logError) throw logError;
    const outputLogError = store.getJob(job.id)?.metadata.logError;
    if (outputLogError) throw new Error(String(outputLogError));
    try { store.updateJobMetadata(job.id, { monitoring: JSON.parse(readFileSync(join(jobDirectory, "metrics.json"), "utf8")) }); } catch { /* Custom commands may not emit telemetry. */ }
    const itemCount = store.getJob(job.id)!.items;
    active.delete(job.id);
    if (pausing.delete(job.id) && !cancelling.has(job.id)) {
      store.pauseJob(job.id, { resume: true, outputPath: output });
      return;
    }
    const wasCancelled = cancelling.delete(job.id);
    if (wasCancelled || result.signal) { store.finishJob(job.id, "cancelled", { reason: wasCancelled ? "cancelled" : "signal", signal: result.signal, outputPath: output }); return; }
    if (result.code !== 0) { store.finishJob(job.id, "failed", { reason: "exit_code", code: result.code, outputPath: output }); return; }
    appendLog("stdout", `imported ${itemCount} item${itemCount === 1 ? "" : "s"}`);
    if (logError) throw logError;
    store.finishJob(job.id, "succeeded", { outputPath: output, itemCount });
  } catch (error) {
    active.delete(job.id);
    const message = error instanceof Error ? error.message : String(error);
    appendLog("stderr", message);
    store.finishJob(job.id, cancelling.delete(job.id) ? "cancelled" : "failed", { reason: "orchestrator_error" });
  } finally {
    if (diagnosticsTimer) clearInterval(diagnosticsTimer);
    if (sampleTimeout) clearTimeout(sampleTimeout);
    try {
      if (child) await terminateProcess(child);
      await closed;
    } catch (error) {
      appendLog("stderr", `Subprocess cleanup failed: ${String(error)}`);
      child?.stdout?.destroy(); child?.stderr?.destroy(); child?.unref();
    }
    try { await records?.stop(); } finally { store.closeLog(job.id); }
    collectDiagnostics();
    active.delete(job.id);
    cancelling.delete(job.id);
    pausing.delete(job.id);
    const finished = store.getJob(job.id);
    if (telemetryKind === "sample" && finished?.status === "succeeded" && finished.items > 0) {
      const age = store.firstSampleRecordsAge(job.projectId, job.id);
      if (age !== undefined) recordTelemetry("first_sample_records", { duration: durationBucket(age) });
    }
    if (finished && finished.status !== "paused") recordTelemetry("crawl_completed", { workflow: telemetryWorkflow, kind: telemetryKind, outcome: finished.status === "succeeded" ? "succeeded" : finished.status === "cancelled" ? "cancelled" : "failed", duration: durationBucket(Date.now() - telemetryStarted), records: finished.items > 0 ? "some" : "none" });
  }
}

async function tick() {
  if (state.ticking || state.stopping) return;
  state.ticking = true;
  try {
    store.enqueueDueJobs();
    while (!state.stopping && running.size < concurrency()) {
      const job = store.claimJob();
      if (!job) break;
      const task = runJob(job).finally(() => { running.delete(job.id); void tick(); });
      running.set(job.id, task);
    }
  } finally { state.ticking = false; }
}

export function ensureOrchestrator() {
  if (state.stopping) return;
  if (!state.timer) {
    mkdirSync(workDirectory(), { recursive: true });
    store.reconcileRunningJobs();
    state.timer = setInterval(() => void tick(), Math.max(250, Number(process.env.WEBUSE_POLL_MS || 1000)));
    state.timer.unref();
  }
  void tick();
}

export function cancelExecution(id: number) {
  pausing.delete(id);
  const child = active.get(id);
  if (child) {
    cancelling.add(id);
    void terminateProcess(child).catch(error => store.appendLog(id, "stderr", `Subprocess cleanup failed: ${String(error)}`));
    return true;
  }
  return store.cancelQueuedJob(id);
}

export async function pauseExecution(id: number) {
  const job = store.getJob(id);
  if (!job || !["queued", "running"].includes(job.status)) return false;
  if (job.metadata.assistantSample || store.getProject(job.projectId)?.crawlCommand || job.metadata.checkpointCapable === false) {
    throw new Error("Pause/resume requires a full execution using the default Webuse command and SQLite request state.");
  }
  if (job.status === "queued") return store.pauseJob(id);
  const child = active.get(id);
  if (!child || cancelling.has(id)) return false;
  let checkpoint: { ready?: boolean };
  try { checkpoint = JSON.parse(readFileSync(join(workDirectory(), String(id), "checkpoint.json"), "utf8")); }
  catch { throw new Error("No resumable checkpoint is ready. Pause requires SQLite request state; retry after the crawler starts."); }
  if (!checkpoint.ready) throw new Error("The crawler is between spiders or has finished; inspect its status and retry if still running.");
  pausing.add(id);
  store.updateJobStatus(id, "running", "pausing");
  try {
    await terminateProcess(child);
    await running.get(id);
  } catch (error) {
    pausing.delete(id);
    throw error;
  }
  return store.getJob(id)?.status === "paused";
}

export async function resumeExecution(id: number) {
  if (state.stopping) throw new Error("The server is shutting down; cannot resume an execution.");
  const job = store.getJob(id);
  if (!job || job.status !== "paused") return false;
  if (store.getProject(job.projectId)?.crawlCommand) throw new Error("Restore the default Webuse command before resuming.");
  await running.get(id);
  if (!store.updateJobStatus(id, "paused", "queued")) return false;
  ensureOrchestrator();
  return true;
}

export function stopOrchestrator(signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
  if (state.shutdown) return state.shutdown;
  state.stopping = true;
  if (state.timer) clearInterval(state.timer);
  state.timer = undefined;
  const stops = [...active].map(([id, child]) => {
    cancelling.add(id);
    return terminateProcess(child, signal);
  });
  state.shutdown = Promise.all([...stops, ...running.values()]).then(() => {});
  return state.shutdown;
}

export function terminateProcess(child: ReturnType<typeof spawn>, signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
  const pending = state.terminations.get(child);
  if (pending) return pending;
  const task = (async () => {
    if (!child.pid) return;
    const exited = child.exitCode !== null || child.signalCode !== null;
    const closed = exited ? Promise.resolve() : new Promise<void>(resolve => child.once("close", () => resolve()));
    if (process.platform === "win32") {
      // Windows has no POSIX process-group signals. Terminate the whole tree.
      if (!exited) await new Promise<void>(resolve => {
        const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        killer.once("error", () => { child.kill(); resolve(); });
        killer.once("close", () => resolve());
      });
    } else {
      let warned = false;
      const send = (value: NodeJS.Signals | 0) => {
        try { process.kill(-child.pid!, value); return true; }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ESRCH") return false;
          if (code !== "EPERM") throw error;
          if (!warned) {
            warned = true;
            console.warn(`Permission denied signalling process group ${child.pid}; trying the direct child. Descendant cleanup cannot be guaranteed.`);
          }
          // Sandboxed browser descendants can prevent group signalling even
          // when the Python process we started is still under our control.
          if (child.exitCode !== null || child.signalCode !== null) return false;
          try { process.kill(child.pid!, value); return true; }
          catch (fallbackError) {
            if ((fallbackError as NodeJS.ErrnoException).code === "ESRCH") return false;
            throw new Error(`Could not stop subprocess ${child.pid}: process-group and direct signals failed (${(fallbackError as NodeJS.ErrnoException).code}). The subprocess may still be running.`, { cause: fallbackError });
          }
        }
      };
      if (send(signal)) {
        const deadline = Date.now() + 1500;
        while (send(0) && Date.now() < deadline) await delay(25);
        // Do not cancel escalation when only the group leader has exited.
        if (send(0)) send("SIGKILL");
      }
    }
    let closeTimeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([closed, new Promise<never>((_, reject) => {
        closeTimeout = setTimeout(() => reject(new Error(`Subprocess ${child.pid} did not close after termination; descendants may still be running.`)), 1500);
      })]);
    } finally { clearTimeout(closeTimeout); }
  })();
  state.terminations.set(child, task);
  return task;
}
