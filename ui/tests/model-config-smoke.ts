import { getSettings, saveSettings } from "../src/lib/server/global-config";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { clearModelCache, modelStatus, resolvedLlm, settingsPayload } from "../src/lib/server/models";
import { checkModelSwitch, validatedSettings } from "../src/lib/server/settings";
import { contextBudgets, resolveModelLimits, vendorModels } from "../src/lib/server/model-limits";
import { createAssistantModel } from "../src/lib/server/assistant-model";
import { modelSelection, modelSource, modelVendors, vendorFor, vendorModelOptions } from "../src/lib/model-presets";

const automatic = modelSelection({ baseUrl: "", model: "" });
const local = modelSelection({ baseUrl: "http://localhost:11434/v1", model: "local" });
assert.equal(modelSource(automatic, []), "Local");
assert.equal(modelSource(local, [local]), "Local");
assert.equal(modelSource({ ...local, apiKey: "private" }, [local]), "Custom");
assert.equal(modelSource({ ...local, baseUrl: "https://custom.invalid" }, [local]), "Custom");
assert.equal(new Set(modelVendors.map(vendor => vendor.name)).size, modelVendors.length);
for (const vendor of modelVendors) {
  const selected = modelSelection(vendor);
  assert.equal(selected.apiKey, "");
  assert.equal(selected.contextWindow, "");
  assert.equal(selected.maxOutputTokens, "");
  const choices = vendorModelOptions(selected, undefined, vendorModels);
  assert.equal(selected.model, choices[0]);
  assert.ok(vendorModels[vendor.provider].includes(selected.model));
  assert.ok(choices.length > 1);
  assert.equal(new Set(choices).size, choices.length);
  for (const model of choices) {
    const { llm } = validatedSettings({ llm: { ...selected, model, apiKey: "test-key" } });
    assert.equal(modelSource(llm, []), "Vendors");
    assert.equal(vendorFor(llm), vendor);
    assert.ok(contextBudgets(resolveModelLimits(llm)).responseTokens > 0);
  }
  const custom = { ...selected, model: "new-release", apiKey: "test-key" };
  assert.equal(modelSource(custom, []), "Vendors");
  assert.deepEqual(vendorModelOptions(custom, undefined, vendorModels), ["new-release", ...choices]);
  const availableModels = ["new-release", "text-embedding-3", selected.model, "new-release"];
  assert.deepEqual(vendorModelOptions(selected, { baseUrl: selected.baseUrl, availableModels }), [selected.model, "new-release"]);
  assert.deepEqual(vendorModelOptions(selected, { baseUrl: local.baseUrl, availableModels }, vendorModels), choices);
}

