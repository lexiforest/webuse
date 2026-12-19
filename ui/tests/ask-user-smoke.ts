import { getSettings, saveSettings } from "../src/lib/server/global-config";
import assert from "node:assert/strict";
import type { APIEvent } from "../src/lib/server/http";
import type { AssistantQuestion } from "../shared/lib/assistant-question";
import { store } from "../src/lib/server/store";
import { runtime } from "../src/lib/server/runtime";
import { cancelAssistant } from "../src/lib/server/assistant";
import { GET as history, POST as send, DELETE as stop } from "../src/routes/api/assistant-project";
import { POST as answer } from "../src/routes/api/assistant-answer";
import { responseChunks } from "./responses-fixture";

const originalFetch = globalThis.fetch, originalSettings = getSettings(), wasStopping = runtime.orchestrator.stopping;
const event = (path: string, value?: unknown) => ({ request: new Request(`http://localhost/api/${path}`, value === undefined ? {} : {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
}) }) as APIEvent;
const waitFor = async (check: () => boolean, details = () => "") => {
  const deadline = Date.now() + 5000;
  while (!check()) { assert.ok(Date.now() < deadline, `Question did not reach expected state. ${details()}`); await new Promise(resolve => setTimeout(resolve, 10)); }
};
const questionArgs = { question: "Which output format?", context: "Choose the format for this crawler.", options: [{ id: "jsonl", label: "JSONL", description: "One record per line." }, { id: "csv", label: "CSV" }] };
let args: unknown = questionArgs;
let nested = false, holdAfterAnswer = false, requests = 0, modelInput = "", projectNumber = 0;
let findBeforeQuestion = false;
const projects: number[] = [];
const settings = (harness = {}) => ({ llm: { model: "ask-user-test", contextWindow: "131072", maxOutputTokens: "8192", baseUrl: "http://ask-user.invalid/v1", apiKey: "test" }, harness });
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), "http://ask-user.invalid/v1/responses");
  const request = JSON.parse(String(init?.body));
  assert.ok(request.tools.some((tool: any) => tool.name === "ask_user"));
  assert.ok(request.tools.some((tool: any) => tool.name === "find_files"));
  assert.ok(!request.tools.some((tool: any) => tool.name === "find"), "DeepSeek rejects find alongside web search");
  if (request.model === "deepseek-flash") assert.ok(request.tools.some((tool: any) => tool.type === "deepseek_web_search"));
  modelInput = JSON.stringify(request.input);
  if (holdAfterAnswer && requests > 0) return new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    init?.signal?.addEventListener("abort", abort, { once: true });
    if (init?.signal?.aborted) abort();
  });
  const step = requests++;
  if (findBeforeQuestion && step === 1) {
    const output = request.input.filter((item: any) => item.type === "function_call_output").at(-1)?.output ?? "";
    assert.match(output, /input\.txt/, "Pi's renamed finder must return the project file");
  }
  const delta = findBeforeQuestion && step === 0 ? { tool_calls: [{ index: 0, id: `find-${projectNumber}`, type: "function", function: {
    name: nested ? "codemode" : "find_files",
    arguments: JSON.stringify(nested ? { code: 'text(await tools.find_files({ pattern: "input.txt" }));' } : { pattern: "input.txt" }),
  } }] } : step === (findBeforeQuestion ? 1 : 0) ? { tool_calls: [{ index: 0, id: `question-${projectNumber}`, type: "function", function: {
    name: nested ? "codemode" : "ask_user",
    arguments: JSON.stringify(nested ? { code: `text(await tools.ask_user(${JSON.stringify(args)}));` } : args),
  } }] } : { content: "Decision received." };
  const chunk = responseChunks();
  return new Response(chunk({ role: "assistant", ...delta }, null) + chunk({}, "tool_calls" in delta ? "tool_calls" : "stop"), { headers: { "content-type": "text/event-stream" } });
};
const begin = async () => {
  requests = 0; modelInput = "";
  const project = store.createProject({ name: `Ask user ${++projectNumber}`, files: [{ path: "input.txt", content: "original" }] });
  projects.push(project.id);
  const session = store.createSession(project.id, "Output decision");
  const response = await send(event("assistant-project", { projectId: project.id, sessionId: session.id, message: "Help configure this crawler", files: project.files, revision: project.revision }));
  assert.equal(response.status, 200);
  await response.body!.cancel(); // Disconnecting an observer must not cancel the question.
  const questions = () => store.listMessages(session.id).flatMap(message => message.metadata.question ? [message.metadata.question as AssistantQuestion] : []);
  const refresh = async () => history(event(`assistant-project?project_id=${project.id}&session_id=${session.id}`)).json();
  const finish = () => waitFor(() => !runtime.assistantTurns.has(project.id));
  return { project, session, questions, refresh, finish, reply: (questionId: string, value: unknown, sessionId = session.id, projectId = project.id) => answer(event("assistant-answer", { projectId, sessionId, questionId, answer: value })) };
};

