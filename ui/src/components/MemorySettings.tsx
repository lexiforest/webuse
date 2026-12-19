import { For, Show, createSignal, onSettled } from "solid-js";
import { Button } from "../../shared/components/ui/button";
import { SettingsCheckbox } from "../../shared/components/ui/SettingsCheckbox";
import { MarkdownTextArea, TextField, TextFieldLabel } from "../../shared/components/ui/text-field";
import { useI18n } from "../../shared/lib/i18n/context";
import { memorySections, type MemoryNotes, type MemorySnapshot } from "~/lib/assistant-memory";

const fields = {
  preferences: { label: "Preferences", description: "Your preferred tools, output formats, and workflows." },
  expertise: { label: "User expertise", description: "Skills you already have, so the agent can tailor its explanations." },
  techniques: { label: "Proven techniques", description: "Methods that worked in past crawls and may be useful again." },
} as const;

export function createMemorySettings() {
  const { t } = useI18n();
  const [saved, setSaved] = createSignal<MemorySnapshot>();
  const [notes, setNotes] = createSignal<MemoryNotes>({ preferences: "", expertise: "", techniques: "" });
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const dirty = () => !!saved() && memorySections.some(key => notes()[key] !== saved()?.notes[key]);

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
  onSettled(() => { void request(); });

  async function save() {
    const snapshot = saved();
    if (!snapshot || !dirty()) return;
    await request({ notes: notes(), revision: snapshot.revision });
    if (error()) throw new Error(error());
  }
  return { saved, notes, setNotes, busy, error, dirty, request, save };
}

export default function MemorySettings(props: { memory: ReturnType<typeof createMemorySettings>; saving: boolean }) {
  const { t } = useI18n();
  const { saved, notes, setNotes, error, dirty, request } = props.memory;
  const busy = () => props.saving || props.memory.busy();

  return <section class="mb-4 space-y-3 rounded-lg border border-border p-4 text-sm text-foreground" aria-labelledby="memory">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="memory" class="font-semibold">{t("Memory")}</h2>
      <Show when={saved()}>{state =>
        <SettingsCheckbox label={t("Learn and use memory across chats")} checked={state().enabled} disabled={busy() || dirty()}
          onChange={enabled => void request({ enabled })} />
      }</Show>
    </div>
    <p class="text-muted-foreground">{t("Webuse reviews new chats daily while idle and after context compaction. Ask Webuse to remember a preference right away. Turning memory off keeps your notes and stops learning and recall.")}</p>
    <Show when={saved()}>{state =>
      <details>
        <summary class="cursor-pointer font-medium">{t("Review and edit memory")}</summary>
        <p class="my-2 break-all font-mono text-xs text-muted-foreground">{state().directory}</p>
        <div class="grid grid-cols-1 gap-3">
          <For each={memorySections}>{key =>
            <TextField disabled={busy()} value={notes()[key]} onChange={value => setNotes({ ...notes(), [key]: value })}>
              <TextFieldLabel>{t(fields[key].label)}</TextFieldLabel>
              <MarkdownTextArea aria-describedby={`memory-${key}-help`} />
              <span id={`memory-${key}-help`} class="max-w-2xl text-xs text-muted-foreground">
                <code>{key}.md</code> — {t(fields[key].description)}
              </span>
            </TextField>
          }</For>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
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
