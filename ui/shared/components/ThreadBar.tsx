import { useWorkspaceNavigate, useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { Show, createSignal, onCleanup } from "solid-js";
import { FiEdit3, FiPlus, FiTrash2 } from "solid-icons/fi";
import { Button } from "./ui/button";
import { TextField, TextFieldInput } from "./ui/text-field";

export default function ThreadBar(props: { projectId: number; sessionId: number; title: string; running: boolean; disabled?: boolean; onTitle: (title: string) => void }) {
  const { client } = useWebuse();
  const { t } = useI18n();
  const navigate = useWorkspaceNavigate();
  const [editing, setEditing] = createSignal(false);
  const [title, setTitle] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let disposed = false;
  onCleanup(() => { disposed = true; });
  async function action(kind: "create" | "rename" | "delete") {
    if (busy() || props.disabled) return;
    if (kind === "delete" && !window.confirm(t("Delete this thread and its messages? Project files and executions will remain."))) return;
    setBusy(true); setError(undefined);
    try {
      const response = await client.request(kind === "delete" ? `assistant-threads?project_id=${props.projectId}&session_id=${props.sessionId}` : "assistant-threads", {
        method: kind === "create" ? "POST" : kind === "rename" ? "PATCH" : "DELETE",
        headers: { "Content-Type": "application/json" },
        ...(kind !== "delete" ? { body: JSON.stringify({ projectId: props.projectId, sessionId: props.sessionId, ...(kind === "rename" ? { title: title().trim() } : {}) }) } : {}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update thread.");
      window.dispatchEvent(new Event("webuse:projects-changed"));
      if (disposed) return;
      if (kind === "rename") { props.onTitle(data.thread.title); setEditing(false); }
      else navigate(kind === "create" ? `/projects/${props.projectId}/threads/${data.thread.id}` : `/projects/${props.projectId}`);
    } catch (err) { if (!disposed) setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }
  return <div class="relative z-10 mb-2 shrink-0 rounded-lg border border-border bg-card px-3 text-xs text-muted-foreground">
    <div class="flex flex-wrap items-center gap-1">
      <Show when={editing()} fallback={<>
        <span class="min-w-0 flex-1 truncate font-medium text-foreground" title={props.title}>{props.title}</span>
        <Button class="border-0" type="button" variant="secondary" size="icon" aria-label={t("Rename thread")} disabled={busy() || props.disabled} onClick={() => { setTitle(props.title); setEditing(true); }}><FiEdit3 size={13} /></Button>
      </>}>
        <TextField class="flex-1" value={title()} onChange={setTitle}>
          <TextFieldInput aria-label={t("Thread title")} maxlength={120} onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); void action("rename"); }
            if (e.key === "Escape") setEditing(false);
          }} />
        </TextField>
        <Button class="border-0" type="button" variant="primary" disabled={busy() || !title().trim()} onClick={() => void action("rename")}>{t("Save")}</Button>
        <Button class="border-0" type="button" variant="secondary" onClick={() => setEditing(false)}>{t("Cancel")}</Button>
      </Show>
      <Button class="border-0" type="button" variant="secondary" aria-label={t("New thread")} disabled={busy() || props.disabled} onClick={() => void action("create")}><FiPlus size={13} />{t("New thread")}</Button>
      <Button class="border-0" type="button" variant="destructive" size="icon" aria-label={t("Delete thread")} disabled={busy() || props.disabled || props.running} onClick={() => void action("delete")}><FiTrash2 size={13} /></Button>
    </div>
    <Show when={error()}><div role="alert" class="mt-1 text-warning">{error()}</div></Show>
  </div>;
}
