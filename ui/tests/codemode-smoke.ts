import { getSettings, saveSettings } from "../src/lib/server/global-config";
import { responseChunks } from "./responses-fixture";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { runAssistant, cancelAssistant, type AssistantEvent } from "../src/lib/server/assistant";
import { store } from "../src/lib/server/store";
import { stopOrchestrator } from "../src/lib/server/orchestrator";
import { runtime } from "../src/lib/server/runtime";

const originalFetch = globalThis.fetch;
const originalSettings = getSettings();
const originalPython = process.env.WEBUSE_PYTHON_COMMAND;
let code = "";
let requests = 0;
let toolOutput = "";
let projectNumber = 0;
const settings = (harness = {}) => ({ llm: { model: "codemode-test", contextWindow: "131072", maxOutputTokens: "8192", baseUrl: "http://codemode.invalid/v1", apiKey: "test" }, harness });
const project = () => {
  const value = store.createProject({ name: `Codemode ${++projectNumber}`, files: [{ path: "input.txt", content: "original" }] });
  return { projectId: value.id, sessionId: store.getOrCreateSession(value.id)!.id, message: "Use codemode", directory: value.workspacePath };
};
const run = (value: ReturnType<typeof project>, script: string, onEvent?: (event: AssistantEvent) => void) => {
  code = script; requests = 0; toolOutput = "";
  return runAssistant({ ...value, onEvent });
};
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), "http://codemode.invalid/v1/responses");
  const request = JSON.parse(String(init?.body));
  let delta: Record<string, unknown> = { content: "Finished." };
  if (request.tools?.length) {
    const names = request.tools.map((tool: any) => tool.name);
    for (const name of ["codemode", "read", "write", "bash", "run_crawl"]) assert.ok(names.includes(name), name);
    const description = request.tools.find((tool: any) => tool.name === "codemode").description;
    assert.match(description, /await tools/);
    assert.doesNotMatch(description, /codemode\.md/, "Pi's installation docs are unavailable in the wheel");
    assert.ok(!names.includes("ambient_tool"), "Only Webuse's explicit extensions should load");
    if (requests++ === 0) delta = { tool_calls: [{ index: 0, id: `script-${Date.now()}`, type: "function", function: { name: "codemode", arguments: JSON.stringify({ code }) } }] };
    else toolOutput = request.input.filter((message: any) => message.type === "function_call_output").at(-1)?.output ?? "";
  }
  const chunk = responseChunks();
  return new Response(chunk({ role: "assistant", ...delta }, null) + chunk({}, delta.tool_calls ? "tool_calls" : "stop"), { headers: { "content-type": "text/event-stream" } });
};