try {
  runtime.orchestrator.stopping = false;
  saveSettings(settings({ turnTimeoutSeconds: 1 }));
  const first = await begin();
  await waitFor(() => first.questions().length === 1);
  const question = first.questions()[0];
  assert.equal(question.answer, undefined);
  const refreshed = await first.refresh();
  assert.equal(refreshed.running, true);
  assert.equal(refreshed.messages.find((message: any) => message.metadata.question)?.metadata.question.id, question.id);
  assert.match(refreshed.progress.status, /Waiting for your answer/);
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(requests, 1, "Do not call the model while waiting for input");
  assert.equal((await first.refresh()).running, true, "Human waiting must not exhaust the one-second budget");
  const other = store.createSession(first.project.id, "Other thread");
  const answerValue = { status: "answered", option: "csv", text: "Include headers" };
  assert.equal((await first.reply(question.id, answerValue, other.id)).status, 404);
  assert.equal((await first.reply(question.id, answerValue, first.session.id, first.project.id + 10000)).status, 404);
  for (const invalid of [null, { status: "unknown" }, { status: "answered" }, { status: "answered", text: "   " }, { status: "answered", option: "missing" }, { status: "answered", text: "x".repeat(8001) }]) {
    assert.equal((await first.reply(question.id, invalid)).status, 400);
  }
  const events: any[] = [];
  runtime.assistantTurns.get(first.project.id)!.listeners.add(event => events.push(event));
  assert.equal((await first.reply(question.id, answerValue)).status, 200);
  assert.equal((await first.reply(question.id, answerValue)).status, 409, "A second tab must not replace the answer");
  await first.finish();
  assert.deepEqual(first.questions()[0].answer, answerValue);
  assert.ok(events.some(event => event.type === "messages" && event.messages.some((message: any) => message.metadata.question?.answer?.option === "csv")));
  assert.match(modelInput, /Include headers/);
  assert.ok((store.getAssistantState(first.session.id) as any[]).some(entry => entry.message?.toolName === "ask_user" && JSON.stringify(entry.message).includes("Include headers")), "Pi must persist the answer as a tool result");
  assert.equal(store.listMessages(first.session.id).at(-1)?.metadata.stopped, false);

  args = { question: "What fields do you need?" };
  const textOnly = await begin();
  await waitFor(() => textOnly.questions().length === 1);
  assert.equal((await textOnly.reply(textOnly.questions()[0].id, { status: "answered", text: "  title and price  " })).status, 200);
  await textOnly.finish();
  assert.deepEqual(textOnly.questions()[0].answer, { status: "answered", text: "title and price" });
  assert.match(modelInput, /title and price/);

  const skipped = await begin();
  await waitFor(() => skipped.questions().length === 1);
  assert.equal((await skipped.reply(skipped.questions()[0].id, { status: "cancelled" })).status, 200);
  await skipped.finish();
  assert.equal(skipped.questions()[0].answer?.status, "cancelled");
  assert.match(modelInput, /User skipped this question/);
  assert.equal(store.listMessages(skipped.session.id).at(-1)?.metadata.stopped, false);

  nested = true;
  // Allow a cold QuickJS worker to initialize, including on busy build hosts.
  saveSettings(settings({ turnTimeoutSeconds: 5 }));
  const nestedQuestion = await begin();
  await waitFor(() => nestedQuestion.questions().length === 1, () => `${JSON.stringify(store.listMessages(nestedQuestion.session.id))}\n${modelInput.slice(-4000)}`);
  await new Promise(resolve => setTimeout(resolve, 5200));
  await nestedQuestion.reply(nestedQuestion.questions()[0].id, { status: "answered", text: "nested answer" });
  await nestedQuestion.finish();
  assert.equal(store.listMessages(nestedQuestion.session.id).at(-1)?.metadata.stopped, false);
  assert.match(modelInput, /nested answer/);
  nested = false;

  saveSettings(settings({ turnTimeoutSeconds: 1 }));
  holdAfterAnswer = true;
  const resumedTimer = await begin();
  await waitFor(() => resumedTimer.questions().length === 1);
  await resumedTimer.reply(resumedTimer.questions()[0].id, { status: "answered", text: "Resume the timer" });
  await resumedTimer.finish();
  assert.equal(store.listMessages(resumedTimer.session.id).at(-1)?.metadata.stopped, true, "The deadline must resume after an answer");
  assert.match(store.listMessages(resumedTimer.session.id).at(-1)!.content, /1-second turn limit/);
  holdAfterAnswer = false;

  const cancelled = await begin();
  await waitFor(() => cancelled.questions().length === 1);
  await stop(event(`assistant-project?project_id=${cancelled.project.id}&session_id=${cancelled.session.id}`));
  await cancelled.finish();
  assert.equal(cancelled.questions()[0].answer?.status, "cancelled");
  assert.equal(store.listMessages(cancelled.session.id).at(-1)?.metadata.stopped, true);
  assert.equal((await cancelled.reply(cancelled.questions()[0].id, { status: "answered", text: "too late" })).status, 409);
  assert.equal(runtime.assistantQuestions.size, 0);

  saveSettings(settings({ maxToolCalls: 1 }));
  const limited = await begin();
  await waitFor(() => limited.questions().length === 1);
  await limited.reply(limited.questions()[0].id, { status: "answered", text: "saved at boundary" });
  await limited.finish();
  assert.equal(store.listMessages(limited.session.id).at(-1)?.metadata.stopped, true);
  assert.ok(JSON.stringify(store.getAssistantState(limited.session.id)).includes("saved at boundary"));

  saveSettings(settings());
  args = { question: "Duplicate options?", options: [{ id: "same", label: "One" }, { id: "same", label: "Two" }] };
  const invalid = await begin();
  await invalid.finish();
  assert.equal(invalid.questions().length, 0);
  assert.match(modelInput, /Option IDs must be unique/);

  // Simulate a persisted question whose process disappeared before answering.
  store.appendMessage(invalid.session.id, "assistant", "", { question: { ...questionArgs, id: "orphan", toolCallId: "lost-call" } });
  const recovered = await invalid.refresh();
  const orphan = recovered.messages.find((message: any) => message.metadata.question?.id === "orphan").metadata.question;
  assert.equal(orphan.answer.status, "cancelled");
  assert.match(orphan.answer.reason, /interrupted/);
  assert.equal((await invalid.reply("orphan", { status: "answered", text: "too late" })).status, 409);

  // Reproduce the reported provider combination through the real Pi tool loop.
  const deepseekSettings = settings();
  saveSettings({ ...deepseekSettings, llm: { ...deepseekSettings.llm, model: "deepseek-flash" } });
  findBeforeQuestion = true;
  args = questionArgs;
  for (const useCodemode of [false, true]) {
    nested = useCodemode;
    const deepseek = await begin();
    await waitFor(() => deepseek.questions().length === 1, () => `${JSON.stringify(store.listMessages(deepseek.session.id))}\n${modelInput.slice(-4000)}`);
    await deepseek.reply(deepseek.questions()[0].id, { status: "answered", option: "jsonl" });
    await deepseek.finish();
    assert.deepEqual(deepseek.questions()[0].answer, { status: "answered", option: "jsonl", text: "" });
    assert.equal(store.listMessages(deepseek.session.id).at(-1)?.content, "Decision received.");
    assert.equal(requests, 3, "File search, user question, and answer must complete with web search enabled");
  }
  console.log("Ask user passed: Pi tool loop, persisted cards and answers, refresh/disconnect, ownership, validation, duplicate submission, free text, skip, Stop, nested calls, waiting-time exemption, call budgets, and interrupted recovery.");
} finally {
  for (const id of projects) cancelAssistant(id);
  await waitFor(() => projects.every(id => !runtime.assistantTurns.has(id)));
  globalThis.fetch = originalFetch;
  saveSettings(originalSettings);
  runtime.orchestrator.stopping = wasStopping;
}
