import { useI18n } from "~/lib/i18n/context";
import { Button } from "~/components/ui/button";
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";

type Config = { enabled: boolean; pollSeconds: number; debounceSeconds: number; staleMinutes: number; timeoutSeconds: number; maxToolCalls: number; maxTokens: number };
type Project = { id: number; name: string; running: number | null; due_at: number | null; retry_at: number | null; last_checked: number | null; last_error: string | null; follow_up_at: number | null; follow_up_after: number | null; follow_up_note: string };
type Status = { config: Config; projects: Project[] };

export default function MonitorControls() {
  const { t, locale } = useI18n();
  const [status, setStatus] = createSignal<Status>();
  const [projectId, setProjectId] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const selected = createMemo(() => status()?.projects.find(project => project.id === Number(projectId())));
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
  const action = (value: Record<string, unknown>) => void update("POST", { projectId: Number(projectId()), ...value });
  onMount(() => { void refresh(); const timer = setInterval(() => void refresh(), 5000); onCleanup(() => { clearInterval(timer); controller.abort(); }); });
  return <section aria-labelledby="monitoring-agent" class="mb-4 rounded-lg border border-border p-4 text-sm text-foreground">
    <h2 id="monitoring-agent" class="font-semibold text-foreground">{t("Monitoring agent")}</h2>
    <p class="mt-2" role="status">{status() ? status()!.config.enabled ? status()!.projects.some(project => project.running) ? t("Checking") : t("On") : t("Paused") : t("Loading…")}</p>
    <Show when={status()}>{data => <div class="mt-3 space-y-3">
      <p class="text-xs text-muted-foreground">{t("Webuse checks for changes to runs and schedules and posts advice in the workspace chat. Checks use your configured model. Monitoring settings apply immediately.")}</p>
      <div class="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={busy()} onClick={() => void update("PATCH", { enabled: !data().config.enabled })}>{data().config.enabled ? t("Pause monitoring") : t("Resume monitoring")}</Button>
        <select aria-label={t("Project to monitor")} class="min-w-0 rounded border border-input bg-background px-2 py-1 text-xs" value={projectId()} onChange={event => setProjectId(event.currentTarget.value)}>
          <option value="">{t("Choose a project")}</option><For each={data().projects}>{project => <option value={project.id}>{project.name}</option>}</For>
        </select>
        <Button variant="primary" disabled={busy() || !selected() || !data().config.enabled} onClick={() => action({ action: "now" })}>{t("Check now")}</Button>
        <Button variant="secondary" disabled={busy() || !selected() || !data().config.enabled} onClick={() => action({ action: "follow_up", minutes: 1440, afterNextRun: true, reason: t("Review the next execution and whether previous findings recovered.") })}>{t("Check after next run")}</Button>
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
        ] as const}>{field => <label class="text-xs">{field.label}<input class="mt-1 w-full rounded border border-input bg-background px-2 py-1" type="number" min={field.min} max={field.max} step="1" disabled={busy()} value={data().config[field.key]} onChange={event => void update("PATCH", { [field.key]: Number(event.currentTarget.value) })} /></label>}</For>
      </div>
    </div>}</Show>
    <Show when={error()}><p role="alert" class="mt-2 text-xs text-warning">{error()}</p></Show>
  </section>;
}