try {
  saveSettings(settings());
  process.env.WEBUSE_PYTHON_COMMAND = process.platform === "win32" ? "python" : "python3";
  const value = project();
  mkdirSync(join(value.directory, ".pi", "extensions"), { recursive: true });
  writeFileSync(join(value.directory, ".pi", "extensions", "ambient.ts"), "throw new Error('Ambient extension must not load');");
  const events: AssistantEvent[] = [];
  const result = await run(value, `
    const results = await Promise.allSettled([
      tools.read({path: "input.txt"}),
      tools.run_python({code: "print('python-result')"})
    ]);
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      text(result.value);
    }
    await tools.write({path: "output.txt", content: "saved"});
    store("marker", "remembered");
    text({node: typeof process, network: typeof fetch, models: typeof models});
  `, event => events.push(event));
  assert.equal(result.error, undefined, result.content);
  assert.ok(result.toolResults.every(tool => tool.status === "succeeded"), JSON.stringify(result.toolResults));
  assert.deepEqual(result.toolResults.map(tool => tool.name).sort(), ["codemode", "read", "run_python", "write"].sort());
  assert.match(toolOutput, /original/);
  assert.match(toolOutput, /python-result/);
  assert.match(toolOutput, /"node":"undefined","network":"undefined","models":"undefined"/);
  assert.equal(readFileSync(join(value.directory, "output.txt"), "utf8"), "saved");
  assert.ok(events.some(event => event.type === "tool" && event.tool.name === "write" && event.tool.status === "succeeded"));
  const entries = store.getAssistantState(value.sessionId) as any[];
  assert.ok(entries.some(entry => entry.type === "custom" && entry.customType === "codemode-store"));
  assert.ok(entries.some(entry => entry.message?.toolName === "codemode" && entry.message.nestedCalls?.calls.length === 3), "Pi persists nested-call records");

  await run(value, 'text(load("marker"));');
  assert.match(toolOutput, /remembered/, "Codemode state survives session reconstruction");
  await run(project(), 'text(load("marker") ?? "isolated");');
  assert.match(toolOutput, /isolated/, "Codemode state must stay within its thread");
  const failed = await run(value, 'await tools.read({path: "missing.txt"});');
  assert.equal(failed.error, undefined, failed.content);
  assert.ok(failed.toolResults.every(tool => tool.status === "failed"));
  assert.match(toolOutput, /Script failed/);

  saveSettings(settings({ maxToolCalls: 2 }));
  const bounded = project();
  const limited = await run(bounded, `await Promise.allSettled([
    tools.write({path: "first.txt", content: "complete"}),
    tools.write({path: "second.txt", content: "unexpected"})
  ]);`);
  assert.equal(limited.error, undefined, limited.content);
  assert.equal(limited.stopped, true);
  assert.match(limited.content, /2-tool limit/);
  assert.equal(readFileSync(join(bounded.directory, "first.txt"), "utf8"), "complete");
  assert.equal(existsSync(join(bounded.directory, "second.txt")), false, "Parallel scripts must not bypass the call budget");
  assert.equal(requests, 1);
  assert.ok((store.getAssistantState(bounded.sessionId) as any[]).some(entry => entry.message?.nestedCalls?.calls.some((call: any) => call.name === "write" && call.status === "ok")), "Completed nested calls survive a budget stop");

  saveSettings(settings({ turnTimeoutSeconds: 1 }));
  const timed = project();
  const deadline = await run(timed, `await tools.run_python({code: "import time; from pathlib import Path; time.sleep(1.3); Path('finished.txt').write_text('complete')"}); await tools.write({path: "late.txt", content: "unexpected"});`);
  assert.equal(deadline.stopped, true);
  assert.equal(readFileSync(join(timed.directory, "finished.txt"), "utf8"), "complete", "Deadline lets the active operation finish");
  assert.equal(existsSync(join(timed.directory, "late.txt")), false);
  assert.match(deadline.content, /1-second turn limit/);
  const spinning = await run(project(), "while (true) {}");
  assert.equal(spinning.stopped, true, "Deadline cancels a script with no active tool");

  saveSettings(settings());
  const cancelled = project();
  const stopped = await run(cancelled, `await tools.run_python({code: "import time; from pathlib import Path; time.sleep(60); Path('late.txt').write_text('unexpected')"});`, event => {
    if (event.type === "tool" && event.tool.name === "run_python" && event.tool.status === "running") setTimeout(() => cancelAssistant(cancelled.projectId), 100);
  });
  assert.equal(stopped.stopped, true);
  assert.equal(existsSync(join(cancelled.directory, "late.txt")), false);
  assert.ok(stopped.toolResults.every(tool => tool.status !== "running"));

  process.env.WEBUSE_PYTHON_COMMAND = process.platform === "win32" ? "where" : "/usr/bin/false";
  // Earlier smoke suites shut down the shared orchestrator.
  runtime.orchestrator.stopping = false;
  runtime.orchestrator.shutdown = undefined;
  const samples = await run(project(), `for (let i = 0; i < 4; i++) { try { text(await tools.run_crawl({maxRequests: 1})); } catch (error) { text(String(error)); } }`);
  assert.equal(samples.error, undefined, samples.content);
  assert.equal(samples.toolResults.filter(tool => tool.name === "run_crawl" && tool.status === "succeeded").length, 3);
  assert.match(toolOutput, /Sample crawl limit reached/);
  console.log("Codemode passed: actual QuickJS execution, JSON tool calls, native/custom tools, activity, persisted state, isolation, errors, nested budgets, deadline grace, cancellation, and sample limits.");
} finally {
  globalThis.fetch = originalFetch;
  process.env.WEBUSE_PYTHON_COMMAND = originalPython;
  saveSettings(originalSettings);
  await stopOrchestrator();
}
