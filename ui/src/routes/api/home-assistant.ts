import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { homeSnapshot, queueHomeMessage, setHomeThinking, startHomeTurn, stopHomeTurn } from "~/lib/server/home-assistant";
import { isThinkingLevel } from "~/lib/thinking";

export function GET() { startHomeTurn(); return json(homeSnapshot()); }
export async function POST(event: APIEvent) {
  const value = await body(event);
  if (typeof value?.message !== "string" || !value.message.trim() || value.message.length > 32_000) return json({ error: "A message is required and must be under 32,000 characters." }, 400);
  const submittedMessageId = queueHomeMessage(value.message.trim());
  return json({ ...homeSnapshot(), submittedMessageId }, 202);
}
export async function PATCH(event: APIEvent) {
  const value = await body(event);
  if (!isThinkingLevel(value?.thinkingLevel)) return json({ error: "Thinking level must be off, low, medium, or high." }, 400);
  setHomeThinking(value.thinkingLevel); return json(homeSnapshot());
}
export function DELETE() { stopHomeTurn(); return json(homeSnapshot()); }
