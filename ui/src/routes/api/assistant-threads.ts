import type { APIEvent } from "@solidjs/start/server";
import { body, json, queryInt } from "~/lib/server/http";
import { store } from "~/lib/server/store";
import { runtime } from "~/lib/server/runtime";

export function GET(event: APIEvent) {
  const projectId = queryInt(event, "project_id");
  if (!projectId) return json({ error: "A valid project_id is required." }, 400);
  if (!store.listProjects().some(project => project.id === projectId)) return json({ error: "Project not found." }, 404);
  const active = runtime.assistantTurns.get(projectId)?.sessionId;
  return json({ threads: store.listSessions(projectId).map(thread => ({ ...thread, running: thread.id === active, queued: store.listMessages(thread.id).some(message => message.metadata.queued === true) })) });
}
export async function POST(event: APIEvent) {
  const value = await body(event), projectId = Number(value?.projectId);
  if (!Number.isInteger(projectId) || projectId < 1) return json({ error: "A valid projectId is required." }, 400);
  if (!store.listProjects().some(project => project.id === projectId)) return json({ error: "Project not found." }, 404);
  return json({ thread: store.createSession(projectId) }, 201);
}
export async function PATCH(event: APIEvent) {
  const value = await body(event), projectId = Number(value?.projectId), sessionId = Number(value?.sessionId);
  if (!Number.isInteger(projectId) || projectId < 1 || !Number.isInteger(sessionId) || sessionId < 1) return json({ error: "Valid projectId and sessionId are required." }, 400);
  const thread = store.getSession(sessionId, projectId);
  if (!thread) return json({ error: "Thread not found in this project." }, 404);
  if (typeof value?.title !== "string" || !value.title.trim() || value.title.trim().length > 120) return json({ error: "Thread title must be between 1 and 120 characters." }, 400);
  store.renameSession(sessionId, value.title.trim(), thread.title);
  return json({ thread: store.getSession(sessionId) });
}
export function DELETE(event: APIEvent) {
  const projectId = queryInt(event, "project_id"), sessionId = queryInt(event, "session_id");
  if (!projectId || !sessionId) return json({ error: "Valid project_id and session_id are required." }, 400);
  if (!store.getSession(sessionId, projectId)) return json({ error: "Thread not found in this project." }, 404);
  if (runtime.assistantTurns.get(projectId)?.sessionId === sessionId) return json({ error: "Stop this thread before deleting it." }, 409);
  store.deleteSession(sessionId);
  return json({ ok: true });
}