// Exercise the real framework config loader while replacing only model HTTP calls.
if (process.platform !== "win32") {
  const originalSettings = getSettings();
  const originalEnvironment = { ...process.env };
  const directory = join(process.env.WEBUSE_TEST_DIR!, "config-fixture");
  mkdirSync(directory, { recursive: true });
  const userConfig = join(directory, "user.yaml");
  const executable = join(directory, "config-python");
  const python = resolve("../.venv/bin/python");
  assert.ok(existsSync(python), "Run uv sync --extra dev before the UI tests.");
  writeFileSync(userConfig, "llm:\n  api_key: file-key\n  model: file-model\n  base_url: http://file.invalid/v1\n  context_window: 65536\n  max_output_tokens: 4096\n");
  writeFileSync(executable, `#!${python}
import sys
import webuse.llm as llm
import webuse.model_metadata as metadata
metadata.serving_model_limits = lambda *args, **kwargs: {"contextWindow": 32768, "source": "fixture"}
metadata.anthropic_models = lambda key: {"claude-sonnet-5-5": {"contextWindow": 900000, "maxOutputTokens": 64000}, "claude-new": {}} if key == "vendor-key" else {}
llm.discover_local_openai_settings = lambda **kwargs: []
llm.openai_model_ids = lambda *args, **kwargs: ["file-model", "env-model", "saved-model"]
exec(sys.argv[2])
`, { mode: 0o755 });
  try {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("WEBUSE_LLM_") || key.startsWith("OPENAI_")) delete process.env[key];
    }
    process.env.WEBUSE_PYTHON_COMMAND = executable;
    process.env.HOME = directory;
    delete process.env.WEBUSE_CONFIG_PATH;
    const defaults = await settingsPayload();
    assert.equal(defaults.configPath, join(directory, ".webuse", "config.yaml"));
    assert.equal(defaults.configDisplayPath, "~/.webuse/config.yaml");
    assert.equal(defaults.globalAgentsDisplayPath, "~/.webuse/AGENTS.md");
    process.env.WEBUSE_CONFIG_PATH = userConfig;
    const next = { ...modelSelection(modelVendors.find(v => v.name === "Anthropic")!), apiKey: "vendor-key" };
    process.env.OPENAI_API_KEY = "another-key";
    assert.throws(() => checkModelSwitch(next, automatic), /OPENAI_API_KEY/);
    delete process.env.OPENAI_API_KEY;
    process.env.WEBUSE_LLM_BASE_URL = "https://other.invalid/v1";
    assert.throws(() => checkModelSwitch(next, automatic), /WEBUSE_LLM_BASE_URL/);
    delete process.env.WEBUSE_LLM_BASE_URL;
    checkModelSwitch(next, automatic);
    clearModelCache();
    assert.deepEqual(await resolvedLlm(), { model: "file-model", baseUrl: "http://file.invalid/v1", apiKey: "file-key", contextWindow: "65536", maxOutputTokens: "4096" });
    const payload = await settingsPayload();
    assert.equal(payload.configDisplayPath, "~/user.yaml");
    assert.equal(payload.effectiveSettings.llm.model, "file-model");
    const status = await modelStatus();
    assert.equal(status.availableModels, undefined);
    assert.deepEqual((await modelStatus(true)).availableModels, ["file-model", "env-model", "saved-model"]);
    assert.equal(status.connected, true);
    assert.equal(status.model, "file-model");
    assert.equal(status.limits.contextWindow, 65536);
    assert.equal(status.limits.contextSource, "configured");
    assert.equal(status.limits.maxOutputTokens, 4096);
    assert.ok(!JSON.stringify(status).includes("file-key"));
    process.env.WEBUSE_LLM_MODEL = "env-model"; clearModelCache();
    assert.equal((await resolvedLlm()).model, "env-model");
    assert.equal((await resolvedLlm()).baseUrl, "http://file.invalid/v1");
    saveSettings({ llm: { model: "saved-model", baseUrl: "http://saved.invalid/v1", apiKey: "saved-key" } });
    assert.equal((await resolvedLlm()).model, "env-model", "Environment overrides the global file");
    assert.equal((await modelStatus()).connected, true);
    delete process.env.WEBUSE_LLM_MODEL;
    saveSettings({ llm: next });
    const direct = await modelStatus(true);
    assert.equal(direct.connected, true);
    assert.deepEqual(direct.availableModels, ["claude-sonnet-5-5", "claude-new"]);
    assert.equal(direct.limits.contextWindow, 900000);
    assert.equal(direct.limits.maxOutputTokens, 64000);
    assert.ok(!JSON.stringify(direct).includes(next.apiKey));
    const { model } = await createAssistantModel();
    assert.equal(model.provider, "anthropic");
    assert.equal(model.contextWindow, 900000);
    assert.equal(model.maxTokens, 64000);
    assert.equal(model.api, "anthropic-messages");
    assert.equal(model.baseUrl, "https://api.anthropic.com");
    assert.equal(model.id, next.model);
    saveSettings({ llm: { ...next, apiKey: "" } });
    await assert.rejects(createAssistantModel(), /API key/);
    writeFileSync(userConfig, "llm: [invalid YAML"); clearModelCache();
    await assert.rejects(resolvedLlm(), /Invalid global configuration/);
    await assert.rejects(modelStatus(), /Invalid global configuration/);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
    Object.assign(process.env, originalEnvironment);
    saveSettings(originalSettings); clearModelCache();
  }
  console.log("Model config passed: global YAML, environment precedence, status, and invalid configuration.");
}
