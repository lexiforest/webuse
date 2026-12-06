import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { getSettings, readGlobalConfig, saveSettings, updateGlobalConfig } from "../src/lib/server/global-config";

const directory = mkdtempSync("/tmp/webuse-config-storage-");
const original = { ...process.env };
try {
  const path = join(directory, "config.yaml");
  process.env.WEBUSE_CONFIG_PATH = path;
  assert.deepEqual(readGlobalConfig(), {});
  assert.equal(existsSync(path), false, "Reading defaults must not create config files");
  writeFileSync(path, "# Keep this comment\nllm:\n  model: global-model\n  provider: custom-provider\n  api_key: file-key\nmonitor:\n  max_tokens: 16000\ntelemetry:\n  enabled: false\ncustom:\n  retained: true\n");
  const config = readGlobalConfig();
  assert.equal(config.llm.model, "global-model");
  assert.equal(config.telemetry.enabled, false);
  saveSettings({ ...getSettings(), llm: { model: "updated-model", baseUrl: "http://updated.invalid/v1" } });
  const saved = readFileSync(path, "utf8");
  assert.match(saved, /# Keep this comment/);
  assert.equal(parse(saved).custom.retained, true);
  assert.equal(parse(saved).llm.provider, "custom-provider");
  assert.equal(parse(saved).llm.api_key, undefined, "Clearing a field removes it from YAML");
  assert.equal(parse(saved).monitor.max_tokens, 16000);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const result = spawnSync(resolve("../.venv/bin/python"), ["-c", "import json; from webuse.config import load_webuse_config; print(json.dumps(load_webuse_config()))"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).llm.model, "updated-model", "Python reads UI-saved settings");
  assert.equal(JSON.parse(result.stdout).monitor.max_tokens, 16000);
  writeFileSync(path, "- invalid root\n");
  assert.throws(() => updateGlobalConfig({ harness: { max_tool_calls: 2 } }), /Invalid global configuration/);
  assert.equal(readFileSync(path, "utf8"), "- invalid root\n", "Do not overwrite invalid files");
} finally {
  for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
  Object.assign(process.env, original);
  rmSync(directory, { recursive: true, force: true });
}
console.log("Config storage passed: global YAML, preserved comments/keys, private permissions, Python round trip, and malformed-file protection.");
