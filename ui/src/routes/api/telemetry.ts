import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { recordTelemetry, setTelemetryConsent, telemetryPreview } from "~/lib/server/telemetry";

export function GET() { return json(telemetryPreview()); }
export async function PUT(event: APIEvent) {
  const value = await body(event);
  if (typeof value?.enabled !== "boolean") return json({ error: "enabled must be a boolean" }, 400);
  try { return json(setTelemetryConsent(value.enabled)); }
  catch { return json({ error: "Could not save the telemetry preference." }, 500); }
}
export async function POST(event: APIEvent) {
  const value = await body(event);
  // Browser callers can report only named UI features, never arbitrary payloads.
  if (typeof value?.feature !== "string" || !["files", "visual", "dashboard", "harness", "home"].includes(value.feature)) return json({ error: "Unknown feature." }, 400);
  recordTelemetry("feature_used", { feature: value.feature });
  return json({ ok: true });
}
