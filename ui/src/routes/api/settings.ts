import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { ensureOrchestrator } from "~/lib/server/orchestrator";
import { settingsPayload } from "~/lib/server/models";
import { saveAndApplySettings } from "~/lib/server/settings-apply";

async function settingsResponse() {
  try { return json(await settingsPayload()); }
  catch (error) { return json({ error: (error as Error).message }, 400); }
}
export async function GET() {
  ensureOrchestrator();
  return settingsResponse();
}
export async function PUT(event: APIEvent) {
  ensureOrchestrator(); const value = await body(event);
  if (!value?.settings || typeof value.settings !== "object") return json({ error: "Settings body is required." }, 400);
  try { saveAndApplySettings(value.settings, value.previousInstructions); }
  catch (error) { return json({ error: (error as Error).message }, 400); }
  return settingsResponse();
}
