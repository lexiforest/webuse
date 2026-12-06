import { getSettings, saveSettings } from "../src/lib/server/global-config";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { clearModelCache, modelStatus, resolvedLlm, settingsPayload } from "../src/lib/server/models";

// Exercise the real framework config loader while replacing only model HTTP calls.
if (process.platform !== "win32") {
  const originalSettings = getSettings();
  const originalEnvironment = { ...process.env };
  const directory = join(process.env.WEBUSE_WORK_DIR!, "config-fixture");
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
llm.discover_local_openai_settings = lambda **kwargs: []
llm.openai_model_ids = lambda *args, **kwargs: ["file-model", "env-model", "saved-model"]
exec(sys.argv[2])
`, { mode: 0o755 });
  try {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("WEBUSE_LLM_") || key.startsWith("OPENAI_")) delete process.env[key];
    }
    process.env.WEBUSE_PYTHON_COMMAND = executable;
    process.env.WEBUSE_CONFIG_PATH = userConfig;
    clearModelCache();
    assert.deepEqual(await resolvedLlm(), { model: "file-model", baseUrl: "http://file.invalid/v1", apiKey: "file-key", contextWindow: "65536", maxOutputTokens: "4096" });
    assert.equal((await settingsPayload()).effectiveSettings.llm.model, "file-model");
    const status = await modelStatus();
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
