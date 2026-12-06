import { Button } from "~/components/ui/button";
import { Show, createSignal, onMount } from "solid-js";

type Status = { consent: boolean | null; forcedOff: boolean; endpoint: string; enabled: boolean; payload: unknown; lastAttempt: unknown };
export default function TelemetrySettings() {
  const [status, setStatus] = createSignal<Status>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  async function load() {
    try {
      const response = await fetch("/api/telemetry");
      if (!response.ok) throw new Error();
      setStatus(await response.json());
    } catch { setError("Could not load telemetry settings."); }
  }
  async function choose(enabled: boolean) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/telemetry", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled }) });
      if (!response.ok) throw new Error();
      setStatus(await response.json());
      window.dispatchEvent(new Event("webuse-telemetry-change"));
    } catch { setError("Could not save telemetry settings."); }
    finally { setBusy(false); }
  }
  onMount(() => { void load(); });
  return <Show when={status()}>
    <section aria-label="Usage telemetry" class="mb-4 rounded-lg border border-gray-600 bg-gray-800 p-4 text-sm text-gray-300">
      <h2 class="mb-2 font-semibold text-white">Help improve Webuse</h2>
      <p>Usage telemetry is enabled by default and shares usage counts, coarse timings, and failure categories. No prompts, thinking, code, URLs, paths, scraped data, or persistent identifiers. You can disable it at any time.</p>
      <p class="mt-2">{status()?.forcedOff ? "Disabled by WEBUSE_TELEMETRY=0." : !status()?.endpoint ? "No receiving endpoint configured; nothing will be sent." : status()?.enabled ? "Usage telemetry is enabled." : "Usage telemetry is off."}</p>
      <div class="mt-3 flex gap-3">
        <Button variant="primary" type="button" disabled={busy() || status()?.forcedOff} onClick={() => void choose(true)}>Enable telemetry</Button>
        <Button variant="secondary" type="button" disabled={busy()} onClick={() => void choose(false)}>Disable telemetry</Button>
      </div>
      <Show when={error()}><p role="alert" class="mt-2 text-amber-300">{error()}</p></Show>
        <details class="mt-3"><summary>View telemetry payload</summary>
          <p class="my-2">Pending events and the last attempted batch from this server. Previewing does not send data.</p>
          <p class="my-2 break-all">Receiver: {status()?.endpoint || "not configured"}</p>
          <Button variant="secondary" type="button" onClick={() => void load()}>Refresh preview</Button>
          <pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify({ pending: status()?.payload, lastAttempt: status()?.lastAttempt }, null, 2)}</pre>
        </details>
    </section>
  </Show>;
}
