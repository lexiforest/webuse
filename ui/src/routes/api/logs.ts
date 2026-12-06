import type { APIEvent } from "@solidjs/start/server";
import { json, queryInt } from "~/lib/server/http";
import { ensureOrchestrator } from "~/lib/server/orchestrator";
import { store } from "~/lib/server/store";
export function GET(event: APIEvent) {
  ensureOrchestrator(); const url = new URL(event.request.url); const executionId = queryInt(event, "execution_id");
  if (!executionId) return json({ error: "An execution_id is required." }, 400);
  if (!store.getJob(executionId)) return json({ error: "Execution not found." }, 404);
  const direction = url.searchParams.get("direction") || "backward";
  const stream = url.searchParams.get("stream") || undefined;
  if (!["forward", "backward"].includes(direction) || stream && !["stdout", "stderr"].includes(stream)) return json({ error: "Invalid log direction or stream." }, 400);
  try {
    return json(store.readLogs(executionId, {
      limit: Number(url.searchParams.get("limit") ?? 100), cursor: url.searchParams.get("cursor") ?? undefined,
      direction: direction as "forward" | "backward", stream: stream as "stdout" | "stderr" | undefined,
      query: url.searchParams.get("q") ?? undefined,
      start: url.searchParams.has("start") ? Number(url.searchParams.get("start")) : undefined,
      end: url.searchParams.has("end") ? Number(url.searchParams.get("end")) : undefined,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json({ error: message }, /^(Invalid log|Log limit|Log search)/.test(message) ? 400 : 500);
  }
}
