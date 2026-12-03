import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { ensureMonitor, refreshMonitor } from "~/lib/server/monitor";
import { cancelMonitorFollowUp, monitorStatus, requestMonitorCheck, saveMonitorConfig, scheduleMonitorFollowUp } from "~/lib/server/monitor-store";

export function GET() { return json(monitorStatus()); }
export async function PATCH(event: APIEvent) {
  try { saveMonitorConfig(await body(event)); refreshMonitor(); return json(monitorStatus()); }
  catch (error) { return json({ error: (error as Error).message }, 400); }
}
export async function POST(event: APIEvent) {
  try {
    const value = await body(event);
    if (!value || typeof value.projectId !== "number" || !Number.isSafeInteger(value.projectId) || value.projectId < 1) throw new Error("A valid project ID is required.");
    if (value.action === "now") requestMonitorCheck(value.projectId);
    else if (value.action === "follow_up") {
      if (typeof value.minutes !== "number" || typeof value.afterNextRun !== "boolean" || typeof value.reason !== "string") throw new Error("Follow-up requires minutes, afterNextRun, and reason.");
      scheduleMonitorFollowUp(value.projectId, value.minutes, value.afterNextRun, value.reason);
    }
    else if (value.action === "cancel_follow_up") cancelMonitorFollowUp(value.projectId);
    else throw new Error("Unknown monitor action.");
    ensureMonitor(); return json(monitorStatus(), 202);
  } catch (error) { return json({ error: (error as Error).message }, 400); }
}
