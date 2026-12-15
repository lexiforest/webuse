import { linkSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { isMap, parseDocument, type Document } from "yaml";

type Config = Record<string, any>;
export function configPath() {
  const path = process.env.WEBUSE_CONFIG_PATH || join(homedir(), ".webuse", "config.yaml");
  return resolve(path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
}
export function globalAgentsPath() {
  return join(dirname(configPath()), "AGENTS.md");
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
function writeAtomic(path: string, content: string, createOnly = false) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(temporary, content, { mode: 0o600, flag: "wx" });
    if (createOnly) linkSync(temporary, path);
    else renameSync(temporary, path);
  } finally { try { unlinkSync(temporary); } catch { /* Already renamed. */ } }
}
function readInstructions(): string | undefined {
  try { return readFileSync(globalAgentsPath(), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
function globalInstructions(doc: Document): string {
  const legacy = ["harness", "global_agents_md"];
  const instructions = readInstructions();
  if (!doc.hasIn(legacy)) return instructions ?? "";
  const old = doc.getIn(legacy);
  if (instructions === undefined && typeof old === "string" && old.trim()) {
    // Publish the complete file before removing the YAML entry. Never replace a concurrent edit.
    try { writeAtomic(globalAgentsPath(), old, true); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  doc.deleteIn(legacy);
  writeAtomic(configPath(), doc.toString());
  return readInstructions() ?? "";
}
export function readGlobalConfig(): Config { return document(configPath()).toJS() || {}; }
export function updateGlobalConfig(values: Config) {
  const doc = document(configPath());
  patch(doc, values);
  writeAtomic(configPath(), doc.toString());
}

const fields = {
  runtime: { concurrency: "concurrency" },
  llm: { apiKey: "api_key", baseUrl: "base_url", model: "model", contextWindow: "context_window", maxOutputTokens: "max_output_tokens" },
  harness: { maxToolCalls: "max_tool_calls", turnTimeoutSeconds: "turn_timeout_seconds" },
  monitoring: { prometheusUrl: "prometheus_url" },
};
const numeric = new Set(["concurrency", "context_window", "max_output_tokens", "max_tool_calls", "turn_timeout_seconds"]);
export function getSettings(): Record<string, unknown> {
  const doc = document(configPath());
  const config = doc.toJS() || {};
  const settings = Object.fromEntries(Object.entries(fields).map(([name, keys]) => {
    const section = config[name] ?? {};
    if (!record(section)) throw new Error(`Global configuration ${name} must be a mapping.`);
    return [name, Object.fromEntries(Object.entries(keys).filter(([, key]) => section[key] !== undefined && section[key] !== null).map(([field, key]) => [field, String(section[key])]))];
  }));
  settings.harness.globalAgentsMd = globalInstructions(doc);
  return settings;
}
function settingsConfig(settings: Config): Config {
  return Object.fromEntries(Object.entries(fields).map(([name, keys]) => [name,
    Object.fromEntries(Object.entries(keys).map(([field, key]) => {
      const value = settings[name]?.[field];
      return [key, value === undefined || value === "" ? undefined : numeric.has(key) ? Number(value) : value];
    })),
  ]));
}
export function saveSettings(settings: Config, extra: Config = {}) {
  const doc = document(configPath());
  const before = doc.toString();
  const instructions = settings.harness?.globalAgentsMd;
  patch(doc, { ...settingsConfig(settings), ...extra });
  if (typeof instructions === "string") {
    if (doc.hasIn(["harness", "global_agents_md"])) doc.deleteIn(["harness", "global_agents_md"]);
    const current = readInstructions();
    if (instructions !== current) {
      if (instructions.trim()) writeAtomic(globalAgentsPath(), instructions);
      else if (current !== undefined) unlinkSync(globalAgentsPath());
    }
  }
  const after = doc.toString();
  if (after !== before) writeAtomic(configPath(), after);
}
const snakeKeys = (value: Config) => Object.fromEntries(Object.entries(value).map(([key, value]) => [key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`), value]));
export const monitorConfigValues = snakeKeys;

