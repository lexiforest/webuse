import { parse } from "yaml";
import { getSettings, saveSettings } from "../src/lib/server/global-config";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createGlobalSettingsTools } from "../src/lib/server/global-settings-tools";
import { savedSettings } from "../src/lib/server/settings";
import { store } from "../src/lib/server/store";
import { runtime } from "../src/lib/server/runtime";
import { monitorConfig, saveMonitorConfig } from "../src/lib/server/monitor-store";
import { PUT } from "../src/routes/api/settings";
import type { APIEvent } from "../src/lib/server/http";

const original = getSettings(), originalMonitor = monitorConfig();
const wasStopping = runtime.orchestrator.stopping, monitorStopping = runtime.monitor.stopping, monitorController = runtime.monitor.controller;
const telemetryConfig = process.env.WEBUSE_CONFIG_PATH;
const directory = mkdtempSync("/tmp/webuse-global-settings-");
process.env.WEBUSE_CONFIG_PATH = join(directory, "config.yaml");
const tools = createGlobalSettingsTools();
const invoke = async (name: string, args: unknown = {}, signal?: AbortSignal) => {
  const result = await tools.find(tool => tool.name === name)!.execute("settings", args as never, signal, undefined, {} as never);
  return JSON.parse((result.content[0] as { text: string }).text);
};
const update = (args: unknown, signal?: AbortSignal) => invoke("update_global_settings", args, signal);
try {
  runtime.orchestrator.stopping = true;
  runtime.monitor.stopping = true;
  saveSettings({
    runtime: { concurrency: "2" },
    llm: { apiKey: "PRIVATE_SETTINGS_KEY", baseUrl: "https://model.invalid/v1?token=PRIVATE_URL_KEY", model: "first", contextWindow: "32000", maxOutputTokens: "4096" },
    harness: { globalAgentsMd: "Keep these instructions", maxToolCalls: "15", turnTimeoutSeconds: "60" },
    monitoring: { prometheusUrl: "http://metrics.invalid:9090" },
  });
  const read = await invoke("get_global_settings");
  assert.equal(read.saved.llm.apiKeyConfigured, true);
  assert.equal(read.saved.llm.apiKey, undefined);
  assert.equal(read.effective.llm.apiKey, undefined);
  assert.ok(!JSON.stringify(read).includes("PRIVATE_SETTINGS_KEY"));
  assert.ok(!JSON.stringify(read).includes("PRIVATE_URL_KEY"));
  assert.equal(read.effective.runtime.databasePath, store.databasePath);
  assert.deepEqual(read.memory, { enabled: true });
  assert.deepEqual((await update({ memory: { enabled: false } })).memory, { enabled: false });
  assert.deepEqual((await invoke("get_global_settings")).memory, { enabled: false });

  const changed = await update({ runtime: { concurrency: 3 } });
  assert.equal(savedSettings().runtime.concurrency, "3");
  assert.equal(savedSettings().llm.apiKey, "PRIVATE_SETTINGS_KEY");
  assert.equal(savedSettings().harness.globalAgentsMd, "Keep these instructions");
  assert.equal("workDirectory" in savedSettings().runtime, false);
  assert.ok(!JSON.stringify(changed).includes("PRIVATE_SETTINGS_KEY"));
  const before = getSettings(), beforeMonitor = monitorConfig();
  for (const patch of [
    {}, { runtime: {} }, { runtime: { workDirectory: directory } }, { runtime: { databasePath: "/elsewhere" } }, { runtime: { concurrency: 0 } },
    { runtime: { concurrency: "three" } }, { llm: { apiKey: "do not store" } },
    { llm: { baseUrl: "file:///tmp/model" }, monitor: { enabled: false } },
    { llm: { baseUrl: "https://user:secret@model.invalid" } },
    { llm: { contextWindow: 0 } }, { llm: { automatic: true, model: "contradictory" } },
    { harness: { maxToolCalls: -1 } }, { harness: { globalAgentsMd: 42 } },
    { monitoring: { prometheusUrl: "http://user:secret@metrics.invalid" } },
    { runtime: { concurrency: 4 }, monitor: { pollSeconds: 1 } },
    { memory: { enabled: true }, runtime: { concurrency: 4 } }, { memory: { enabled: 1 } },
    { telemetry: { enabled: true }, runtime: { concurrency: 4 } }, { unknown: true },
  ]) {
    await assert.rejects(update(patch));
    assert.deepEqual(getSettings(), before, "Invalid patches must not partially change settings");
    assert.deepEqual(monitorConfig(), beforeMonitor);
  }
  await assert.rejects(update({ runtime: { concurrency: 4 } }, AbortSignal.abort()));
  const cancelled = new AbortController();
  const pending = update({ llm: { model: "cancelled" } }, cancelled.signal);
  cancelled.abort();
  await assert.rejects(pending);
  assert.deepEqual(getSettings(), before);

  await update({ llm: { model: "second" } });
  assert.equal(savedSettings().llm.model, "second");
  assert.equal(savedSettings().llm.apiKey, "PRIVATE_SETTINGS_KEY", "Same-endpoint model switches retain authentication");
  assert.equal(savedSettings().llm.contextWindow, "");
  assert.equal(savedSettings().llm.maxOutputTokens, "");
  const moved = await update({ llm: { baseUrl: " http://new-model.invalid/v1/ ", contextWindow: 64000 } });
  assert.equal(moved.credentialsCleared, true);
  assert.equal(savedSettings().llm.baseUrl, "http://new-model.invalid/v1");
  assert.equal(savedSettings().llm.apiKey, "", "Keys must not follow an endpoint change");
  assert.equal(savedSettings().llm.contextWindow, "64000");
  saveSettings({ ...savedSettings(), llm: { apiKey: "DEFAULT_PROVIDER_KEY" } });
  await update({ llm: { baseUrl: "https://api.openai.com/v1" } });
  assert.equal(savedSettings().llm.apiKey, "DEFAULT_PROVIDER_KEY", "Making an implicit default endpoint explicit must not discard its key");
  assert.equal((await update({ llm: { automatic: true } })).credentialsCleared, true);
  assert.deepEqual(savedSettings().llm, { apiKey: "", baseUrl: "", model: "", contextWindow: "", maxOutputTokens: "" });

  await update({ harness: { maxToolCalls: 0, turnTimeoutSeconds: "", globalAgentsMd: "New instructions" }, monitoring: { prometheusUrl: "http://new-metrics.invalid:9090/" } });
  assert.deepEqual(savedSettings().harness, { maxToolCalls: "", turnTimeoutSeconds: "", globalAgentsMd: "New instructions" });
  const instructions = join(directory, "AGENTS.md");
  assert.equal(readFileSync(instructions, "utf8"), "New instructions");
  const submit = (globalAgentsMd: string) => PUT({ request: new Request("http://local/api/settings", {
    method: "PUT", body: JSON.stringify({ previousInstructions: "Before external edit", settings: {
      ...savedSettings(), harness: { ...savedSettings().harness, globalAgentsMd },
    } }),
  }) } as APIEvent);
  assert.equal((await submit("Before external edit")).status, 200);
  assert.equal((await submit("Conflicting edit")).status, 400);
  assert.equal(readFileSync(instructions, "utf8"), "New instructions");
  assert.equal(savedSettings().monitoring.prometheusUrl, "http://new-metrics.invalid:9090");
  runtime.monitor.controller = new AbortController();
  const paused = await update({ monitor: { enabled: false, maxTokens: 16000 } });
  assert.equal(paused.monitor.enabled, false);
  assert.equal(runtime.monitor.controller.signal.aborted, true, "Pausing applies to an active background check");
  assert.equal(monitorConfig().maxTokens, 16000);
  await update({ monitor: { enabled: true } });
  assert.equal(monitorConfig().enabled, true);
  assert.equal(monitorConfig().maxTokens, 16000);
  const consent = await update({ telemetry: { enabled: false } });
  assert.equal(consent.telemetry.consent, false);
  assert.equal(parse(readFileSync(process.env.WEBUSE_CONFIG_PATH!, "utf8")).telemetry.enabled, false);

  // The Settings API and Webuse share the same URL/concurrency validation.
  for (const settings of [{ runtime: { concurrency: "0" } }, { llm: { baseUrl: "file:///tmp/model" } }]) {
    const response = await PUT({ request: new Request("http://local/api/settings", { method: "PUT", body: JSON.stringify({ settings }) }) } as APIEvent);
    assert.equal(response.status, 400);
  }
} finally {
  runtime.orchestrator.stopping = wasStopping; runtime.monitor.stopping = monitorStopping; runtime.monitor.controller = monitorController;
  if (telemetryConfig === undefined) delete process.env.WEBUSE_CONFIG_PATH;
  else process.env.WEBUSE_CONFIG_PATH = telemetryConfig;
  saveSettings(original); saveMonitorConfig(originalMonitor);
  rmSync(directory, { recursive: true, force: true });
}
console.log("Global settings passed: credential redaction, partial updates, atomic validation, shared API rules, model resets, aborts, live monitor pause, and telemetry preference.");
