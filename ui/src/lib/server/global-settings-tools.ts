import { localCapabilities } from "../../local";
import { saveSettings, updateGlobalConfig, monitorConfigValues } from "./global-config";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Check } from "typebox/value";
import { hasModelSettings, modelDefaults, savedSettings, validatedSettings, type SettingsValue } from "./settings";
import { resolvedLlm, settingsPayload } from "./models";
import { applySettings } from "./settings-apply";
import { monitorConfig, validatedMonitorConfig } from "./monitor-store";
import { refreshMonitor } from "./monitor";
import { memoryEnabled, setMemoryEnabled } from "./memory";
import { setTelemetryConsent, telemetryStatus } from "./telemetry";

const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }], details: {} });
const optionalNumber = (minimum: number, maximum = Number.MAX_SAFE_INTEGER) => Type.Optional(Type.Union([Type.Integer({ minimum, maximum }), Type.Literal("")]));
const objectOptions = { additionalProperties: false, minProperties: 1 };
const updateSchema = Type.Object({
  runtime: Type.Optional(Type.Object({ concurrency: optionalNumber(1) }, objectOptions)),
  llm: Type.Optional(Type.Object({
    automatic: Type.Optional(Type.Literal(true)), baseUrl: Type.Optional(Type.String()), model: Type.Optional(Type.String()),
    contextWindow: optionalNumber(1), maxOutputTokens: optionalNumber(1),
  }, objectOptions)),
  harness: Type.Optional(Type.Object({ maxToolCalls: optionalNumber(0), turnTimeoutSeconds: optionalNumber(0, 2_147_483), globalAgentsMd: Type.Optional(Type.String()) }, objectOptions)),
  monitoring: Type.Optional(Type.Object({ prometheusUrl: Type.Optional(Type.String()) }, objectOptions)),
  monitor: Type.Optional(Type.Object({
    enabled: Type.Optional(Type.Boolean()), pollSeconds: Type.Optional(Type.Integer({ minimum: 10, maximum: 3600 })),
    debounceSeconds: Type.Optional(Type.Integer({ minimum: 10, maximum: 30 })), staleMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 1440 })),
    timeoutSeconds: Type.Optional(Type.Integer({ minimum: 10, maximum: 300 })), maxToolCalls: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
    maxTokens: Type.Optional(Type.Integer({ minimum: 4096, maximum: 200_000 })),
  }, objectOptions)),
  memory: Type.Optional(Type.Object({ enabled: Type.Boolean() }, objectOptions)),
  telemetry: Type.Optional(Type.Object({ enabled: Type.Boolean() }, { additionalProperties: false })),
}, objectOptions);

function publicSettings(settings: SettingsValue) {
  const { apiKey, ...llm } = settings.llm;
  // Config files may contain URL credentials even though the UI rejects them.
  try {
    const url = new URL(llm.baseUrl);
    url.username = ""; url.password = ""; url.search = ""; url.hash = "";
    llm.baseUrl = url.href.replace(/\/$/, "");
  } catch { llm.baseUrl = llm.baseUrl ? "Invalid URL — check Settings" : ""; }
  return { ...settings, llm: { ...llm, apiKeyConfigured: !!apiKey } };
}
const stringNumbers = (value?: object) => Object.fromEntries(Object.entries(value ?? {}).map(([key, value]) => [key, typeof value === "number" ? String(value) : value]));

