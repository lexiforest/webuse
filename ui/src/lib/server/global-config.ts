import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { isMap, parseDocument, type Document } from "yaml";

type Config = Record<string, any>;
export function configPath() {
  const path = process.env.WEBUSE_CONFIG_PATH || join(homedir(), ".webuse", "config.yaml");
  return resolve(path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
}
const record = (value: unknown): value is Config => !!value && typeof value === "object" && !Array.isArray(value);

function document(path: string) {
  let source = "";
  try { source = readFileSync(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const doc = parseDocument(source);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) throw new Error(`Invalid global configuration: ${path}. Expected a YAML mapping.`);
  return doc;
}
function patch(doc: Document, values: Config, path: string[] = []) {
  for (const [key, value] of Object.entries(values)) {
    const target = [...path, key];
    if (record(value)) {
      patch(doc, value, target);
    } else {
      if (value === undefined) { if (doc.hasIn(target)) doc.deleteIn(target); }
      else doc.setIn(target, value);
    }
  }
}
function write(doc: Document) {
  const path = configPath(), temporary = `${path}.${randomUUID()}.tmp`;
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(temporary, doc.toString(), { mode: 0o600, flag: "wx" });
    renameSync(temporary, path);
  } finally { try { unlinkSync(temporary); } catch { /* Already renamed. */ } }
}
export function readGlobalConfig(): Config { return document(configPath()).toJS() || {}; }
export function updateGlobalConfig(values: Config) {
  const doc = document(configPath());
  patch(doc, values);
  write(doc);
}

const fields = {
  runtime: { workDirectory: "work_directory", concurrency: "concurrency" },
  llm: { apiKey: "api_key", baseUrl: "base_url", model: "model", contextWindow: "context_window", maxOutputTokens: "max_output_tokens" },
  harness: { maxToolCalls: "max_tool_calls", turnTimeoutSeconds: "turn_timeout_seconds", globalAgentsMd: "global_agents_md" },
  monitoring: { prometheusUrl: "prometheus_url" },
};
const numeric = new Set(["concurrency", "context_window", "max_output_tokens", "max_tool_calls", "turn_timeout_seconds"]);
export function getSettings(): Record<string, unknown> {
  const config = readGlobalConfig();
  return Object.fromEntries(Object.entries(fields).map(([name, keys]) => {
    const section = config[name] ?? {};
    if (!record(section)) throw new Error(`Global configuration ${name} must be a mapping.`);
    return [name, Object.fromEntries(Object.entries(keys).filter(([, key]) => section[key] !== undefined && section[key] !== null).map(([field, key]) => [field, String(section[key])]))];
  }));
}
export function settingsConfig(settings: Config): Config {
  return Object.fromEntries(Object.entries(fields).map(([name, keys]) => [name,
    Object.fromEntries(Object.entries(keys).map(([field, key]) => {
      const value = settings[name]?.[field];
      return [key, value === undefined || value === "" ? undefined : numeric.has(key) ? Number(value) : value];
    })),
  ]));
}
export function saveSettings(settings: Config) { updateGlobalConfig(settingsConfig(settings)); }
const snakeKeys = (value: Config) => Object.fromEntries(Object.entries(value).map(([key, value]) => [key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`), value]));
export const monitorConfigValues = snakeKeys;

