import { spawn } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { cancelExecution, pauseExecution, resumeExecution, crawlEnvironment, ensureOrchestrator, pythonCommand, terminateProcess } from "./orchestrator";
import { store } from "./store";
import { workspaceRoot } from "./workspace";
import { harnessLimits } from "./settings";
import { runtime } from "./runtime";
import { parseDiagnostics } from "./diagnostics";
import { modelSearch } from "./model-search";
import skill from "../../../skills/webuse-crawlers/SKILL.md?raw";
import migrationSkill from "../../../skills/webuse-scrapy-migration/SKILL.md?raw";

const MAX_OUTPUT = 24_000;
export const skillPath = join(dirname(store.databasePath), "skills", "webuse-crawlers", "SKILL.md");
export const migrationSkillPath = join(dirname(store.databasePath), "skills", "webuse-scrapy-migration", "SKILL.md");
export function installSkill() {
  mkdirSync(dirname(migrationSkillPath), { recursive: true });
  writeFileSync(migrationSkillPath, migrationSkill);
  mkdirSync(dirname(skillPath), { recursive: true });
  writeFileSync(skillPath, skill);
  const legacyDirectory = join(workspaceRoot, "skills", "webuse-crawlers");
  const legacyPath = join(legacyDirectory, "SKILL.md");
  if (legacyPath === skillPath) return;
  try {
    // Only remove our exact generated copy, never edited files or symlink targets.
    if ([workspaceRoot, dirname(legacyDirectory), legacyDirectory, legacyPath].some(path => lstatSync(path).isSymbolicLink())) return;
    if (!lstatSync(legacyPath).isFile() || readFileSync(legacyPath, "utf8") !== skill) return;
    unlinkSync(legacyPath);
    for (const directory of [legacyDirectory, dirname(legacyDirectory)]) {
      try { rmdirSync(directory); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY" && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Could not remove the old bundled skill copy:", error);
  }
}
const textResult = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }], details: {} });

async function runPython(directory: string, code: string, signal?: AbortSignal, timeoutSeconds = 30) {
  signal?.throwIfAborted();
  return await new Promise<{ output: string; exitCode: number | null; stopped: boolean }>((resolve, reject) => {
    const child = spawn(pythonCommand(), ["-u", "-c", code], { cwd: directory, env: crawlEnvironment(), detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let stopped = false;
    let termination: Promise<void> | undefined;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      termination = terminateProcess(child);
      const release = () => {
        cleanup();
        // A denied signal must fail this call, not crash Node or retain pipes
        // indefinitely. Detaching is not evidence that the process stopped.
        child.stdout.destroy(); child.stderr.destroy(); child.unref();
      };
      void termination.then(() => {
        release();
        resolve({ output, exitCode: child.exitCode, stopped });
      }, error => { release(); reject(error); });
    };
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT) { output = output.slice(0, MAX_OUTPUT); stop(); }
    };
    child.stdout.on("data", append); child.stderr.on("data", append);
    const timeout = setTimeout(stop, timeoutSeconds * 1000);
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    const cleanup = () => { clearTimeout(timeout); signal?.removeEventListener("abort", stop); };
    child.once("error", error => { cleanup(); reject(error); });
    child.once("close", exitCode => {
      cleanup();
      // Wait for descendant escalation even if the Python leader exits first.
      void (termination ?? Promise.resolve()).then(() => resolve({ output, exitCode, stopped }), reject);
    });
  });
}

