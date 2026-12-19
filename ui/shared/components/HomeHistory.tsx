import { useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { For, Show, createSignal, onCleanup } from "solid-js";
import { FiClock } from "solid-icons/fi";
import type { PageInfo } from "../lib/pagination";
import { Button } from "./ui/button";

type Thread = { id: number; title: string; updatedAt: number };

export default function HomeHistory(props: { threadId: string; onSelect: (id: number) => void }) {
  const { client } = useWebuse();
  const { t, locale } = useI18n();
  const [threads, setThreads] = createSignal<Thread[]>([]);
  const [pagination, setPagination] = createSignal<PageInfo>();
  const [activeThreadId, setActiveThreadId] = createSignal<number>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let details: HTMLDetailsElement | undefined, controller: AbortController | undefined;
  onCleanup(() => controller?.abort());

  async function load(page = 1) {
    controller?.abort();
    const request = new AbortController(); controller = request;
    setLoading(true); setError(undefined);
    try {
      const response = await client.request(`home-threads?page=${page}`, { signal: request.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load Webuse history.");
      if (request.signal.aborted) return;
      setThreads(data.threads); setPagination(data.pagination); setActiveThreadId(data.activeThreadId);
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally { if (!request.signal.aborted) setLoading(false); }
  }

  return <details ref={details} class="home-history" onToggle={event => { if (event.currentTarget.open) void load(); }} onKeyDown={event => { if (event.key === "Escape" && details) details.open = false; }}>
    <summary class="flex h-8 cursor-pointer list-none items-center gap-2 rounded-md border border-input/60 px-3 text-xs text-foreground hover:border-input hover:bg-secondary"><FiClock aria-hidden="true" />{t("History")}</summary>
    <div class="home-history-menu absolute right-0 top-full z-30 mt-2 w-80 max-w-full rounded-lg border border-border bg-card p-2 shadow-xl">
      <p class="px-2 pb-2 pt-1 text-xs font-semibold text-foreground">{t("Webuse conversations")}</p>
      <Show when={error()}><div role="alert" class="p-2 text-xs text-warning">{error()} <button type="button" class="underline" onClick={() => void load(pagination()?.page)}>{t("Retry")}</button></div></Show>
      <div class="max-h-72 overflow-y-auto" aria-busy={loading() ? "true" : "false"}>
        <For each={threads()}>{thread => <button type="button" disabled={loading()} aria-current={String(thread.id) === props.threadId ? "page" : undefined}
          class="block w-full rounded-md px-2 py-2 text-left hover:bg-secondary aria-[current=page]:bg-primary/10" title={thread.title}
          onClick={() => { if (details) details.open = false; props.onSelect(thread.id); }}>
          <span class="block truncate text-sm text-foreground">{thread.title}</span>
          <span class="text-xs text-muted-foreground">{thread.id === activeThreadId() ? t("Responding…") : new Date(thread.updatedAt).toLocaleString(locale())}{thread.id === 1 ? ` ${t("· Monitoring updates")}` : ""}</span>
        </button>}</For>
      </div>
      <Show when={loading()}><p role="status" class="p-2 text-xs text-muted-foreground">{t("Loading history…")}</p></Show>
      <Show when={pagination() && pagination()!.totalPages > 1}><div class="flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-xs text-foreground">
        <Button type="button" variant="secondary" disabled={loading() || pagination()!.page <= 1} onClick={() => void load(pagination()!.page - 1)}>{t("Previous")}</Button>
        <span>{pagination()!.page} / {pagination()!.totalPages}</span>
        <Button type="button" variant="secondary" disabled={loading() || pagination()!.page >= pagination()!.totalPages} onClick={() => void load(pagination()!.page + 1)}>{t("Next")}</Button>
      </div></Show>
    </div>
  </details>;
}
