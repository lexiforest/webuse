import { For, Show, createSignal, onMount } from "solid-js";
import { Button } from "~/components/ui/button";
import { useI18n } from "~/lib/i18n/context";
import { memorySections, type MemoryNotes, type MemorySnapshot } from "~/lib/assistant-memory";

const labels = { preferences: "Preferences", expertise: "Crawling expertise", techniques: "Proven techniques" } as const;

export default function MemorySettings() {
  const { t } = useI18n();
  const [saved, setSaved] = createSignal<MemorySnapshot>();
  const [notes, setNotes] = createSignal<MemoryNotes>({ preferences: "", expertise: "", techniques: "" });
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const dirty = () => memorySections.some(key => notes()[key] !== saved()?.notes[key]);

  async function request(change?: object) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/memory", change ? {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
      } : {});
      if (response.status === 409) { setError(t("Memory changed. Refresh before saving.")); return; }
      if (!response.ok) throw new Error();
      const data: MemorySnapshot = await response.json();
      setSaved(data);
      setNotes(data.notes);
    } catch { setError(t("Could not access memory.")); }
    finally { setBusy(false); }
  }
  onMount(() => { void request(); });

  return <section class="mb-4 space-y-3 rounded-lg border border-border p-4 text-sm text-foreground" aria-labelledby="memory">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="memory" class="font-semibold">{t("Memory")}</h2>
      <Show when={saved()}>{state =>
        <label class="flex items-center gap-2">
          <input type="checkbox" checked={state().enabled} disabled={busy() || dirty()}
            onChange={event => {
              const enabled = event.currentTarget.checked;
              event.currentTarget.checked = state().enabled;
              void request({ enabled });
            }} />
          {t("Learn and use memory across chats")}
        </label>
      }</Show>
    </div>
    <p class="text-muted-foreground">{t("Webuse reviews new chats daily while idle and after context compaction. Ask Webuse to remember a preference right away. Turning memory off keeps your notes and stops learning and recall.")}</p>
    <Show when={saved()}>{state =>
      <details>
        <summary class="cursor-pointer font-medium">{t("Review and edit memory")}</summary>
        <p class="my-2 break-all font-mono text-xs text-muted-foreground">{state().directory}</p>
        <div class="grid gap-3 lg:grid-cols-3">
          <For each={memorySections}>{key =>
            <label class="grid gap-1">
              <span>{t(labels[key])}</span>
              <textarea class="min-h-32 w-full resize-y rounded-md border border-input bg-background p-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={busy()} value={notes()[key]}
                onInput={event => setNotes({ ...notes(), [key]: event.currentTarget.value })} />
              <span class="text-xs text-muted-foreground">{key}.md</span>
            </label>
          }</For>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" disabled={busy() || !dirty()} onClick={() => void request({ notes: notes(), revision: state().revision })}>{t("Save")}</Button>
          <Button type="button" variant="secondary" disabled={busy() || dirty() || !state().enabled || !state().pending || state().updating}
            onClick={() => void request({ summarize: true })}>{t("Summarize now")} ({state().pending})</Button>
          <Button type="button" variant="secondary" disabled={busy()}
            onClick={() => { if (!dirty() || window.confirm(t("Discard unsaved memory changes?"))) void request(); }}>{t("Refresh")}</Button>
          <Button type="button" variant="destructive" disabled={busy()}
            onClick={() => { if (window.confirm(t("Delete all memory and pending summaries? Chat history will be kept."))) void request({ clear: true, revision: state().revision }); }}>{t("Clear memory")}</Button>
          <Show when={dirty()}><span role="status">{t("Unsaved changes")}</span></Show>
        </div>
      </details>
    }</Show>
    <Show when={saved()?.failed}><p class="text-warning" role="status">{t("Summarization failed. Webuse will retry when idle.")}</p></Show>
    <Show when={error()}><p class="text-destructive" role="alert">{error()}</p>
      <Show when={!saved()}><Button type="button" variant="secondary" disabled={busy()} onClick={() => void request()}>{t("Refresh")}</Button></Show>
    </Show>
  </section>;
}