export function createGlobalSettingsTools() {
  return [
    defineTool({ name: "get_global_settings", label: "Read global settings", description: "Read saved and effective server settings, monitoring agent configuration, and telemetry consent. API keys and credential-bearing URL parts are hidden. Database location is fixed at startup; API key entry and browser notification permissions remain in Settings.", parameters: Type.Object({}), async execute(_id, _args, signal) {
      signal?.throwIfAborted();
      if (!localCapabilities.modelConfiguration) throw new Error("Model configuration is disabled.");
      const payload = await settingsPayload();
      signal?.throwIfAborted();
      return result({ saved: publicSettings(payload.settings), effective: publicSettings(payload.effectiveSettings), monitor: monitorConfig(), memory: { enabled: memoryEnabled() }, telemetry: telemetryStatus(), settingsHref: "/settings" });
    } }),
    defineTool({ name: "update_global_settings", label: "Update global settings", description: "Change only global settings explicitly requested by the user. Merge supplied fields; preserve omitted fields. monitoring is Prometheus; monitor is the background monitoring agent. Blank runtime values restore defaults, blank agent limits (or 0) mean unlimited, and blank model limits mean automatic. llm.automatic=true clears saved model settings and uses environment/local discovery; submit it without other llm fields. Changing a model or endpoint clears old token-limit overrides unless supplied; changing the endpoint clears its saved API key (enter a new key in Settings). Changes to model and agent settings affect subsequent turns. Change memory.enabled (cross-chat learning and recall) or telemetry consent only on explicit request. Submit either setting alone. Does not edit project settings, files, or browser permissions.", parameters: updateSchema, async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (!localCapabilities.modelConfiguration) throw new Error("Model configuration is disabled.");
      if (!Check(updateSchema, args)) throw new Error("Invalid settings patch. Use the listed fields and ranges; API keys and databasePath must not be supplied.");
      if (args.memory) {
        if (Object.keys(args).length !== 1) throw new Error("Submit memory settings separately.");
        setMemoryEnabled(args.memory.enabled);
        return result({ saved: true, memory: { enabled: memoryEnabled() } });
      }
      if (args.telemetry) {
        if (Object.keys(args).length !== 1) throw new Error("Submit telemetry consent separately from other settings.");
        setTelemetryConsent(args.telemetry.enabled);
        return result({ saved: true, telemetry: telemetryStatus() });
      }
      if (args.llm?.automatic && Object.keys(args.llm).length !== 1) throw new Error("Submit llm.automatic without other model fields.");
      // Resolve only when editing model settings; unrelated edits never copy or
      // overwrite environment credentials in the global config file.
      const resolved = args.llm && !args.llm.automatic ? await resolvedLlm() : undefined;
      signal?.throwIfAborted();
      const current = savedSettings();
      const base = args.llm ? hasModelSettings(current.llm) ? modelDefaults(current.llm) : resolved ?? current.llm : current.llm;
      let llm = { ...base, ...stringNumbers(args.llm) };
      let credentialsCleared = false;
      if (args.llm?.automatic) {
        credentialsCleared = !!current.llm.apiKey;
        llm = { apiKey: "", baseUrl: "", model: "", contextWindow: "", maxOutputTokens: "" };
      } else if (args.llm) {
        const endpointChanged = args.llm.baseUrl !== undefined && args.llm.baseUrl.trim().replace(/\/$/, "") !== base.baseUrl.trim().replace(/\/$/, "");
        const modelChanged = args.llm.model !== undefined && args.llm.model.trim() !== base.model;
        if (endpointChanged) { credentialsCleared = !!base.apiKey; llm.apiKey = ""; }
        if (endpointChanged || modelChanged) {
          llm.contextWindow = args.llm.contextWindow === undefined ? "" : String(args.llm.contextWindow);
          llm.maxOutputTokens = args.llm.maxOutputTokens === undefined ? "" : String(args.llm.maxOutputTokens);
        }
      }
      const settings = validatedSettings({
        runtime: { ...current.runtime, ...stringNumbers(args.runtime) }, llm,
        harness: { ...current.harness, ...stringNumbers(args.harness) },
        monitoring: { ...current.monitoring, ...args.monitoring },
      });
      const monitor = args.monitor ? validatedMonitorConfig(args.monitor) : undefined;
      const changedSettings = !!(args.runtime || args.llm || args.harness || args.monitoring);
      // Validate every section before writing; malformed monitor options must
      // not leave a partially applied runtime/model update.
      const extra = monitor ? { monitor: monitorConfigValues(monitor) } : {};
      if (changedSettings) {
        saveSettings(settings, extra);
        applySettings();
      } else updateGlobalConfig(extra);
      if (monitor) refreshMonitor();
      return result({ saved: publicSettings(savedSettings()), monitor: monitorConfig(), credentialsCleared, settingsHref: "/settings", message: "Settings saved and applied. Changes to model and agent settings take effect on subsequent turns." });
    } }),
  ];
}