export function createWebuseTools(projectId: number, directory: string, limits = harnessLimits(), model = "", baseUrl = "") {
  let samples = 0;
  let framework: unknown;
  const projectSettings = (project: { name: string; target: string; cron: string; crawlCommand: string; nextExecutionAt: string }) => ({
    name: project.name, target: project.target, cron: project.cron, timezone: "UTC", crawlCommand: project.crawlCommand, nextExecutionAt: project.nextExecutionAt,
  });
  function inspectExecution(id: number) {
    const job = store.getJob(id);
    if (!job || job.projectId !== projectId) throw new Error("Execution not found in this project.");
    const offset = Math.max(0, store.countLogs(id) - 30);
    const result = { id, status: job.status, workspacePath: job.metadata.workspacePath, items: job.items, diagnostics: parseDiagnostics(job.metadata.diagnostics), truncated: false, logs: store.listLogs(id, 30, offset).map(log => ({ stream: log.stream, message: String(log.message).slice(0, 1000) })), records: store.listDataItems(id, 5).map(row => row.item) };
    // Preserve valid JSON and diagnostic evidence when logs or records are large.
    while (JSON.stringify(result).length > MAX_OUTPUT) {
      result.truncated = true;
      if (result.records.length) result.records.pop();
      else if (result.logs.length) result.logs.shift();
      else if (result.diagnostics?.samples.length) { result.diagnostics.samples.pop(); result.diagnostics.omittedSamples++; }
      else break;
    }
    return result;
  }
  return [
    defineTool({ name: "workspace_info", label: "Workspace", description: "Discover workspace files, Python runtime, Webuse version, local documentation index and source paths, capabilities, and limits. Read the relevant docs before inspecting framework source.", parameters: Type.Object({}), async execute(_id, _args, signal) {
      const project = store.getProject(projectId)!;
      if (!framework) {
        try {
          const result = await runPython(directory, "import json\nfrom webuse.resources import framework_info\nprint(json.dumps(framework_info()))", signal);
          if (result.stopped || result.exitCode !== 0) throw new Error(result.output || "Python discovery failed.");
          framework = JSON.parse(result.output);
        } catch (error) {
          signal?.throwIfAborted();
          framework = { error: `Could not discover the configured Webuse installation: ${error instanceof Error ? error.message : String(error)}` };
        }
      }
      const execution = { command: project.crawlCommand || "Default Webuse crawl", output: "Write JSONL to WEBUSE_OUTPUT_PATH", sampleLimit: "Custom commands must honor WEBUSE_MAX_REQUESTS; only the 60-second timeout is enforced externally." };
      return textResult({ projectId, directory, settings: projectSettings(project), crawl: execution, files: project.files.map(file => file.path), omittedFromEditor: project.omitted, skill: skillPath, skills: { crawlers: skillPath, scrapyMigration: migrationSkillPath }, python: pythonCommand(), framework, execution: "Trusted local filesystem and subprocess access, not a sandbox", limits: { toolCallsPerTurn: limits.maxToolCalls || null, turnSeconds: limits.turnTimeoutSeconds || null, unlimited: "null means no turn limit; configured limits stop after the current tool finishes", pythonSeconds: 30, browserSeconds: 60, sampleSeconds: 60, sampleRequests: 10, samplesPerTurn: 3 }, capabilities: [...(modelSearch(model, baseUrl) ? [`Provider-side web search (${modelSearch(model, baseUrl)})`] : []), "Scrapy code conversion with the bundled migration skill", "native filesystem tools", "shell execution", "HTTP inspection via curl_cffi", "browser_fetch via brimp/WebKit (installation: framework.browser)", "persistent Python execution", "Webuse sample crawls", "project settings: target, cron, crawlCommand", "start, stop, pause and resume full executions", "execution logs and records"], unavailable: ["project rename during an assistant turn (use Project Settings)", ...(!modelSearch(model, baseUrl) ? ["web search"] : []), "cloud deployment", "managed proxies", "hosted browsers", "CAPTCHA solving", "hosted extraction API"] });
    } }),
    defineTool({ name: "update_project_settings", label: "Update project settings", description: "Update this project's target, UTC five-field cron schedule, or crawl command. Omitted fields stay unchanged. Empty cron disables future scheduled runs; empty crawlCommand restores the default Webuse command. Does not stop existing executions or edit files. Rename the project in Project Settings after the turn, since renaming moves the workspace.", parameters: Type.Object({
      target: Type.Optional(Type.String()), cron: Type.Optional(Type.String()), crawlCommand: Type.Optional(Type.String({ maxLength: 16_000 })),
    }, { additionalProperties: false }), async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (!Object.keys(args).length) throw new Error("Provide target, cron, or crawlCommand to update.");
      const project = store.updateProjectSettings(projectId, args);
      if (!project) throw new Error("Project not found.");
      return textResult({ projectId, settings: projectSettings(project) });
    } }),
    defineTool({ name: "control_execution", label: "Control execution", description: "Start, stop, pause, or resume a full execution for this project. Start queues the current project files and returns immediately; the execution continues after this chat turn ends. Stop requires executionId and cancels a queued job or requests termination of a running job. Use list_executions to find IDs and inspect_execution to confirm the final status. Pause stops a default Webuse execution and retains its SQLite request checkpoint; resume restarts unfinished requests in the same execution. Interrupted requests may emit records again. Custom commands and sample runs cannot pause. Use run_crawl for bounded sample tests.", parameters: Type.Object({
      action: Type.Union([Type.Literal("start"), Type.Literal("stop"), Type.Literal("pause"), Type.Literal("resume")]), executionId: Type.Optional(Type.Integer({ minimum: 1 })),
    }, { additionalProperties: false }), async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (args.action === "start") {
        if (args.executionId !== undefined) throw new Error("Start does not accept an executionId.");
        if (runtime.orchestrator.stopping) throw new Error("The server is shutting down; cannot start an execution.");
        const job = store.createJob(projectId);
        if (!job) throw new Error("Project not found.");
        ensureOrchestrator();
        return textResult({ action: "start", execution: { id: job.id, status: store.getJob(job.id)!.status }, message: "Execution queued. Inspect its status to confirm the outcome." });
      }
      if (!["stop", "pause", "resume"].includes(args.action)) throw new Error("Supported execution actions are start, stop, pause, and resume.");
      if (!Number.isSafeInteger(args.executionId) || args.executionId! < 1) throw new Error(`${args.action} requires an executionId.`);
      const job = store.getJob(args.executionId!);
      if (!job || job.projectId !== projectId) throw new Error("Execution not found in this project.");
      if (args.action === "pause" || args.action === "resume") {
        const changed = args.action === "pause" ? await pauseExecution(job.id) : await resumeExecution(job.id);
        if (!changed) throw new Error(`Execution cannot ${args.action} from its current status. Inspect it again.`);
        return textResult({ action: args.action, execution: { id: job.id, status: store.getJob(job.id)!.status }, message: args.action === "pause" ? "Execution paused. Unfinished requests will be replayed on resume." : "Execution queued to resume. Inspect its status to confirm the outcome." });
      }
      if (!["queued", "running", "pausing", "paused"].includes(job.status)) return textResult({ action: "stop", execution: { id: job.id, status: job.status }, stopRequested: false, message: "Execution has already finished." });
      if (!cancelExecution(job.id)) throw new Error("Execution could not be stopped. Inspect its current status.");
      return textResult({ action: "stop", execution: { id: job.id, status: store.getJob(job.id)!.status }, stopRequested: true, message: "Stop requested. Inspect its status to confirm termination." });
    } }),
    defineTool({ name: "list_executions", label: "List executions", description: "List the latest executions for this project, including IDs needed to stop, pause, resume, or inspect a crawl.", parameters: Type.Object({ limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })) }), async execute(_id, args) {
      const limit = args.limit ?? 10;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("Limit must be between 1 and 50.");
      return textResult({ executions: store.listJobs(projectId, limit).map(job => ({ id: job.id, status: job.status, items: job.items, startedAt: job.startedAt, finishedAt: job.finishedAt, sample: !!job.metadata.assistantSample })) });
    } }),
    defineTool({ name: "fetch_page", label: "Inspect page", description: "Fetch an HTTP(S) page with curl_cffi and return status, final URL, and bounded HTML. No JavaScript rendering.", parameters: Type.Object({ url: Type.String() }), async execute(_id, args, signal) {
      const url = new URL(args.url);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error("Only HTTP(S) URLs are supported.");
      // Bound serialized output as well as raw HTML so escaping cannot cut JSON in half.
      const result = await runPython(directory, `import json\nfrom curl_cffi import requests\nresponse = requests.get(${JSON.stringify(url.href)}, timeout=20, stream=True)\ntry:\n    data = bytearray()\n    for chunk in response.iter_content():\n        data.extend(chunk)\n        if len(data) >= 20000: break\n    html = bytes(data[:20000]).decode("utf-8", "replace")\n    truncated = len(data) >= 20000\n    while True:\n        output = json.dumps({"status": response.status_code, "url": response.url, "html": html, "truncated": truncated})\n        if len(output) <= 22000: break\n        html = html[:len(html)//2]\n        truncated = True\n        if not html: raise ValueError("Response metadata exceeds output limit")\n    print(output)\nfinally:\n    response.close()`, signal);
      if (result.stopped || result.exitCode !== 0) throw new Error(result.output || "Page fetch stopped or failed.");
      return textResult(JSON.parse(result.output));
    } }),
    defineTool({ name: "browser_fetch", label: "Render page", description: "Fetch an HTTP(S) page with brimp's WebKit engine and return status, current URL, title, and bounded rendered HTML. Use for JavaScript-rendered content after fetch_page. Optionally wait up to 5 seconds for a CSS selector to appear; otherwise wait briefly for network idle. Readiness timeouts return the current DOM with a warning. Fresh session per call; cookies are not persisted. 60-second overall limit. Check framework.browser in workspace_info for installed packages; this does not guarantee access to a site.", parameters: Type.Object({ url: Type.String(), waitForSelector: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })) }), async execute(_id, args, signal) {
      const url = new URL(args.url);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error("Only HTTP(S) URLs are supported.");
      const argumentsJson = JSON.stringify({ url: url.href, wait_for_selector: args.waitForSelector ?? null });
      const result = await runPython(directory, `import json\nfrom webuse._browser import browser_fetch\nprint(json.dumps(browser_fetch(**json.loads(${JSON.stringify(argumentsJson)}))))`, signal, 60);
      if (result.stopped || result.exitCode !== 0) throw new Error(result.output || "Browser fetch stopped or failed (60-second overall limit).");
      return textResult(JSON.parse(result.output));
    } }),
    defineTool({ name: "run_python", label: "Run Python", description: "Run Python in the persistent project workspace for selector checks, validation, and debugging. Use workspace_info and read the relevant local docs before API source inspection. File changes persist. Trusted local execution, 30 seconds, bounded output.", parameters: Type.Object({ code: Type.String({ maxLength: 256_000 }) }), async execute(_id, args, signal) {
      const result = await runPython(directory, args.code, signal);
      if (result.stopped || result.exitCode !== 0) throw new Error(result.output || "Python stopped or failed.");
      return textResult(result);
    } }),
    defineTool({ name: "run_crawl", label: "Sample crawl", description: "Run the project's configured command or default Webuse crawl and inspect status, response diagnostics, logs, and sample records. 60 seconds including queue time. Webuse enforces up to 10 requests; custom commands must honor WEBUSE_MAX_REQUESTS themselves and write JSONL to WEBUSE_OUTPUT_PATH.", parameters: Type.Object({ maxRequests: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })) }), async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (++samples > 3) throw new Error("Sample crawl limit reached for this turn.");
      const job = store.createJob(projectId, { assistantSample: { maxRequests: args.maxRequests ?? 3, deadline: Date.now() + 60_000 } });
      if (!job) throw new Error("Project not found.");
      const stop = () => cancelExecution(job.id);
      const timeout = setTimeout(stop, 60_000);
      signal?.addEventListener("abort", stop, { once: true });
      if (signal?.aborted) stop();
      ensureOrchestrator();
      try {
        while (["queued", "running"].includes(store.getJob(job.id)?.status ?? "")) await delay(100);
        return textResult(inspectExecution(job.id));
      } finally { clearTimeout(timeout); signal?.removeEventListener("abort", stop); }
    } }),
    defineTool({ name: "inspect_execution", label: "Inspect execution", description: "Read execution status, response diagnoses with evidence and suggested next steps, recent logs, and sample output records. Null diagnostics means unavailable, not unblocked; findings are advisory.", parameters: Type.Object({ executionId: Type.Integer({ minimum: 1 }) }), async execute(_id, args) {
      return textResult(inspectExecution(args.executionId));
    } }),
  ];
}
