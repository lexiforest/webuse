import { useI18n } from "~/lib/i18n/context";
import { MarkdownTextArea, TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { Show, createMemo, createSignal, onMount } from "solid-js";
import { FiAlertTriangle } from "solid-icons/fi";
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "~/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/Tabs";
import { modelSelection, modelSource, modelVendors, vendorFor, vendorModelOptions, type ModelSource } from "~/lib/model-presets";
import type { ModelStatus } from "~/components/ModelIndicator";
import { HarnessNotificationSettings } from "~/components/HarnessNotifications";
import MonitorControls from "~/components/MonitorControls";
import MemorySettings, { createMemorySettings } from "~/components/MemorySettings";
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
    configDisplayPath: string;
    globalAgentsDisplayPath: string;
    settings: SettingsValue;
    effectiveSettings: SettingsValue;
  };
}

export default function Settings() {
  const { t, locale } = useI18n();
  const [settings, setSettings] = createSignal<SettingsValue>(defaultSettings);
  const [effectiveSettings, setEffectiveSettings] = createSignal<SettingsValue>(defaultSettings);
  const EffectiveValue = (props: { value: string; active: string; source?: string }) => (
    <Show when={props.active && props.active !== props.value}>
      <span class="break-words text-xs text-muted-foreground">
        {t("Effective:")} {props.active}{props.source && ` · ${props.source}`}
      </span>
    </Show>
  );
  const [configPath, setConfigPath] = createSignal("~/.webuse/config.yaml");
  const [agentsPath, setAgentsPath] = createSignal("~/.webuse/AGENTS.md");
  const memory = createMemorySettings();
  const [baseline, setBaseline] = createSignal<SettingsValue>();
  const memoryOnly = () => memory.dirty() && settings() === baseline();
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [saved, setSaved] = createSignal(false);
  const [testingMonitoring, setTestingMonitoring] = createSignal(false);
  const [monitoringStatus, setMonitoringStatus] = createSignal<{ connected: boolean; message: string }>();
  const testMonitoring = async () => {
    setTestingMonitoring(true);
    setMonitoringStatus(undefined);
    try {
      const response = await fetch("/api/monitoring?connection=1");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Connection test failed.");
      setMonitoringStatus({ connected: data.connected === true, message: data.message });
    } catch (error) {
      setMonitoringStatus({ connected: false, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setTestingMonitoring(false);
    }
  };
  const [models, setModels] = createSignal<ModelStatus>();
  const modelOptions = createMemo(() => models()?.localModels.map(choice => ({
    ...choice, id: `${choice.baseUrl}#${choice.model}`, label: `${choice.provider} · ${choice.model}`,
  })) ?? []);
  const [discovering, setDiscovering] = createSignal(false);
  const [selectedSource, setSelectedSource] = createSignal<ModelSource>();
  const source = () => selectedSource() ?? modelSource(settings().llm, modelOptions());
  const activeVendor = createMemo(() => vendorFor(settings().llm));
  const vendorModels = createMemo(() => {
    const llm = settings().llm;
    return vendorModelOptions(llm, llm.apiKey === effectiveSettings().llm.apiKey ? models() : undefined, models()?.vendorModels);
  });
  // Keep unsaved edits separate while browsing tabs. Only the active choice is saved.
  let drafts: Partial<Record<ModelSource, SettingsValue["llm"]>> = {};
  const selectSource = (next: ModelSource) => {
    if (source() === next) return;
    drafts[source()] = settings().llm;
    const llm = drafts[next] ?? (next === "Vendors" ? modelSelection(modelVendors[0]) : defaultSettings.llm);
    setSelectedSource(next);
    setSettings(current => ({ ...current, llm }));
    setSaved(false);
  };
  const discover = async () => {
    setDiscovering(true);
    try {
      const response = await fetch("/api/models?refresh=1&catalog=1");
      if (!response.ok) throw new Error("Could not discover models.");
      setModels(await response.json());
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setDiscovering(false); }
  };

  const updateRuntime = (patch: Partial<SettingsValue["runtime"]>) => {
    setSettings(current => ({ ...current, runtime: { ...current.runtime, ...patch } }));
  };
  const updateLlm = (patch: Partial<SettingsValue["llm"]>) => {
    setSaved(false);
    setSelectedSource(source());
    setSettings(current => {
      const changedEndpoint = patch.baseUrl !== undefined && patch.baseUrl !== current.llm.baseUrl;
      const changedModel = changedEndpoint || (patch.model !== undefined && patch.model !== current.llm.model);
      // An override belongs to this endpoint/model, never the next selection.
      const local = modelOptions()[0];
      const base = source() === "Local" && local && !current.llm.model && (patch.contextWindow || patch.maxOutputTokens)
        ? { ...current.llm, baseUrl: local.baseUrl, model: local.model } : current.llm;
      return { ...current, llm: { ...base, ...(changedEndpoint ? { apiKey: "" } : {}),
        ...(changedModel ? { contextWindow: "", maxOutputTokens: "" } : {}), ...patch } };
    });
  };
  const updateHarness = (patch: Partial<SettingsValue["harness"]>) => {
    setSettings(current => ({ ...current, harness: { ...current.harness, ...patch } }));
  };

  const acceptSettings = (data: Awaited<ReturnType<typeof readSettingsResponse>>) => {
    setConfigPath(data.configDisplayPath);
    setAgentsPath(data.globalAgentsDisplayPath);
    setBaseline(data.settings);
    setSettings(data.settings);
    setEffectiveSettings(data.effectiveSettings);
  };
  const load = async () => {
    setError(undefined);
    try {
      const response = await fetch("/api/settings");
      acceptSettings(await readSettingsResponse(response, "load"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving() || loading() || memory.busy()) return;
    setSaving(true);
    setError(undefined);
    setSaved(false);

    let applied = false;
    try {
      if (!memoryOnly()) {
        const response = await fetch("/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ settings: settings(), previousInstructions: baseline()?.harness.globalAgentsMd }),
        });
        acceptSettings(await readSettingsResponse(response, "save"));
        applied = true;
        drafts = {};
        setMonitoringStatus(undefined);
        window.dispatchEvent(new Event("webuse:model-changed"));
        void discover();
      }
      await memory.save();
      setSaved(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save settings";
      setError(applied ? t("Settings applied, but memory was not saved. {{message}}", { message }) : message);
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
        <p class="mt-2 text-xs text-muted-foreground"> {t("Configuration file:")} <span class="font-mono text-foreground">{configPath()}</span>
        </p>
      </div>

      <form id="settings-form" class="mb-6" inert={saving()} onSubmit={save} onInput={() => setSaved(false)}>
        <div class="space-y-4">
          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <h2 id="model" class="font-semibold text-foreground">{t("Model")}</h2>
            <div class="grid max-w-2xl gap-3">
              <Tabs value={source()} onChange={value => selectSource(value as ModelSource)} activationMode="manual">
                <TabsList aria-label={t("Model source")}>
                  <TabsTrigger value="Local" disabled={loading()}>{t("Local")}</TabsTrigger>
                  <TabsTrigger value="Vendors" disabled={loading()}>{t("Vendors")}</TabsTrigger>
                  <TabsTrigger value="Custom" disabled={loading()}>{t("Custom")}</TabsTrigger>
                </TabsList>
                <TabsContent value="Local" class="grid gap-3">
                  <Show when={models()?.localModels.length}>
                    <Select
                      class="flex flex-col gap-1.5"
                      options={modelOptions()}
                      value={modelOptions().find(choice => choice.model === settings().llm.model && choice.baseUrl === settings().llm.baseUrl) ?? null}
                      optionValue="id"
                      optionTextValue="label"
                      placeholder={t("Choose a local model")}
                      onChange={choice => {
                        if (choice) updateLlm(modelSelection(choice));
                      }}
                      itemComponent={props => <SelectItem item={props.item}>{props.item.rawValue.label}</SelectItem>}
                    >
                      <SelectLabel>{t("Local models")}</SelectLabel>
                      <SelectTrigger><SelectValue<{ label: string }>>{state => state.selectedOption().label}</SelectValue></SelectTrigger>
                      <SelectContent />
                    </Select>
                  </Show>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" type="button" disabled={discovering()} onClick={() => void discover()}>
                      {discovering() ? t("Discovering…") : t("Refresh local models")}
                    </Button>
                    <Button variant="secondary" type="button" onClick={() => updateLlm(modelSelection(defaultSettings.llm))}>{t("Use automatic discovery")}</Button>
                  </div>
                  <p class="text-xs text-muted-foreground">{t("Automatic discovery checks LM Studio, Ollama, llama.cpp, vLLM, and LiteLLM.")}</p>
                </TabsContent>
                <TabsContent value="Vendors" class="grid gap-3">
                  <Select
                    class="flex flex-col gap-1.5"
                    options={modelVendors}
                    value={activeVendor() ?? null}
                    optionValue="name"
                    optionTextValue="name"
                    onChange={vendor => {
                      if (vendor && vendor !== activeVendor()) updateLlm(modelSelection(vendor));
                    }}
                    itemComponent={props => <SelectItem item={props.item}>{props.item.rawValue.name}</SelectItem>}
                  >
                    <SelectLabel>{t("Vendor")}</SelectLabel>
                    <SelectTrigger><SelectValue<{ name: string }>>{state => state.selectedOption().name}</SelectValue></SelectTrigger>
                    <SelectContent />
                  </Select>
                  <Select
                    class="flex flex-col gap-1.5"
                    options={vendorModels()}
                    value={settings().llm.model}
                    onChange={model => {
                      if (model && model !== settings().llm.model) updateLlm({ model });
                    }}
                    itemComponent={props => <SelectItem item={props.item}>{props.item.rawValue}</SelectItem>}
                  >
                    <SelectLabel>{t("Model")}</SelectLabel>
                    <SelectTrigger><SelectValue<string>>{state => state.selectedOption()}</SelectValue></SelectTrigger>
                    <SelectContent />
                  </Select>
                  <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span class="break-all">{settings().llm.baseUrl}</span>
                    <Show when={settings().llm.apiKey && settings().llm.apiKey === effectiveSettings().llm.apiKey && activeVendor()?.baseUrl === models()?.baseUrl}>
                      <Button type="button" variant="secondary" disabled={discovering()} onClick={() => void discover()}>
                        {discovering() ? t("Discovering…") : t("Refresh")}
                      </Button>
                    </Show>
                  </div>
                </TabsContent>
                <TabsContent value="Custom" class="grid gap-3">
                  <TextField value={settings().llm.baseUrl} disabled={loading()} onChange={value => updateLlm({ baseUrl: value })}>
                    <TextFieldLabel>{t("Base URL")}</TextFieldLabel>
                    <TextFieldInput placeholder={t("Not set locally")} />
                    <EffectiveValue value={settings().llm.baseUrl} active={effectiveSettings().llm.baseUrl} />
                  </TextField>
                  <TextField value={settings().llm.model} disabled={loading()} onChange={value => updateLlm({ model: value })}>
                    <TextFieldLabel>{t("Model")}</TextFieldLabel>
                    <TextFieldInput placeholder={t("Not set locally")} />
                    <EffectiveValue value={settings().llm.model} active={effectiveSettings().llm.model} />
                  </TextField>
                </TabsContent>
              </Tabs>
              <Show when={source() !== "Local"}>
                <TextField value={settings().llm.apiKey} required={source() === "Vendors"} disabled={loading()} onChange={value => updateLlm({ apiKey: value })}>
                  <TextFieldLabel>{t("API key")}</TextFieldLabel>
                  <TextFieldInput type="password" placeholder={t("Not set locally")} autocomplete="off" required={source() === "Vendors"} pattern={source() === "Vendors" ? ".*\\S.*" : undefined} />
                  <Show when={effectiveSettings().llm.apiKey && effectiveSettings().llm.apiKey !== settings().llm.apiKey}>
                    <span class="text-xs text-muted-foreground">{t("Effective:")} {t("Configured")}</span>
                  </Show>
                </TextField>
              </Show>
              <details>
                <summary class="cursor-pointer text-sm font-medium text-muted-foreground">{t("Token limits")}</summary>
                <div class="mt-3 grid gap-3">
                  <TextField value={settings().llm.contextWindow || ""} disabled={loading()} onChange={value => updateLlm({ contextWindow: value })}>
                    <TextFieldLabel>{t("Context window (tokens)")}</TextFieldLabel>
                    <TextFieldInput type="number" min="1" step="1" placeholder={t("Automatic")} />
                    <span class="text-xs text-muted-foreground">{t("Active:")} {models()?.limits?.contextWindow?.toLocaleString(locale()) || t("Unknown — configure before using the agent")} · {models()?.limits?.contextSource || "unknown"}</span>
                  </TextField>
                  <TextField value={settings().llm.maxOutputTokens || ""} disabled={loading()} onChange={value => updateLlm({ maxOutputTokens: value })}>
                    <TextFieldLabel>{t("Maximum output tokens")}</TextFieldLabel>
                    <TextFieldInput type="number" min="1" step="1" placeholder={t("Automatic")} />
                    <span class="text-xs text-muted-foreground">{t("Active ceiling:")} {models()?.limits?.maxOutputTokens?.toLocaleString(locale()) || t("Not reported")} · {models()?.limits?.outputSource || "unknown"}{t(". Response budget:")} {models()?.limits?.responseTokens?.toLocaleString(locale()) || t("Unknown")}.</span>
                  </TextField>
                  <p class="text-xs text-muted-foreground">{t("Blank limits use the serving endpoint, then the built-in catalog. Local models use their loaded context allocation. Overrides apply to the selected endpoint and model; changing either clears them. Save and refresh to see active limits.")}</p>
                </div>
              </details>
              <p class="text-xs text-muted-foreground">{t("Environment variables override saved model fields.")}</p>
              <Show when={source() !== "Custom"}>
                <EffectiveValue value={settings().llm.model} active={effectiveSettings().llm.model} />
              </Show>
              <Show when={models()?.message}>{message =>
                <p class="break-words text-xs text-muted-foreground">{message()}</p>
              }</Show>
            </div>
          </section>

          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <h2 id="monitoring" class="font-semibold text-foreground">{t("Monitoring")}</h2>
            <div class="grid max-w-2xl gap-3">
              <TextField value={settings().monitoring.prometheusUrl} disabled={loading()} onChange={value => setSettings(current => ({ ...current, monitoring: { prometheusUrl: value } }))}>
                <TextFieldLabel>{t("Prometheus URL")}</TextFieldLabel><TextFieldInput placeholder="http://localhost:9090" />
                <EffectiveValue value={settings().monitoring.prometheusUrl} active={effectiveSettings().monitoring.prometheusUrl} source={effectiveSettings().monitoring.source} />
              </TextField>
              <p class="text-xs text-muted-foreground">{t("Saved as monitoring.prometheus_url in the global YAML file. WEBUSE_PROMETHEUS_URL overrides this value. Webuse queries Prometheus from the server.")}</p>
              <div><Button type="button" variant="secondary" disabled={loading() || testingMonitoring()} onClick={() => void testMonitoring()}>{testingMonitoring() ? t("Testing…") : t("Test saved connection")}</Button></div>
              <Show when={monitoringStatus()}>{status =>
                <p role={status().connected ? "status" : "alert"} class="flex items-start gap-2 text-sm" classList={{ "text-warning": !status().connected }}>
                  <Show when={!status().connected}><FiAlertTriangle size={16} class="mt-0.5 shrink-0" aria-hidden="true" /></Show>
                  <span class="min-w-0 wrap-anywhere">{status().message}</span>
                </p>
              }</Show>
            </div>
          </section>
          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <h2 class="font-semibold text-foreground">{t("Runtime")}</h2>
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
                <EffectiveValue value={settings().runtime.concurrency} active={effectiveSettings().runtime.concurrency} />
              </TextField>
            </div>
          </section>

          <section class="space-y-4 rounded-lg border border-border p-4 text-sm text-foreground">
            <h2 class="font-semibold text-foreground">{t("Agent")}</h2>
            <div class="grid max-w-2xl gap-3">
              <TextField value={settings().harness.globalAgentsMd} disabled={loading()} onChange={value => updateHarness({ globalAgentsMd: value })}>
                <TextFieldLabel>{t("Global agents.md")}</TextFieldLabel>
                <MarkdownTextArea
                  id="global-agents-md"
                  placeholder={t("Write instructions for the agent to follow in every project.")}
                  aria-describedby="global-agents-md-help"
                />
                <p id="global-agents-md-help" class="text-xs text-muted-foreground"><code>{agentsPath()}</code> — {t("Applies to new and existing projects. A project's root AGENTS.md adds project instructions and takes precedence where they conflict. Save & Apply to use these instructions on the next turn.")}</p>
              </TextField>
              <TextField value={settings().harness.maxToolCalls} disabled={loading()} onChange={value => updateHarness({ maxToolCalls: value })}>
                <TextFieldLabel>{t("Maximum tool calls per turn")}</TextFieldLabel>
                <TextFieldInput type="number" min="0" step="1" placeholder={t("Unlimited")} />
              </TextField>
              <TextField value={settings().harness.turnTimeoutSeconds} disabled={loading()} onChange={value => updateHarness({ turnTimeoutSeconds: value })}>
                <TextFieldLabel>{t("Turn time limit (seconds)")}</TextFieldLabel>
                <TextFieldInput type="number" min="0" max="2147483" step="1" placeholder={t("Unlimited")} />
              </TextField>
              <p class="text-xs text-muted-foreground">{t("Blank or 0 means unlimited. When a limit is reached, the current tool finishes before the agent stops. Stop still cancels immediately. Individual tool timeouts remain in effect.")}</p>
            </div>
          </section>
        </div>
      </form>
      <TelemetrySettings />
      <HarnessNotificationSettings />
      <MemorySettings memory={memory} saving={saving()} />
      <MonitorControls />
      <footer class="sticky bottom-0 z-20 -mx-3 flex shrink-0 items-center justify-end gap-3 border-t border-border bg-background px-3 py-2">
        <Show when={error()}>
          <p role="alert" class="mr-auto max-h-24 min-w-0 overflow-auto wrap-anywhere text-sm text-destructive">{error()}</p>
        </Show>
        <Show when={saved() && !error() && !memory.dirty()}>
          <p role="status" class="mr-auto max-h-24 min-w-0 overflow-auto wrap-anywhere text-sm text-success">
            {t("Changes saved.")}
          </p>
        </Show>
        <Button variant="primary" type="submit" form="settings-form" formNoValidate={memoryOnly()} class="shrink-0" disabled={loading() || saving() || memory.busy()}>
          {saving() ? t("Applying...") : t("Save & Apply")}
        </Button>
      </footer>
    </>
  );
}
