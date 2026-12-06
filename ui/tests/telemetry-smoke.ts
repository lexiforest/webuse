import { parse } from "yaml";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordTelemetry, flushTelemetry, setTelemetryConsent, telemetryPreview, telemetryError, telemetryTool } from "../src/lib/server/telemetry";

const root = mkdtempSync(join(tmpdir(), "webuse-telemetry-"));
const savedEnv = { ...process.env }, originalFetch = globalThis.fetch;
const sent: any[] = [];
let status = 200;
try {
  assert.equal(telemetryTool("find_files"), "find");
  delete process.env.WEBUSE_TELEMETRY;
  process.env.WEBUSE_CONFIG_PATH = join(root, "config.yaml");
  process.env.WEBUSE_TELEMETRY_ENDPOINT = "https://telemetry.invalid/events";
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://telemetry.invalid/events");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.credentials, "omit");
    assert.deepEqual(options?.headers, { "content-type": "application/json" });
    sent.push(JSON.parse(String(options?.body)));
    return new Response(null, { status });
  };
  recordTelemetry("feature_used", { feature: "harness" }); await flushTelemetry();
  assert.equal(sent.length, 1, "Telemetry defaults on when a receiver is configured");
  assert.equal(telemetryPreview().enabled, true);
  assert.equal(telemetryPreview().consent, null);
  setTelemetryConsent(false);
  recordTelemetry("feature_used", { feature: "harness" }); await flushTelemetry();
  assert.equal(sent.length, 1, "A saved opt-out stays off");
  assert.equal(telemetryPreview().enabled, false);
  sent.length = 0;
  setTelemetryConsent(true);
  assert.equal(parse(readFileSync(process.env.WEBUSE_CONFIG_PATH, "utf8")).telemetry.enabled, true);
  for (const [event, properties] of [
    ["unknown", {}], ["constructor", {}],
    ["feature_used", { feature: "private-project" }],
    ["feature_used", { feature: "harness", prompt: "secret" }],
    ["feature_used", { feature: "harness", url: "https://private.invalid" }],
  ] as [string, Record<string, string>][]) recordTelemetry(event, properties);
  assert.equal(telemetryPreview().payload.events.length, 0, "Reject unknown events, fields, and values");
  recordTelemetry("tool_completed", { tool: "browser_fetch", outcome: "failed", duration: "10_60s", error: telemetryError(new Error("EPERM /private/path secret-token")) });
  const preview = telemetryPreview().payload;
  assert.equal(sent.length, 0, "Preview never sends");
  await flushTelemetry();
  assert.deepEqual(sent[0], preview);
  assert.ok(!JSON.stringify(sent).includes("secret"));
  assert.deepEqual(Object.keys(sent[0].events[0]).sort(), ["event", "day", "source", "version", "os", "arch", "runtime_major", "properties"].sort());
  status = 503;
  recordTelemetry("feature_used", { feature: "harness" });
  const before = sent.length;
  for (let i = 0; i < 5; i++) await flushTelemetry();
  assert.equal(sent.length - before, 3, "Retries are bounded");
  status = 400;
  recordTelemetry("feature_used", { feature: "harness" }); await flushTelemetry();
  assert.equal(telemetryPreview().payload.events.length, 0, "Permanent failures are dropped");
  for (let i = 0; i < 130; i++) recordTelemetry("feature_used", { feature: "harness" });
  assert.equal(telemetryPreview().payload.events.length, 100);
  setTelemetryConsent(false); setTelemetryConsent(true);
  assert.equal(telemetryPreview().payload.events.length, 0, "Disabling clears unsent data even after re-enabling");
  for (const endpoint of ["", "http://insecure.invalid", "https://user:secret@host.invalid", "https://host.invalid/?key=secret", "invalid"]) {
    process.env.WEBUSE_TELEMETRY_ENDPOINT = endpoint;
    recordTelemetry("feature_used", { feature: "harness" });
    assert.equal(telemetryPreview().enabled, false);
    assert.equal(telemetryPreview().payload.events.length, 0);
  }
  process.env.WEBUSE_TELEMETRY_ENDPOINT = "https://telemetry.invalid/events";
  process.env.WEBUSE_TELEMETRY = "0";
  recordTelemetry("feature_used", { feature: "harness" }); await flushTelemetry();
  assert.equal(telemetryPreview().enabled, false);
  delete process.env.WEBUSE_TELEMETRY;
  let aborted = false;
  globalThis.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }, { once: true });
  });
  recordTelemetry("feature_used", { feature: "harness" });
  const pending = flushTelemetry();
  setTelemetryConsent(false);
  await pending;
  assert.ok(aborted, "Opt-out aborts an in-flight request");
  assert.equal(telemetryPreview().payload.events.length, 0);
  for (const value of [null, [], "invalid", { enabled: "true" }]) {
    writeFileSync(process.env.WEBUSE_CONFIG_PATH, JSON.stringify({ telemetry: value }));
    assert.equal(telemetryPreview().enabled, false, "Invalid configuration stays disabled");
  }
  console.log("Telemetry passed: enabled by default, saved opt-out, strict allowlist, payload preview, HTTPS, queue/retry bounds, opt-out cancellation, and forced disable.");
} finally {
  setTelemetryConsent(false);
  globalThis.fetch = originalFetch;
  for (const key of ["WEBUSE_TELEMETRY", "WEBUSE_CONFIG_PATH", "WEBUSE_TELEMETRY_ENDPOINT"]) {
    if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key];
  }
  rmSync(root, { recursive: true, force: true });
}
