import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { APIEvent } from "../src/lib/server/http";
import { responseChunks } from "./responses-fixture";
import { getSettings, saveSettings } from "../src/lib/server/global-config";
import { memorySnapshot, memoryPrompt, setMemoryEnabled } from "../src/lib/server/memory";
import { checkpointMemory, learnOnCompletion, updateMemory } from "../src/lib/server/memory-learning";
import { queueHomeMessage } from "../src/lib/server/home-assistant";
import { createHomeThread } from "../src/lib/server/home-threads";
import { runtime } from "../src/lib/server/runtime";
import { store } from "../src/lib/server/store";
import { PUT } from "../src/routes/api/memory";
import { POST } from "../src/routes/api/assistant-project";

const directory = process.env.WEBUSE_MEMORY_DIR!;
assert.equal(directory, join(process.env.WEBUSE_TEST_DIR!, "memory"));
const original = getSettings(), originalFetch = globalThis.fetch, stopping = runtime.orchestrator.stopping;
const project = store.createProject({ name: "Memory test", files: [] });
const session = store.createSession(project.id, "Crawler");
const thread = createHomeThread();
const put = (data: object) => PUT({ request: new Request("http://local/api/memory", {
  method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
}) } as APIEvent);
const wait = async (done: () => boolean) => {
  const deadline = Date.now() + 5000;
  while (!done()) { assert.ok(Date.now() < deadline, "Timed out waiting for memory"); await delay(10); }
};
async function home(message: string, threadId = thread.id) {
  queueHomeMessage(message, threadId);
  await wait(() => !runtime.homeAssistant);
}
async function harness(message: string, sessionId = session.id) {
  const response = await POST({ request: new Request("http://local/api/assistant-project", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectId: project.id, sessionId, message, queue: true }),
  }) } as APIEvent);
  assert.equal(response.status, 202);
  await wait(() => !runtime.assistantTurns.has(project.id));
}

