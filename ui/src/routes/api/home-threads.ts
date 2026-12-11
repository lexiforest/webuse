import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { createHomeThread, listHomeThreads, countHomeThreads } from "~/lib/server/home-threads";
import { isThinkingLevel } from "~/lib/thinking";
import { pageInfo, pageRequest } from "~/lib/pagination";
import { runtime } from "~/lib/server/runtime";

export function GET(event: APIEvent) {
  try {
    const pagination = pageInfo(pageRequest(new URL(event.request.url).searchParams), countHomeThreads());
    return json({ threads: listHomeThreads(pagination.pageSize, (pagination.page - 1) * pagination.pageSize), pagination, activeThreadId: runtime.homeAssistant?.turn.sessionId });
  } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 400); }
}

export async function POST(event: APIEvent) {
  const value = await body(event);
  const thinkingLevel = value?.thinkingLevel ?? "medium";
  if (!isThinkingLevel(thinkingLevel)) return json({ error: "Thinking level must be off, low, medium, or high." }, 400);
  return json({ thread: createHomeThread(thinkingLevel) }, 201);
}
