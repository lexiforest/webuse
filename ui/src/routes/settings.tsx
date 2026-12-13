import { useI18n } from "~/lib/i18n/context";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { Show, createMemo, createSignal, onMount } from "solid-js";
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "~/components/ui/select";
import type { ModelStatus } from "~/components/ModelIndicator";
import { HarnessNotificationSettings } from "~/components/HarnessNotifications";
import MonitorControls from "~/components/MonitorControls";
import MemorySettings from "~/components/MemorySettings";
import TelemetrySettings from "~/components/TelemetrySettings";

import { Button } from "~/components/ui/button";

type SettingsValue = {
  runtime: {
    databasePath: string;
    concurrency: string;
  };
  llm: {
    apiKey: string;
    baseUrl: string;
    model: string;
    contextWindow?: string;
    maxOutputTokens?: string;
  };
  harness: { maxToolCalls: string; turnTimeoutSeconds: string; globalAgentsMd: string };
  monitoring: { prometheusUrl: string; source?: string };
};

const defaultSettings: SettingsValue = {
  runtime: {
    databasePath: "",
    concurrency: "",
  },
  llm: {
    apiKey: "",
    baseUrl: "",
    model: "",
  },
  harness: { maxToolCalls: "", turnTimeoutSeconds: "", globalAgentsMd: "" },
  monitoring: { prometheusUrl: "" },
};

async function readSettingsResponse(response: Response, action: "load" | "save") {
  const contentType = response.headers.get("content-type") ?? "";
  const body = await response.text();
  if (!response.ok) {
    let message = `Failed to ${action} settings (${response.status})`;
    if (contentType.includes("application/json")) {
      const payload = JSON.parse(body) as { error?: unknown };
      if (typeof payload.error === "string" && payload.error) message = payload.error;
    }
    throw new Error(message);
  }
  if (!contentType.includes("application/json")) {
    throw new Error(
      "Settings API returned HTML instead of JSON. Restart the Node UI server.",
    );
  }
  return JSON.parse(body) as {
    configPath: string;
    settings: SettingsValue;
    effectiveSettings: SettingsValue;
  };
}