const chats: string[] = [], summaries: string[] = [];
let summary = "## Preferences\n- [1, 3] Prefers JSONL.\n## Expertise\n- [2] Comfortable with CSS.\n## Techniques\n- [4,5] Check pagination against a small sample.";
let remember: { note: string; evidence: string; replaces?: string } | undefined;
let hold: (() => void) | undefined;
let pause = false;
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), "http://memory.invalid/v1/responses");
  const request = JSON.parse(String(init?.body));
  const chunk = responseChunks();
  const isSummary = !request.tools?.length;
  if (isSummary) {
    summaries.push(JSON.stringify(request.input));
    if (pause) await new Promise<void>(resolve => { hold = resolve; });
  } else {
    chats.push(JSON.stringify(request.input));
    if (remember) {
      assert.ok(request.tools.some((tool: { name: string }) => tool.name === "remember"));
      const args = { section: "preferences", ...remember };
      remember = undefined;
      return new Response(chunk({ tool_calls: [{ index: 0, id: "save-pref", type: "function", function: {
        name: "remember", arguments: JSON.stringify(args),
      } }] }, "tool_calls"), { headers: { "content-type": "text/event-stream" } });
    }
  }
  const content = isSummary ? summary : "Sample succeeded.";
  return new Response(chunk({ content, reasoning_content: "THINKING_EXCLUDED" }, "stop"), { headers: { "content-type": "text/event-stream" } });
};
try {
  runtime.orchestrator.stopping = false;
  saveSettings({ llm: { model: "memory", baseUrl: "http://memory.invalid/v1", contextWindow: "131072", maxOutputTokens: "8192" } });
  assert.equal(memorySnapshot().enabled, true);
  await home("I always prefer JSONL.\napi_key=DO_NOT_INCLUDE");
  await harness("I use CSS selectors daily.");
  await home("I want to reuse my output format.");
  await harness("Test pagination on a sample.");
  assert.equal(summaries.length, 0);
  assert.equal(memorySnapshot().pending, 4);
  await home("The sample worked.");
  assert.equal(memorySnapshot().pending, 5);
  await updateMemory("idle");
  assert.equal(summaries.length, 0, "A message count alone never triggers learning");
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(3, 5, 0, 0);
  await updateMemory("idle", tomorrow.getTime());
  assert.equal(summaries.length, 1);
  assert.match(summaries[0], /prefer JSONL/);
  assert.match(summaries[0], /CSS selectors/);
  assert.doesNotMatch(summaries[0], /DO_NOT_INCLUDE|THINKING_EXCLUDED/);
  const path = join(directory, "preferences.md");
  assert.ok(!existsSync(path), "Two choices in one thread do not establish a global preference");
  const daily = join(directory, "daily");
  const log = readdirSync(daily)[0];
  assert.match(log, /^\d{4}-\d\d-\d\d\.md$/);
  assert.match(readFileSync(join(daily, log), "utf8"), /Prefers JSONL/);
  assert.ok(!memoryPrompt().join("").includes("JSONL"), "Daily evidence is not recalled as durable knowledge");
  await updateMemory("idle", tomorrow.getTime());
  assert.equal(summaries.length, 1, "Idle checks do not resummarize consumed messages");
  await home("Unrelated home task");
  await harness("I prefer JSONL too.");
  checkpointMemory("project", session.id);
  summary = "## Preferences\n- [1] Prefers JSONL.";
  await updateMemory("idle");
  assert.equal(memorySnapshot().pending, 1);
  assert.doesNotMatch(summaries.at(-1)!, /Unrelated home task/);
  assert.deepEqual(readdirSync(directory).sort(), ["daily", "expertise.md", "preferences.md", "techniques.md"]);
  assert.equal(readFileSync(path, "utf8"), "- Prefers JSONL.\n");
  const before = memorySnapshot();
  await home("New chat", createHomeThread().id);
  await harness("Use CSV here.", store.createSession(project.id, "Other").id);
  for (const chat of chats.slice(-2)) {
    assert.match(chat, /Prefers JSONL/);
    assert.match(chat, /take precedence/);
    assert.doesNotMatch(chat, /I always prefer|THINKING_EXCLUDED|DO_NOT_INCLUDE/);
  }
  remember = { evidence: "Remember my default browser is Chrome", note: "Prefers Chrome." };
  await home(remember.evidence);
  assert.match(readFileSync(path, "utf8"), /Prefers Chrome/);
  remember = { evidence: "Actually remember Firefox instead", note: "Prefers Firefox.", replaces: "Prefers Chrome." };
  await harness(remember.evidence);
  assert.doesNotMatch(readFileSync(path, "utf8"), /Prefers Chrome/);
  assert.match(readFileSync(path, "utf8"), /Prefers Firefox/);
  assert.equal(summaries.length, 2, "Explicit memory tools do not need a summarization request");
  const long = "- OLDEST\n" + "- Many lines.\n".repeat(800) + "- MOST_RECENT\n";
  const state = memorySnapshot();
  assert.equal((await put({ revision: state.revision, notes: { ...state.notes, preferences: long } })).status, 200);
  assert.equal(memorySnapshot().notes.preferences, long);
  assert.doesNotMatch(memoryPrompt().join(""), /OLDEST/);
  assert.match(memoryPrompt().join(""), /MOST_RECENT/);
  writeFileSync(path, "- Manually edited\n");
  assert.equal((await put({ revision: before.revision, notes: before.notes })).status, 409);
  const edited = memorySnapshot();
  assert.equal((await put({ revision: edited.revision, notes: { ...edited.notes, expertise: "" } })).status, 200);
  assert.ok(!existsSync(join(directory, "expertise.md")));
  const request = store.appendMessage(session.id, "user", "GENERATED_HANDOFF", { origin: "home" });
  store.appendMessage(session.id, "assistant", "", { question: { question: "Usual browser?",
    options: [{ id: "local", label: "Local Chrome" }], answer: { status: "answered", option: "local" } } });
  const reply = store.appendMessage(session.id, "assistant", "Recorded.", { backgroundTurn: true });
  learnOnCompletion("project", request)?.(reply);
  await home("Test a manual summary.");
  summary = "## Preferences\n- [1] api_key=invalid";
  await put({ summarize: true });
  assert.match(summaries.at(-1)!, /Local Chrome/);
  assert.doesNotMatch(summaries.at(-1)!, /GENERATED_HANDOFF/);
  assert.equal(memorySnapshot().failed, true);
  assert.equal(readFileSync(path, "utf8"), "- Manually edited\n");
  pause = true;
  summary = "## Preferences\n- [1] Late update";
  const late = put({ summarize: true });
  await wait(() => !!hold);
  assert.equal((await put({ clear: true, revision: memorySnapshot().revision })).status, 200);
  hold!();
  await late;
  assert.deepEqual(readdirSync(directory), ["daily"]);
  assert.deepEqual(readdirSync(daily), []);
  assert.equal(memorySnapshot().pending, 0);
  await put({ revision: memorySnapshot().revision, notes: before.notes });
  await put({ enabled: false });
  await home("Should not be remembered.", createHomeThread().id);
  assert.doesNotMatch(chats.at(-1)!, /Prefers JSONL/);
  assert.equal(memorySnapshot().pending, 0);
  assert.deepEqual(memorySnapshot().notes, before.notes);
  console.log("Memory passed: cross-chat learning, Markdown, filtering, stale edits, failed summaries, clear during generation and disabling.");
} finally {
  globalThis.fetch = originalFetch;
  runtime.orchestrator.stopping = stopping;
  store.deleteProject(project.id);
  saveSettings(original);
  // The other fixtures assert exact agent call counts and test isolated conversations.
  setMemoryEnabled(false);
}
