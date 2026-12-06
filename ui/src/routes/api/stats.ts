import type { APIEvent } from "@solidjs/start/server";
import { json } from "~/lib/server/http";
import { statsFilters, statsOverview } from "~/lib/server/stats";

import { addStatsMetrics } from "~/lib/server/stats-metrics";

export async function GET(event: APIEvent) {
  try { const filters = statsFilters(new URL(event.request.url).searchParams); return json(await addStatsMetrics(statsOverview(filters), filters, event.request.signal)); }
  catch (error) {
    const message = error instanceof Error ? error.message : "Could not load stats.";
    return json({ error: message }, message === "Project not found." ? 404 : message.startsWith("Invalid ") ? 400 : 500);
  }
}
