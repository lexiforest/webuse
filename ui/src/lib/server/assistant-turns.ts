import { assistantRunning, runAssistant, type AssistantEvent } from "./assistant";
import { runtime, type AssistantTurn, type TurnEvent } from "./runtime";
import { learnOnCompletion } from "./memory-learning";
import { store } from "./store";

export function turnProgress(projectId: number, sessionId?: number) {
  const turn = runtime.assistantTurns.get(projectId);
  return turn && (sessionId === undefined || turn.sessionId === sessionId) ? { text: turn.text, thinking: turn.thinking ?? "", tools: turn.tools, status: turn.status } : undefined;
}

export function publishAssistantMessages(projectId: number, sessionId: number) {
  const messages = store.listMessages(sessionId);
  const turn = runtime.assistantTurns.get(projectId);
  if (turn?.sessionId === sessionId) for (const listener of turn.listeners) listener({ type: "messages", messages });
  return messages;
}

export function startQueuedAssistantTurn(projectId: number) {
  if (assistantRunning(projectId) || runtime.assistantTurns.has(projectId) || runtime.orchestrator.stopping) return;
  const queued = store.nextQueuedMessage(projectId);
  if (!queued) return;
  const sessionId = queued.sessionId;
  const next = store.listMessages(sessionId).find(message => message.id === queued.id);
  if (!next) return;
  const message = store.claimPendingMessage(sessionId, next.id);
  if (message) return startAssistantTurn({ projectId, sessionId, message, requestId: next.id, selectedPath: typeof next.metadata.selectedPath === "string" ? next.metadata.selectedPath : undefined });
}

export function startAssistantTurn(options: { projectId: number; sessionId: number; message: string; requestId: number; selectedPath?: string }) {
  if (runtime.assistantTurns.has(options.projectId)) throw new Error("This project already has an active assistant turn.");
  const learn = learnOnCompletion("project", options.requestId);
  const turn: AssistantTurn = { sessionId: options.sessionId, text: "", thinking: "", tools: [], status: "", listeners: new Set() };
  runtime.assistantTurns.set(options.projectId, turn);
  const publish = (event: TurnEvent) => {
    for (const listener of turn.listeners) listener(event);
  };
  const onEvent = (event: AssistantEvent) => {
    if (event.type === "text") turn.text = event.replace ? event.text : turn.text + event.text;
    if (event.type === "thinking") turn.thinking = (turn.thinking ?? "") + event.text;
    if (event.type === "status") turn.status = event.text;
    if (event.type === "tool") {
      const index = turn.tools.findIndex(tool => tool.id === event.tool.id);
      if (index < 0) turn.tools.push(event.tool);
      else turn.tools[index] = event.tool;
      turn.status = "";
    }
    publish(event);
  };
  // The server owns the turn. HTTP observers can disconnect without cancelling Pi.
  void runAssistant({ ...options, onEvent }).catch(error => ({
    content: `Assistant error: ${error instanceof Error ? error.message : String(error)}`,
    error: error instanceof Error ? error.message : String(error),
    thinking: turn.thinking, changedFiles: [], toolResults: turn.tools, stopped: false, titleError: undefined,
  })).then(result => {
    const reply = store.appendMessage(options.sessionId, "assistant", result.content, {
      backgroundTurn: true, thinking: result.thinking, changedFiles: result.changedFiles, toolResults: result.toolResults,
      stopped: result.stopped, error: result.error, titleError: result.titleError,
    });
    if (!result.stopped && !result.error) learn?.(reply);
    publish({ type: "result", session: store.getSession(options.sessionId), messages: store.listMessages(options.sessionId), ...result });
  }).catch(error => {
    console.error("Could not persist assistant result", error);
    publish({ type: "result", error: "Could not save the assistant response. Check server logs." });
  }).finally(() => {
    runtime.assistantTurns.delete(options.projectId);
    turn.listeners.clear();
    startQueuedAssistantTurn(options.projectId);
  });
  return turn;
}

export function observeAssistantTurn(turn: AssistantTurn, signal: AbortSignal) {
  const encoder = new TextEncoder();
  let detach = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(output) {
      let closed = false;
      detach = () => {
        if (closed) return;
        closed = true;
        turn.listeners.delete(send);
        signal.removeEventListener("abort", disconnect);
      };
      const disconnect = () => { detach(); try { output.close(); } catch { /* Already cancelled by the client. */ } };
      const send = (event: TurnEvent) => {
        if (closed) return;
        try {
          output.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          if (event.type === "result") disconnect();
        } catch { detach(); }
      };
      turn.listeners.add(send);
      signal.addEventListener("abort", disconnect, { once: true });
      if (signal.aborted) disconnect();
    },
    cancel() { detach(); },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
