import type { APIEvent } from "@solidjs/start/server";
import { body, json, projectFiles, queryInt } from "~/lib/server/http";
import { assistantRunning, cancelAssistant } from "~/lib/server/assistant";
import { observeAssistantTurn, publishAssistantMessages, startAssistantTurn, startQueuedAssistantTurn, turnProgress } from "~/lib/server/assistant-turns";
import { WorkspaceConflict } from "~/lib/server/workspace";
import { isThinkingLevel } from "~/lib/thinking";
import { runtime } from "~/lib/server/runtime";
import { store } from "~/lib/server/store";
import { cancelInterruptedQuestions } from "~/lib/server/assistant-questions";

export function GET(event: APIEvent) {
  const projectId = queryInt(event, "project_id"), sessionId = queryInt(event, "session_id");
  if (!projectId || !sessionId) return json({ error: "Valid project_id and session_id are required." }, 400);
  const session = store.getSession(sessionId, projectId);
  if (!session) return json({ error: "Thread not found in this project." }, 404);
  cancelInterruptedQuestions(sessionId);
  startQueuedAssistantTurn(projectId);
  const turn = runtime.assistantTurns.get(projectId);
  const messages = store.listMessages(session.id);
  return json({ session, messages, running: turn?.sessionId === sessionId, projectRunning: assistantRunning(projectId) || !!turn, activeSessionId: turn?.sessionId, progress: turnProgress(projectId, sessionId), pendingMessageId: messages.find(message => message.role === "user" && message.metadata.pending === true && !message.metadata.queued)?.id });
}
export async function PATCH(event: APIEvent) {
  const value = await body(event); const projectId = Number(value?.projectId), sessionId = Number(value?.sessionId);
  if (!Number.isInteger(projectId) || projectId < 1 || !Number.isInteger(sessionId) || sessionId < 1) return json({ error: "Valid projectId and sessionId are required." }, 400);
  if (!isThinkingLevel(value?.thinkingLevel)) return json({ error: "Thinking level must be off, low, medium, or high." }, 400);
  const session = store.getSession(sessionId, projectId);
  if (!session) return json({ error: "Thread not found in this project." }, 404);
  store.setAssistantThinking(session.id, value.thinkingLevel);
  return json({ session: { ...session, thinkingLevel: value.thinkingLevel } });
}

export async function POST(event: APIEvent) {
  const value = await body(event); const projectId = Number(value?.projectId), sessionId = Number(value?.sessionId);
  let message = typeof value?.message === "string" ? value.message.trim() : "";
  if (!Number.isInteger(projectId) || projectId < 1 || !Number.isInteger(sessionId) || sessionId < 1) return json({ error: "Valid projectId and sessionId are required." }, 400);
  const session = store.getSession(sessionId, projectId); if (!session) return json({ error: "Thread not found in this project." }, 404);
  const pendingMessageId = value?.pendingMessageId;
  if (pendingMessageId !== undefined && (!Number.isInteger(pendingMessageId) || Number(pendingMessageId) < 1)) return json({ error: "A valid pendingMessageId is required." }, 400);
  if (pendingMessageId === undefined && (!message || message.length > 32_000)) return json({ error: "Assistant message is required and must be under 32,000 characters." }, 400);
  const files = projectFiles(value?.files); if (!files) return json({ error: "Assistant files are invalid." }, 400);
  const running = assistantRunning(projectId) || !!runtime.assistantTurns.get(projectId);
  const queued = store.listMessages(session.id).filter(message => message.metadata.queued === true);
  if (pendingMessageId !== undefined && queued.some(message => message.id === pendingMessageId)) {
    startQueuedAssistantTurn(projectId);
    return json({ session, messages: publishAssistantMessages(projectId, session.id), running: runtime.assistantTurns.get(projectId)?.sessionId === sessionId, projectRunning: true }, 202);
  }
  if (pendingMessageId === undefined && (running || value?.queue === true || store.nextQueuedMessage(projectId))) {
    store.appendMessage(session.id, "user", message, { pending: true, queued: true, selectedPath: typeof value?.selectedPath === "string" ? value.selectedPath : undefined });
    startQueuedAssistantTurn(projectId);
    return json({ session, messages: publishAssistantMessages(projectId, session.id), running: runtime.assistantTurns.get(projectId)?.sessionId === sessionId, projectRunning: true }, 202);
  }
  if (running) return json({ error: "Another turn is using this project's workspace." }, 409);
  if (!Array.isArray(value?.files) || typeof value?.revision !== "string") return json({ error: "Workspace files and revision are required." }, 400);
  try { store.saveWorkspace(projectId, files, value.revision); } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, error instanceof WorkspaceConflict ? 409 : 400); }
  let requestId: number;
  if (pendingMessageId !== undefined) {
    const pending = store.claimPendingMessage(session.id, Number(pendingMessageId));
    if (!pending) return json({ error: "This message has already been started or does not belong to this thread." }, 409);
    message = pending;
    requestId = Number(pendingMessageId);
  } else {
    requestId = store.appendMessage(session.id, "user", message);
  }
  const turn = startAssistantTurn({ projectId, sessionId: session.id, requestId, selectedPath: typeof value?.selectedPath === "string" ? value.selectedPath : undefined, message });
  return observeAssistantTurn(turn, event.request.signal);
}

export function DELETE(event: APIEvent) {
  const projectId = queryInt(event, "project_id"), sessionId = queryInt(event, "session_id");
  if (!projectId || !sessionId) return json({ error: "Valid project_id and session_id are required." }, 400);
  if (!store.getSession(sessionId, projectId)) return json({ error: "Thread not found in this project." }, 404);
  store.cancelQueuedMessages(sessionId);
  publishAssistantMessages(projectId, sessionId);
  return json({ stopped: runtime.assistantTurns.get(projectId)?.sessionId === sessionId ? cancelAssistant(projectId) : false });
}
