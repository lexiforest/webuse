import { useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { Show, createEffect, createSignal } from "solid-js";
import { Button } from "./ui/button";
import { runtimeRoot } from "../lib/runtime-paths";

type FilePage = { content: string; binary: boolean; size: number; nextOffset: number | null };

export default function ReadOnlyProjectFile(props: { projectId: number; path: string; revision?: string }) {
  const { client } = useWebuse();
  const { t, locale } = useI18n();
  const [offsets, setOffsets] = createSignal([0]);
  const [page, setPage] = createSignal<FilePage>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  createEffect(() => [props.path, props.revision], () => { setOffsets([0]); });
  createEffect(() => new URLSearchParams({ id: String(props.projectId), path: props.path, revision: props.revision ?? "", offset: String(offsets().at(-1)) }), query => {
    const controller = new AbortController();
    setPage(undefined);
    setError("");
    setLoading(true);
    void (async () => {
      try {
        const response = await client.request(`project-file?${query}`, { signal: controller.signal });
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "Could not read file.");
        if (!controller.signal.aborted) setPage(value);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not read file.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  });
  return (
    <div class="flex h-full min-h-0 flex-col overflow-hidden rounded border border-border">
      <div class="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
        <span>{t("Read-only")}</span>
        <Show when={page()}>{value => <span>· {value().size.toLocaleString(locale())} {t("bytes")}</span>}</Show>
        <Show when={runtimeRoot(props.path)}>
          <Button type="button" variant="secondary" disabled={loading()} onClick={() => setOffsets(current => [...current])}>{t("Refresh")}</Button>
        </Show>
        <Show when={offsets().length > 1 || page()?.nextOffset != null}>
          <div class="ml-auto flex items-center gap-2">
            <Button type="button" variant="secondary" disabled={loading() || offsets().length === 1} onClick={() => setOffsets(value => value.slice(0, -1))}>{t("Previous page")}</Button>
            <span>{t("Page")} {offsets().length}</span>
            <Button type="button" variant="secondary" disabled={loading() || page()?.nextOffset == null} onClick={() => { const next = page()?.nextOffset; if (next != null) setOffsets(value => [...value, next]); }}>{t("Next page")}</Button>
          </div>
        </Show>
      </div>
      <Show when={loading()}><p class="p-3 text-sm text-muted-foreground">{t("Loading file…")}</p></Show>
      <Show when={error()}><p role="alert" class="p-3 text-sm text-warning">{error()}</p></Show>
      <Show when={page()}>{value => (
        <Show when={!value().binary} fallback={<p class="p-3 text-sm text-muted-foreground">{t("Binary file — text preview is unavailable.")}</p>}>
          <textarea aria-label={t("View {{path}}", { path: props.path })} readonly spellcheck={false} wrap="off" value={value().content} class="min-h-0 flex-1 resize-none overflow-auto bg-background p-3 !font-mono !text-xs text-foreground outline-none" />
        </Show>
      )}</Show>
    </div>
  );
}
