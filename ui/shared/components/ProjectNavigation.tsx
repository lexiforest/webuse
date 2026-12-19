import { useWorkspaceNavigate, useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { useLocation } from "@solidjs/router";
import { For, Show, createEffect, createSignal, onSettled } from "solid-js";
import { FiChevronDown, FiChevronRight, FiPlus } from "solid-icons/fi";

type Thread = { id: number; title: string; running: boolean; queued: boolean };
export default function ProjectNavigation(props: { project: { id: number; name: string }; active: boolean }) {
  const { client, href } = useWebuse();
  const { t } = useI18n();
  const location = useLocation(), navigate = useWorkspaceNavigate();
  const [open, setOpen] = createSignal<boolean>(previous => props.active || (previous ?? false));
  const [threads, setThreads] = createSignal<Thread[]>([]);
  const [error, setError] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  let pending: AbortController | undefined;
  const selected = () => Number(location.pathname.match(/\/threads\/(\d+)/)?.[1] || new URLSearchParams(location.search).get("thread"));
  const expandedProject = () => open() ? props.project.id : undefined;
  const refresh = async (id = expandedProject()) => {
    if (!id || pending) return;
    const request = new AbortController(); pending = request;
    try {
      const response = await client.request(`assistant-threads?project_id=${id}`, { signal: request.signal });
      if (!response.ok) throw new Error("Could not load threads.");
      const data = await response.json();
      if (!request.signal.aborted) { setThreads(data.threads); setError(false); }
    } catch { if (!request.signal.aborted) setError(true); }
    finally { if (pending === request) pending = undefined; }
  };
  createEffect(expandedProject, id => { if (id) void refresh(id); });
  onSettled(() => {
    const update = () => void refresh();
    const timer = setInterval(update, 2000);
    window.addEventListener("webuse:projects-changed", update);
    return () => { pending?.abort(); clearInterval(timer); window.removeEventListener("webuse:projects-changed", update); };
  });
  const create = async () => {
    if (creating()) return;
    setCreating(true);
    try {
      const response = await client.request("assistant-threads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: props.project.id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setOpen(true); void refresh();
      navigate(`/projects/${props.project.id}/threads/${data.thread.id}`);
    } catch { setError(true); }
    finally { setCreating(false); }
  };
  return <li>
    <div class={`flex items-center rounded ${props.active ? "navigation-active" : "text-foreground hover:bg-secondary"}`}>
      <button type="button" class="shrink-0 p-1" aria-label={t("Threads in {{name}}", { name: props.project.name })} aria-expanded={open() ? "true" : "false"} onClick={() => setOpen(value => !value)}>{open() ? <FiChevronDown size={12} /> : <FiChevronRight size={12} />}</button>
      <a class="min-w-0 flex-1 truncate py-2 pr-2" title={props.project.name} href={href(`/projects/${props.project.id}`)}>{props.project.name}</a>
    </div>
    <Show when={open()}>
      <ul class="ml-3 border-l border-border pl-2 text-xs">
        <For each={threads()} keyed={thread => thread.id}>{thread => {
          const active = () => props.active && selected() === thread().id;
          return <li><a href={href(`/projects/${props.project.id}/threads/${thread().id}`)} title={thread().title} aria-current={active() ? "page" : undefined} class={`block truncate rounded px-2 py-2 ${active() ? "navigation-active" : "text-muted-foreground hover:text-foreground"}`}>{thread().running ? "● " : thread().queued ? "◷ " : ""}{thread().title}</a></li>;
        }}</For>
        <li><button class="flex items-center gap-1 px-2 py-2 text-muted-foreground hover:text-foreground" type="button" disabled={creating()} onClick={() => void create()}><FiPlus size={12} />{t("New thread")}</button></li>
        <Show when={error()}><li><button class="px-2 py-1 text-warning" type="button" onClick={() => void refresh()}>{t("Could not load threads. Retry")}</button></li></Show>
      </ul>
    </Show>
  </li>;
}