export default function Settings() {
  const { t, locale } = useI18n();
  const [settings, setSettings] = createSignal<SettingsValue>(defaultSettings);
  const [effectiveSettings, setEffectiveSettings] = createSignal<SettingsValue>(defaultSettings);
  const [configPath, setConfigPath] = createSignal("~/.webuse/config.yaml");
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [saved, setSaved] = createSignal(false);
  const [testingMonitoring, setTestingMonitoring] = createSignal(false);
  const [monitoringStatus, setMonitoringStatus] = createSignal("");
  const testMonitoring = async () => {
    setTestingMonitoring(true); setMonitoringStatus("");
    try {
      const response = await fetch("/api/monitoring?connection=1");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Connection test failed.");
      setMonitoringStatus(data.message);
    } catch (error) { setMonitoringStatus(error instanceof Error ? error.message : String(error)); }
    finally { setTestingMonitoring(false); }
  };
  const [models, setModels] = createSignal<ModelStatus>();
  const modelOptions = createMemo(() => models()?.localModels.map(choice => ({
    ...choice, id: `${choice.baseUrl}#${choice.model}`, label: `${choice.provider} · ${choice.model}`,
  })) ?? []);
  const [discovering, setDiscovering] = createSignal(false);
  const discover = async () => {
    setDiscovering(true);
    try {
      const response = await fetch("/api/models?refresh=1");
      if (!response.ok) throw new Error("Could not discover models.");
      setModels(await response.json());
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setDiscovering(false); }
  };

  const updateRuntime = (patch: Partial<SettingsValue["runtime"]>) => {
    setSettings(current => ({ ...current, runtime: { ...current.runtime, ...patch } }));
  };
  const updateLlm = (patch: Partial<SettingsValue["llm"]>) => {
    setSettings(current => {
      const changedModel = (patch.model !== undefined && patch.model !== current.llm.model) || (patch.baseUrl !== undefined && patch.baseUrl !== current.llm.baseUrl);
      // An override belongs to this endpoint/model, never the next selection.
      const base = !current.llm.model && !current.llm.baseUrl && (patch.contextWindow || patch.maxOutputTokens) ? effectiveSettings().llm : current.llm;
      return { ...current, llm: { ...base, ...(changedModel ? { contextWindow: "", maxOutputTokens: "" } : {}), ...patch } };
    });
  };
  const updateHarness = (patch: Partial<SettingsValue["harness"]>) => {
    setSettings(current => ({ ...current, harness: { ...current.harness, ...patch } }));
  };

  const load = async () => {
    setError(undefined);
    try {
      const response = await fetch("/api/settings");
      const data = await readSettingsResponse(response, "load");
      setConfigPath(data.configPath);
      setSettings(data.settings);
      setEffectiveSettings(data.effectiveSettings);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    setSaved(false);

    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: settings() }),
      });
      const data = await readSettingsResponse(response, "save");
      setConfigPath(data.configPath);
      setSettings(data.settings);
      setEffectiveSettings(data.effectiveSettings);
      setSaved(true);
      setMonitoringStatus("");
      window.dispatchEvent(new Event("webuse:model-changed"));
      void discover();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  onMount(() => {
    void load();
    void discover();
  });

  return (
    <>
      <div class="mb-6">
        <h1 class="text-3xl font-bold text-foreground">{t("Settings")}</h1>
        <p class="mt-1 text-sm text-muted-foreground">{t("Runtime, monitoring, and model configuration")}</p>
        <p class="mt-2 text-xs text-muted-foreground"> {t("Configuration file:")} <span class="font-mono text-foreground">{configPath()}</span>
        </p>
      </div>

      <TelemetrySettings />
      <Show when={error()}>
        {message => (
          <div class="mb-4 rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {message()}
          </div>
        )}
      </Show>
      <Show when={saved()}>
        <div class="mb-4 rounded border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          {t("Saved in {{path}} and applied to the orchestrator.", { path: configPath() })}
        </div>
      </Show>

      <HarnessNotificationSettings />
      <MemorySettings />
      <MonitorControls />
      <form onSubmit={save}>
        <div class="space-y-4">
          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <div><h2 id="monitoring" class="font-semibold text-foreground">{t("Monitoring")}</h2><p class="mt-1 text-sm text-muted-foreground">{t("Prometheus time series for execution dashboards.")}</p></div>
            <div class="grid max-w-2xl gap-3">
              <TextField value={settings().monitoring.prometheusUrl} disabled={loading()} onChange={value => setSettings(current => ({ ...current, monitoring: { prometheusUrl: value } }))}>
                <TextFieldLabel>{t("Prometheus URL")}</TextFieldLabel><TextFieldInput placeholder="http://localhost:9090" />
                <span class="text-xs text-muted-foreground">{t("Effective:")} {effectiveSettings().monitoring.prometheusUrl || t("Not configured")} · {effectiveSettings().monitoring.source || "automatic"}</span>
              </TextField>
              <p class="text-xs text-muted-foreground">{t("Saved as monitoring.prometheus_url in the global YAML file. WEBUSE_PROMETHEUS_URL overrides this value. Webuse queries Prometheus from the server.")}</p>
              <div><Button type="button" variant="secondary" disabled={loading() || testingMonitoring()} onClick={() => void testMonitoring()}>{testingMonitoring() ? t("Testing…") : t("Test saved connection")}</Button></div>
              <Show when={monitoringStatus()}><p class="text-sm text-foreground" role="status">{monitoringStatus()}</p></Show>
            </div>
          </section>
          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <div>
              <h2 class="font-semibold text-foreground">{t("Runtime")}</h2>
              <p class="mt-1 text-sm text-muted-foreground">{t("Node orchestration and crawler process defaults.")}</p>
            </div>
            <div class="grid max-w-2xl gap-3">
              <TextField value={settings().runtime.databasePath} disabled onChange={value => updateRuntime({ databasePath: value })}>
                <TextFieldLabel>{t("Database path")}</TextFieldLabel>
                <TextFieldInput placeholder={t("Not set locally")} />
                <span class="text-xs text-muted-foreground"> {t("Fixed at server startup:")} {effectiveSettings().runtime.databasePath}
                </span>
              </TextField>
              <p class="text-xs text-muted-foreground">{t("Checkpoints and diagnostics are stored in each project's {{directory}} directory.", { directory: ".webuse/executions/<id>/" })}</p>
              <TextField value={settings().runtime.concurrency} disabled={loading()} onChange={value => updateRuntime({ concurrency: value })}>
                <TextFieldLabel>{t("Concurrency")}</TextFieldLabel>
                <TextFieldInput placeholder={t("Not set locally")} />
                <span class="text-xs text-muted-foreground"> {t("Effective:")} {effectiveSettings().runtime.concurrency}
                </span>
              </TextField>
            </div>
          </section>

          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <div>
              <h2 class="font-semibold text-foreground">Harness</h2>
              <p class="mt-1 text-sm text-muted-foreground">{t("Instructions and limits for every project. Changes apply to the next turn.")}</p>
            </div>
            <div class="grid max-w-2xl gap-3">
              <div class="flex flex-col gap-1.5">
                <label for="global-agents-md" class="text-sm font-medium text-muted-foreground">{t("Global agents.md")}</label>
                <textarea
                  id="global-agents-md"
                  class="min-h-40 w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  value={settings().harness.globalAgentsMd}
                  disabled={loading()}
                  onInput={event => updateHarness({ globalAgentsMd: event.currentTarget.value })}
                  placeholder={t("Write instructions for Harness to follow in every project.")}
                  aria-describedby="global-agents-md-help"
                />
                <p id="global-agents-md-help" class="text-xs text-muted-foreground">{t("Applies to new and existing projects. A project's root AGENTS.md adds project instructions and takes precedence where they conflict. Save & Apply to use these instructions on the next turn.")}</p>
              </div>
              <TextField value={settings().harness.maxToolCalls} disabled={loading()} onChange={value => updateHarness({ maxToolCalls: value })}>
                <TextFieldLabel>{t("Maximum tool calls per turn")}</TextFieldLabel>
                <TextFieldInput type="number" min="0" step="1" placeholder={t("Unlimited")} />
              </TextField>
              <TextField value={settings().harness.turnTimeoutSeconds} disabled={loading()} onChange={value => updateHarness({ turnTimeoutSeconds: value })}>
                <TextFieldLabel>{t("Turn time limit (seconds)")}</TextFieldLabel>
                <TextFieldInput type="number" min="0" max="2147483" step="1" placeholder={t("Unlimited")} />
              </TextField>
              <p class="text-xs text-muted-foreground">{t("Blank or 0 means unlimited. When a limit is reached, the current tool finishes before the assistant stops. Stop still cancels immediately. Individual tool timeouts remain in effect.")}</p>
            </div>
          </section>

          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <div>
              <h2 id="model" class="font-semibold text-foreground">{t("Model")}</h2>
              <p class="mt-1 text-sm text-muted-foreground">{t("OpenAI-compatible model access for extraction and code generation.")}</p>
            </div>
            <div class="grid max-w-2xl gap-3">
              <div class="flex flex-wrap items-center gap-2">
                <Button variant="secondary" type="button" disabled={discovering()} onClick={() => void discover()}>
                  {discovering() ? t("Discovering…") : t("Refresh local models")}
                </Button>
                <Button variant="secondary" type="button" onClick={() => updateLlm({ apiKey: "", baseUrl: "", model: "" })}>{t("Use automatic discovery")}</Button>
              </div>
              <p class="text-xs text-muted-foreground">{models()?.message} {t("Environment variables override saved model fields. Empty model settings discover LM Studio, Ollama, llama.cpp, vLLM, and LiteLLM on their standard ports. For custom endpoints or authentication, enter the Base URL, Model, and API key below. Save to apply your selection.")}</p>
              <Show when={models()?.localModels.length}>
                <Select
                  class="flex flex-col gap-1.5"
                  options={modelOptions()}
                  value={modelOptions().find(choice => choice.model === settings().llm.model && choice.baseUrl === settings().llm.baseUrl) ?? null}
                  optionValue="id"
                  optionTextValue="label"
                  placeholder={t("Choose a local model")}
                  onChange={choice => {
                    if (choice) updateLlm({ apiKey: "", baseUrl: choice.baseUrl, model: choice.model });
                  }}
                  itemComponent={props => <SelectItem item={props.item}>{props.item.rawValue.label}</SelectItem>}
                >
                  <SelectLabel>{t("Local models")}</SelectLabel>
                  <SelectTrigger><SelectValue<{ label: string }>>{state => state.selectedOption().label}</SelectValue></SelectTrigger>
                  <SelectContent />
                </Select>
              </Show>
              <TextField value={settings().llm.apiKey} disabled={loading()} onChange={value => updateLlm({ apiKey: value })}>
                <TextFieldLabel>{t("API key")}</TextFieldLabel>
                <TextFieldInput type="password" placeholder={t("Not set locally")} autocomplete="off" />
                <span class="text-xs text-muted-foreground"> {t("Effective:")} {effectiveSettings().llm.apiKey ? t("Configured") : t("Not configured")}
                </span>
              </TextField>
              <TextField value={settings().llm.baseUrl} disabled={loading()} onChange={value => updateLlm({ baseUrl: value })}>
                <TextFieldLabel>{t("Base URL")}</TextFieldLabel>
                <TextFieldInput placeholder={t("Not set locally")} />
                <span class="text-xs text-muted-foreground"> {t("Effective:")} {effectiveSettings().llm.baseUrl}
                </span>
              </TextField>
              <TextField value={settings().llm.model} disabled={loading()} onChange={value => updateLlm({ model: value })}>
                <TextFieldLabel>{t("Model")}</TextFieldLabel>
                <TextFieldInput placeholder={t("Not set locally")} />
                <span class="text-xs text-muted-foreground"> {t("Effective:")} {effectiveSettings().llm.model}
                </span>
              </TextField>
              <TextField value={settings().llm.contextWindow || ""} disabled={loading()} onChange={value => updateLlm({ contextWindow: value })}>
                <TextFieldLabel>{t("Context window (tokens)")}</TextFieldLabel>
                <TextFieldInput type="number" min="1" step="1" placeholder={t("Automatic")} />
                <span class="text-xs text-muted-foreground">{t("Active:")} {models()?.limits?.contextWindow?.toLocaleString(locale()) || t("Unknown — configure before using Harness")} · {models()?.limits?.contextSource || "unknown"}</span>
              </TextField>
              <TextField value={settings().llm.maxOutputTokens || ""} disabled={loading()} onChange={value => updateLlm({ maxOutputTokens: value })}>
                <TextFieldLabel>{t("Maximum output tokens")}</TextFieldLabel>
                <TextFieldInput type="number" min="1" step="1" placeholder={t("Automatic")} />
                <span class="text-xs text-muted-foreground">{t("Active ceiling:")} {models()?.limits?.maxOutputTokens?.toLocaleString(locale()) || t("Not reported")} · {models()?.limits?.outputSource || "unknown"}{t(". Response budget:")} {models()?.limits?.responseTokens?.toLocaleString(locale()) || t("Unknown")}.</span>
              </TextField>
              <p class="text-xs text-muted-foreground">{t("Blank limits use the serving endpoint, then the built-in catalog. Local models use their loaded context allocation. Overrides apply to the selected endpoint and model; changing either clears them. Save and refresh to see active limits.")}</p>
            </div>
          </section>

        </div>

        <div class="mt-6 flex justify-end">
          <Button variant="primary" type="submit" disabled={loading() || saving()}>
            {saving() ? t("Applying...") : t("Save & Apply")}
          </Button>
        </div>
      </form>
    </>
  );
}
