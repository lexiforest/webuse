import { useI18n } from "../../shared/lib/i18n/context";
import { Button } from "../../shared/components/ui/button";
import { SettingsCheckbox } from "../../shared/components/ui/SettingsCheckbox";
import { Show, createSignal, onSettled } from "solid-js";

type Status = { consent: boolean | null; forcedOff: boolean; endpoint: string; payload: unknown; lastAttempt: unknown };
export default function TelemetrySettings() {
  const { t } = useI18n();
  const [status, setStatus] = createSignal<Status>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  // The saved preference still applies when no receiver is configured.
  const checked = () => !status()?.forcedOff && status()?.consent !== false;

  async function request(enabled?: boolean) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/telemetry", enabled === undefined ? {} : {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error();
      setStatus(await response.json());
      if (enabled !== undefined) window.dispatchEvent(new Event("webuse-telemetry-change"));
    } catch {
      setError(enabled === undefined ? "Could not load telemetry settings." : "Could not save telemetry settings.");
    } finally { setBusy(false); }
  }
  onSettled(() => { void request(); });
  return <Show when={status()}>
    <section aria-label={t("Usage telemetry")} class="mb-4 space-y-3 rounded-lg border border-border p-4 text-sm text-foreground">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">{t("Help improve Webuse")}</h2>
        <SettingsCheckbox label={t("Enable telemetry")} checked={checked()} disabled={busy() || status()?.forcedOff}
          onChange={enabled => void request(enabled)} />
      </div>
      <p class="text-muted-foreground">{t("Usage telemetry is enabled by default and shares usage counts, coarse timings, and failure categories. No prompts, thinking, code, URLs, paths, scraped data, or persistent identifiers. You can disable it at any time.")}</p>
      <Show when={status()?.forcedOff || !status()?.endpoint}>
        <p class="text-muted-foreground">{status()?.forcedOff ? t("Disabled by WEBUSE_TELEMETRY=0.") : t("No receiving endpoint configured; nothing will be sent.")}</p>
      </Show>
      <Show when={error()}><p role="alert" class="text-warning">{error()}</p></Show>
      <details>
        <summary class="cursor-pointer font-medium">{t("View telemetry payload")}</summary>
        <p class="my-2">{t("Pending events and the last attempted batch from this server. Previewing does not send data.")}</p>
        <p class="my-2 break-all">Receiver: {status()?.endpoint || "not configured"}</p>
        <Button variant="secondary" type="button" disabled={busy()} onClick={() => void request()}>{t("Refresh preview")}</Button>
        <pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify({ pending: status()?.payload, lastAttempt: status()?.lastAttempt }, null, 2)}</pre>
      </details>
    </section>
  </Show>;
}
