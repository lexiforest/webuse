import { SelectField } from "../../shared/components/ui/select";
import { SettingsCheckbox } from "../../shared/components/ui/SettingsCheckbox";
import { TextField, TextFieldInput, TextFieldLabel } from "../../shared/components/ui/text-field";
import { useI18n } from "../../shared/lib/i18n/context";
import { Button } from "../../shared/components/ui/button";
import { For, Show, createMemo, createSignal, onSettled } from "solid-js";

type Config = { enabled: boolean; pollSeconds: number; debounceSeconds: number; staleMinutes: number; timeoutSeconds: number; maxToolCalls: number; maxTokens: number };
type Project = { id: number; name: string; running: number | null; due_at: number | null; retry_at: number | null; last_checked: number | null; last_error: string | null; follow_up_at: number | null; follow_up_after: number | null; follow_up_note: string };
type Status = { config: Config; projects: Project[] };

export default function MonitorControls() {
  const { t, locale } = useI18n();
  const [status, setStatus] = createSignal<Status>();
  const [projectId, setProjectId] = createSignal(0);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const selected = createMemo(() => status()?.projects.find(project => project.id === projectId()));
  const controller = new AbortController();
  let reading = false, revision = 0;
  async function refresh() {
    if (reading || busy()) return;
    reading = true; const current = revision;
    try {
      const response = await fetch("/api/monitor", { signal: controller.signal });
      if (!response.ok) throw new Error("Could not load monitor status.");
      const value = await response.json(); if (current === revision) setStatus(value);
    } catch (cause) { if (!controller.signal.aborted) setError(String(cause)); }
    finally { reading = false; }
  }
  async function update(method: string, value: unknown) {
    if (busy()) return;
    revision++; setBusy(true); setError("");
    try {
      const response = await fetch("/api/monitor", { method, signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not update monitoring.");
      setStatus(data);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  const action = (value: Record<string, unknown>) => void update("POST", { projectId: projectId(), ...value });
  onSettled(() => { void refresh(); const timer = setInterval(() => void refresh(), 5000); return () => { clearInterval(timer); controller.abort(); }; });
  return <section aria-labelledby="monitoring-agent" class="mb-4 rounded-lg border border-border p-4 text-sm text-foreground">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="monitoring-agent" class="font-semibold">{t("Monitoring agent")}</h2>
      <Show when={status()} fallback={<span role="status">{t("Loading…")}</span>}>{data =>
        <SettingsCheckbox label={t("Enable monitoring")} checked={data().config.enabled} disabled={busy()}
          onChange={enabled => void update("PATCH", { enabled })} />
      }</Show>
    </div>
    <Show when={status()}>{data => <div class="mt-3 space-y-3">
      <p class="text-xs text-muted-foreground">{t("Webuse checks for changes to runs and schedules and posts advice in the workspace chat. Checks use your configured model. Monitoring settings apply immediately.")}</p>
      <div class="flex flex-wrap items-center gap-2">
        <SelectField class="max-w-full sm:max-w-xs" labelClass="sr-only" label={t("Project to monitor")}
          value={projectId()} onChange={setProjectId}
          options={[{ value: 0, label: t("Choose a project") }, ...data().projects.map(project => ({ value: project.id, label: project.name }))]} />
        <Button variant="primary" disabled={busy() || !selected() || !data().config.enabled} onClick={() => action({ action: "now" })}>{t("Check now")}</Button>
        <Button variant="secondary" disabled={busy() || !selected() || !data().config.enabled} onClick={() => action({ action: "follow_up", minutes: 1440, afterNextRun: true, reason: t("Review the next execution and whether previous findings recovered.") })}>{t("Check after next run")}</Button>
        <Show when={data().config.enabled && data().projects.some(project => project.running)}>
          <span role="status" class="text-xs text-muted-foreground">{t("Checking")}</span>
        </Show>
      </div>
      <Show when={selected()}>{project => <div class="space-y-1 text-xs">
        <p>{project().running ? t("Investigating…") : project().due_at !== null ? t("Check queued") : project().last_checked ? t("Last checked {{time}}", { time: new Date(project().last_checked!).toLocaleString(locale()) }) : t("No completed check yet")}</p>
        <Show when={project().last_error}><p class="text-warning">{project().last_error} {project().retry_at ? t("Next attempt after {{time}}.", { time: new Date(project().retry_at!).toLocaleTimeString(locale()) }) : ""}</p></Show>
        <Show when={project().follow_up_at}><p>{t(project().follow_up_after !== null ? "Follow-up after the next new run finishes, or by {{time}}." : "Follow-up at {{time}}.", { time: new Date(project().follow_up_at!).toLocaleString(locale()) })} <Button variant="secondary" disabled={busy()} onClick={() => action({ action: "cancel_follow_up" })}>{t("Cancel follow-up")}</Button></p></Show>
      </div>}</Show>
      <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
        <For each={[
          { key: "pollSeconds", label: t("Sweep interval (seconds)"), min: 10, max: 3600 },
          { key: "staleMinutes", label: t("Inactivity threshold (minutes)"), min: 1, max: 1440 },
          { key: "timeoutSeconds", label: t("Check time limit (seconds)"), min: 10, max: 300 },
          { key: "maxTokens", label: t("Check token budget"), min: 4096, max: 200000 },
        ] as const}>{field => (
          <TextField disabled={busy()}>
            <TextFieldLabel class="text-xs">{field.label}</TextFieldLabel>
            <TextFieldInput type="number" min={field.min} max={field.max} step="1" value={String(data().config[field.key])}
              onChange={event => void update("PATCH", { [field.key]: Number(event.currentTarget.value) })} />
          </TextField>
        )}</For>
      </div>
    </div>}</Show>
    <Show when={error()}><p role="alert" class="mt-2 text-xs text-warning">{error()}</p></Show>
  </section>;
}
