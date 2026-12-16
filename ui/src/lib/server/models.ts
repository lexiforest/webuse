import { configPath, globalAgentsPath } from "./global-config";
import { spawn } from "node:child_process";
import { pythonCommand } from "./python";
import { effectiveSettings, hasModelSettings, modelDefaults, savedSettings } from "./settings";
import { optionalTokens, resolveModelLimits, vendorModels, type LimitOverrides, type ServingLimits } from "./model-limits";
import { monitoringConnection } from "./monitoring";
import { workspaceDisplayPath } from "./workspace";

export type ModelChoice = { model: string; baseUrl: string; provider: string };
type LlmSettings = { model: string; baseUrl: string; apiKey: string } & LimitOverrides;
type Probe = { localModels: ModelChoice[]; models: string[]; configured: LlmSettings; limits?: ServingLimits; error?: string };

// Keep HTTP and local-provider discovery in Python/curl_cffi. Credentials go over
// stdin, never command arguments, logs, or the public status response.
const script = `import json, sys
from webuse.llm import ANTHROPIC_BASE_URL, discover_local_openai_settings, openai_model_ids
from webuse.model_metadata import anthropic_models, serving_model_limits
settings = json.load(sys.stdin)
local = discover_local_openai_settings(timeout=0.5)
result = {"localModels": [{"model": s.model, "baseUrl": s.base_url, "provider": s.provider} for s in local], "models": [], "configured": settings}
anthropic = settings.get("baseUrl", "").rstrip("/") == ANTHROPIC_BASE_URL
if settings.get("baseUrl"):
    try:
        if anthropic:
            models = anthropic_models(settings.get("apiKey", ""))
            result["models"] = list(models)
            result["limits"] = models.get(settings.get("model"), {})
        else:
            result["models"] = openai_model_ids(settings["baseUrl"], settings.get("apiKey", ""))
    except Exception:
        result["error"] = "Cannot list models at the configured endpoint. Check the URL, credentials, and server."
selected = settings if any(settings.get(key) for key in ("baseUrl", "model", "apiKey")) else ({"model": local[0].model, "baseUrl": local[0].base_url} if local else {})
if not anthropic and selected.get("baseUrl") and selected.get("model"):
    provider = next((s.provider for s in local if s.base_url == selected["baseUrl"] and s.model == selected["model"]), "")
    result["limits"] = serving_model_limits(selected["baseUrl"], selected["model"], selected.get("apiKey", ""), provider=provider)
print(json.dumps(result))
`;

let cached: { key: string; expires: number; promise: Promise<Probe> } | undefined;
export function clearModelCache() { cached = undefined; }

function probe(settings: LlmSettings): Promise<Probe> {
  const key = JSON.stringify([settings, pythonCommand(), process.env.WEBUSE_LOCAL_MODEL_HOST]);
  if (cached?.key === key && cached.expires > Date.now()) return cached.promise;
  const promise = new Promise<Probe>(resolve => {
    const child = spawn(pythonCommand(), ["-c", script], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const timeout = setTimeout(() => child.kill("SIGKILL"), 8000);
    const failed = () => ({ localModels: [], models: [], configured: settings, error: "Model discovery failed. Check the configured Python environment." });
    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.length > 1_000_000) child.kill("SIGKILL");
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", () => { clearTimeout(timeout); resolve(failed()); });
    child.on("close", code => {
      clearTimeout(timeout);
      try { resolve(code === 0 ? JSON.parse(output) as Probe : failed()); }
      catch { resolve(failed()); }
    });
    child.stdin.end(JSON.stringify(settings));
  });
  cached = { key, expires: Date.now() + 10_000, promise };
  return promise;
}

export async function resolvedLlm(): Promise<LlmSettings> {
  const settings = effectiveSettings().llm;
  if (hasModelSettings(settings)) return settings;
  const result = await probe(settings);
  if (hasModelSettings(result.configured)) return modelDefaults(result.configured);
  const discovered = result.localModels[0];
  return discovered ? { ...discovered, apiKey: "" } : settings;
}

export async function resolvedModel() {
  const fallback = effectiveSettings().llm;
  const result = await probe(fallback);
  // Resolve identity and metadata from the same probe, even if settings change
  // while discovery is in flight.
  const settings = hasModelSettings(result.configured) ? modelDefaults(result.configured)
    : result.localModels[0] ? { ...result.localModels[0], apiKey: "" } : fallback;
  return { settings, limits: resolveModelLimits(settings, result.limits) };
}

export async function modelStatus(includeModels = false) {
  const result = await probe(effectiveSettings().llm);
  const configured = result.configured;
  const explicit = hasModelSettings(configured);
  const selected = explicit ? configured : result.localModels[0];
  const ids = configured.baseUrl.startsWith("https://generativelanguage.googleapis.com/")
    ? result.models.map(id => id.replace(/^models\//, "")) : result.models;
  const connected = !!selected?.model && (explicit
    ? ids.includes(selected.model) || result.models.includes(selected.model)
    : true);
  const limits = resolveModelLimits({ ...selected, model: selected?.model || "", baseUrl: selected?.baseUrl || "", contextWindow: optionalTokens(configured.contextWindow, "Context window"), maxOutputTokens: optionalTokens(configured.maxOutputTokens, "Maximum output tokens") }, result.limits);
  return {
    connected, model: selected?.model || "", baseUrl: selected?.baseUrl || "",
    source: explicit ? "configured" : "discovered", localModels: result.localModels,
    ...(includeModels ? { vendorModels } : {}),
    ...(includeModels && explicit ? { availableModels: ids } : {}),
    limits,
    message: connected ? (limits.contextWindow ? "Model available. Streaming and tool support depend on the model." : "Model available, but its context window is unknown. Configure it in Settings before using the agent.")
      : result.error || (explicit ? "The configured model was not found at this endpoint." : "No local model found. Start a supported local model server or configure a provider."),
  };
}

export async function settingsPayload() {
  const path = configPath();
  return {
    configPath: path,
    configDisplayPath: workspaceDisplayPath(path),
    globalAgentsDisplayPath: workspaceDisplayPath(globalAgentsPath()),
    settings: savedSettings(),
    effectiveSettings: { ...effectiveSettings(), llm: await resolvedLlm(), monitoring: await monitoringConnection() },
  };
}
