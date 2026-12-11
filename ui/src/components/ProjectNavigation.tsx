import { useI18n } from "~/lib/i18n/context";
import { A, useLocation, useNavigate } from "@solidjs/router";
import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { FiChevronDown, FiChevronRight, FiPlus } from "solid-icons/fi";

type Thread = { id: number; title: string; running: boolean; queued: boolean };
export default function ProjectNavigation(props: { project: { id: number; name: string }; active: boolean }) {
  const { t } = useI18n();
  const location = useLocation(), navigate = useNavigate();
  const [open, setOpen] = createSignal(props.active);
  const [state, setState] = createStore<{ threads: Thread[] }>({ threads: [] });
  const [error, setError] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  let pending: AbortController | undefined;
  const selected = () => Number(location.pathname.match(/\/threads\/(\d+)/)?.[1] || new URLSearchParams(location.search).get("thread"));
  const refresh = async () => {
    if (!open() || pending) return;
    const request = new AbortController(); pending = request;
    try {
      const response = await fetch(`/api/assistant-threads?project_id=${props.project.id}`, { signal: request.signal });
      if (!response.ok) throw new Error("Could not load threads.");
      const data = await response.json();
      if (!request.signal.aborted) { setState("threads", reconcile(data.threads, { key: "id" })); setError(false); }
    } catch { if (!request.signal.aborted) setError(true); }
    finally { if (pending === request) pending = undefined; }
  };
  createEffect(() => { if (props.active) setOpen(true); });
  createEffect(() => { if (open()) void refresh(); });
  onMount(() => {
    const update = () => void refresh();
    const timer = setInterval(update, 2000);
    window.addEventListener("webuse:projects-changed", update);
    onCleanup(() => { pending?.abort(); clearInterval(timer); window.removeEventListener("webuse:projects-changed", update); });
  });
  const create = async () => {
    if (creating()) return;
    setCreating(true);
    try {
      const response = await fetch("/api/assistant-threads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: props.project.id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setOpen(true); void refresh();
      navigate(`/projects/${props.project.id}/threads/${data.thread.id}`);
    } catch { setError(true); }
    finally { setCreating(false); }
  };
  return <li>
    <div class={`flex items-center rounded ${props.active ? "bg-primary/15 text-primary" : "text-foreground hover:bg-secondary"}`}>
      <button type="button" class="shrink-0 p-1" aria-label={t("Threads in {{name}}", { name: props.project.name })} aria-expanded={open()} onClick={() => setOpen(value => !value)}>{open() ? <FiChevronDown size={12} /> : <FiChevronRight size={12} />}</button>
      <A class="min-w-0 flex-1 truncate py-2 pr-2" title={props.project.name} href={`/projects/${props.project.id}`}>{props.project.name}</A>
    </div>
    <Show when={open()}>
      <ul class="ml-3 border-l border-border pl-2 text-xs">
        <For each={state.threads}>{thread => <li><A href={`/projects/${props.project.id}/threads/${thread.id}`} title={thread.title} aria-current={props.active && selected() === thread.id ? "page" : undefined} class={`block truncate rounded px-2 py-2 ${props.active && selected() === thread.id ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{thread.running ? "● " : thread.queued ? "◷ " : ""}{thread.title}</A></li>}</For>
        <li><button class="flex items-center gap-1 px-2 py-2 text-muted-foreground hover:text-foreground" type="button" disabled={creating()} onClick={() => void create()}><FiPlus size={12} />{t("New thread")}</button></li>
        <Show when={error()}><li><button class="px-2 py-1 text-warning" type="button" onClick={() => void refresh()}>{t("Could not load threads. Retry")}</button></li></Show>
      </ul>
    </Show>
  </li>;
}
