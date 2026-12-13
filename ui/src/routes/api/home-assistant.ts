import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { homeSnapshot, queueHomeMessage, setHomeThinking, startHomeTurn, stopHomeTurn } from "~/lib/server/home-assistant";
import { isThinkingLevel } from "~/lib/thinking";
import { defaultHomeThreadId, getHomeThread } from "~/lib/server/home-threads";

function selectedThread(event?: APIEvent): number | Response {
  const raw = event ? new URL(event.request.url).searchParams.get("thread_id") : null;
  const id = raw === null ? defaultHomeThreadId : Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) return json({ error: "A valid Webuse conversation id is required." }, 400);
  return getHomeThread(id) ? id : json({ error: "Webuse conversation not found." }, 404);
}

export function GET(event?: APIEvent) {
  const id = selectedThread(event); if (id instanceof Response) return id;
  startHomeTurn(); return json(homeSnapshot(id));
}
export async function POST(event: APIEvent) {
  const id = selectedThread(event); if (id instanceof Response) return id;
  const value = await body(event);
  if (typeof value?.message !== "string" || !value.message.trim() || value.message.length > 32_000) return json({ error: "A message is required and must be under 32,000 characters." }, 400);
  const submittedMessageId = queueHomeMessage(value.message.trim(), id);
  return json({ ...homeSnapshot(id), submittedMessageId }, 202);
}
export async function PATCH(event: APIEvent) {
  const id = selectedThread(event); if (id instanceof Response) return id;
  const value = await body(event);
  if (!isThinkingLevel(value?.thinkingLevel)) return json({ error: "Thinking level must be off, low, medium, or high." }, 400);
  setHomeThinking(value.thinkingLevel, id); return json(homeSnapshot(id));
}
export function DELETE(event?: APIEvent) {
  const id = selectedThread(event); if (id instanceof Response) return id;
  stopHomeTurn(id); return json(homeSnapshot(id));
}
