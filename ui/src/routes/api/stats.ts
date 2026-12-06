import type { APIEvent } from "@solidjs/start/server";
import { json } from "~/lib/server/http";
import { statsFilters, statsOverview } from "~/lib/server/stats";

export function GET(event: APIEvent) {
  try { return json(statsOverview(statsFilters(new URL(event.request.url).searchParams))); }
  catch (error) {
    const message = error instanceof Error ? error.message : "Could not load stats.";
    return json({ error: message }, message === "Project not found." ? 404 : message.startsWith("Invalid ") ? 400 : 500);
  }
}
