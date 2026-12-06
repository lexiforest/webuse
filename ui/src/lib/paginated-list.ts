import { batch, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import { pageInfo, type PageInfo } from "./pagination";

export function createPaginatedList<T>(endpoint: () => string, key: string, defaultSize = 10, refreshMs = 0) {
  const [page, setPage] = createSignal(1);
  const [pageSize, setPageSize] = createSignal(defaultSize);
  const [items, setItems] = createSignal<T[]>([]);
  const [pagination, setPagination] = createSignal(pageInfo({ page: 1, pageSize: defaultSize }, 0));
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string>();
  let controller: AbortController | undefined;
  const reload = async (background = false) => {
    controller?.abort();
    const current = new AbortController(); controller = current;
    const url = new URL(endpoint(), window.location.origin);
    url.searchParams.set("page", String(page()));
    url.searchParams.set("page_size", String(pageSize()));
    if (!background) setLoading(true);
    setError(undefined);
    try {
      const response = await fetch(url.pathname + url.search, { signal: current.signal });
      if (!response.ok) throw new Error(`Could not load ${key} (${response.status}).`);
      const data = await response.json() as { pagination: PageInfo } & Record<string, unknown>;
      if (current.signal.aborted) return;
      batch(() => {
        setItems(() => data[key] as T[]);
        setPagination(data.pagination);
        setPage(data.pagination.page);
      });
    } catch (failure) {
      if (!current.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (controller === current) { controller = undefined; setLoading(false); }
    }
  };
  onMount(() => {
    createEffect(on(endpoint, () => { setPage(1); setItems([]); }));
    createEffect(on([endpoint, page, pageSize], () => void reload()));
    const timer = refreshMs ? window.setInterval(() => { if (!controller) void reload(true); }, refreshMs) : undefined;
    onCleanup(() => { window.clearInterval(timer); controller?.abort(); });
  });
  return { items, pagination, loading, error, setError, reload, setPage,
    setPageSize: (size: number) => batch(() => { setPageSize(size); setPage(1); }) };
}
