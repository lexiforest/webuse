import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import schema from "../../../../src/webuse/telemetry-schema.json";

type ProductEvent = { event: string; day: string; source: "node"; version: string; os: string; arch: string; runtime_major: number; properties: Record<string, string> };
const initialState = () => ({ queue: [] as { event: ProductEvent; attempts: number }[], lastBatch: [] as ProductEvent[], revision: "", timer: undefined as ReturnType<typeof setTimeout> | undefined, sending: false, controller: undefined as AbortController | undefined });
const shared = globalThis as typeof globalThis & { __webuseTelemetry?: ReturnType<typeof initialState> };
const state = shared.__webuseTelemetry ??= initialState();
const configPath = () => process.env.WEBUSE_TELEMETRY_CONFIG || join(homedir(), ".webuse", "telemetry.json");

export function telemetryStatus() {
  let consent: boolean | null = null;
  let revision = "";
  try { const value = JSON.parse(readFileSync(configPath(), "utf8")); if (typeof value.enabled === "boolean") { consent = value.enabled; revision = String(value.revision || "legacy"); } } catch { /* Missing or invalid consent means off. */ }
  const forcedOff = process.env.WEBUSE_TELEMETRY === "0";
  let endpoint = "";
  try {
    const url = new URL(process.env.WEBUSE_TELEMETRY_ENDPOINT || "");
    if (url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash) endpoint = url.href;
  } catch { /* No valid receiver configured. */ }
  if (state.revision !== revision) { clear(); state.revision = revision; }
  return { consent, forcedOff, endpoint, enabled: consent === true && !forcedOff && !!endpoint };
}

function clear() {
  clearTimeout(state.timer); state.timer = undefined;
  state.queue = []; state.lastBatch = []; state.controller?.abort();
}
export function setTelemetryConsent(enabled: boolean) {
  const path = configPath(), temporary = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temporary, JSON.stringify({ enabled, revision: randomUUID() }) + "\n", { mode: 0o600 });
    renameSync(temporary, path);
  } finally { try { unlinkSync(temporary); } catch { /* Already renamed. */ } }
  if (!enabled) clear();
  return telemetryPreview();
}
export function telemetryPreview() {
  const status = telemetryStatus();
  if (!status.enabled) clear();
  return { ...status, payload: { schema_version: schema.schema_version, events: state.queue.map(item => item.event) }, lastAttempt: { schema_version: schema.schema_version, events: state.lastBatch } };
}
export function durationBucket(ms: number) { return ms < 1000 ? "lt_1s" : ms < 10_000 ? "1_10s" : ms < 60_000 ? "10_60s" : ms < 300_000 ? "1_5m" : "gte_5m"; }
export function countBucket(count: number) { return count <= 0 ? "0" : count === 1 ? "1" : count <= 5 ? "2_5" : count <= 20 ? "6_20" : "gt_20"; }
export function telemetryError(error: unknown) {
  try {
    const text = (typeof error === "object" && error && "content" in error ? JSON.stringify(error.content) : String(error)).toLowerCase();
    return /eperm|eacces|permission denied/.test(text) ? "permission_denied" : /timeout|timed out/.test(text) ? "timeout" : /unsupported.*platform|platform.*unsupported/.test(text) ? "unsupported_platform" : /modulenotfound|no module named|cannot find module/.test(text) ? "missing_dependency" : "other";
  } catch { return "other"; }
}
export function telemetryTool(name: string) { return schema.fields.tool.includes(name) ? name : "other"; }

function schedule() {
  if (!state.timer && state.queue.length) {
    state.timer = setTimeout(() => { state.timer = undefined; void flushTelemetry(); }, 5000);
    state.timer.unref();
  }
}
export function recordTelemetry(event: string, properties: Record<string, string>) {
  try {
    if (!telemetryStatus().enabled) { clear(); return; }
    if (!Object.hasOwn(schema.events, event)) return;
    const definition = (schema.events as Record<string, Record<string, string>>)[event];
    if (!definition || Object.keys(properties).length !== Object.keys(definition).length) return;
    const safe: Record<string, string> = {};
    for (const [key, field] of Object.entries(definition)) {
      if (!(schema.fields as Record<string, string[]>)[field].includes(properties[key])) return;
      safe[key] = properties[key];
    }
    const version = process.env.WEBUSE_VERSION || "";
    state.queue.push({ attempts: 0, event: { event, day: new Date().toISOString().slice(0, 10), source: "node", version: /^\d+\.\d+\.\d+$/.test(version) ? version : "unknown", os: ["darwin", "linux", "win32"].includes(process.platform) ? process.platform : "other", arch: ["arm64", "x64"].includes(process.arch) ? process.arch : "other", runtime_major: Number(process.versions.node.split(".")[0]), properties: safe } });
    if (state.queue.length > 100) state.queue.shift();
    schedule();
  } catch { /* Telemetry cannot fail product work. */ }
}
export async function flushTelemetry() {
  if (state.sending) return;
  clearTimeout(state.timer); state.timer = undefined;
  const status = telemetryStatus();
  if (!status.enabled) { clear(); return; }
  if (!state.queue.length) return;
  state.sending = true;
  const batch = state.queue.splice(0, 20);
  const revision = state.revision;
  state.lastBatch = batch.map(item => item.event);
  const controller = new AbortController(); state.controller = controller;
  const timeout = setTimeout(() => controller.abort(), 1000); timeout.unref();
  try {
    const response = await fetch(status.endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ schema_version: schema.schema_version, events: state.lastBatch }), signal: controller.signal, redirect: "error", credentials: "omit" });
    await response.body?.cancel();
    if (response.status === 429 || response.status >= 500) throw new Error("Retryable telemetry response");
  } catch {
    if (!controller.signal.aborted && telemetryStatus().enabled && state.revision === revision && telemetryStatus().endpoint === status.endpoint) {
      state.queue = [...batch.filter(item => ++item.attempts < 3), ...state.queue].slice(-100);
    }
  } finally {
    clearTimeout(timeout); state.controller = undefined; state.sending = false;
    schedule();
  }
}
