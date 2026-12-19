import type { ApiPath, WebuseClient } from "../protocol";
import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { pageInfo, type PageInfo } from "./pagination";

export function createPaginatedList<T>(request: WebuseClient["request"], endpoint: () => ApiPath, key: string, defaultSize = 10, refreshMs = 0) {
  const source = createMemo(endpoint);
  // A new endpoint resets the page in the same batch as the URL change.
  const [page, setPage] = createSignal(() => { source(); return 1; });
  const [pageSize, setPageSize] = createSignal(defaultSize);
  const [items, setItems] = createSignal<T[]>([]);
  const [pagination, setPagination] = createSignal(pageInfo({ page: 1, pageSize: defaultSize }, 0));
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string>();
  let controller: AbortController | undefined;
  const requestUrl = () => {
    const url = new URL(source(), "https://webuse.invalid");
    url.searchParams.set("page", String(page()));
    url.searchParams.set("page_size", String(pageSize()));
    return (url.pathname.slice(1) + url.search) as ApiPath;
  };
  const reload = async (background = false, url = requestUrl()) => {
    controller?.abort();
    const current = new AbortController(); controller = current;
    if (!background) setLoading(true);
    setError(undefined);
    try {
      const response = await request(url, { signal: current.signal });
      if (!response.ok) throw new Error(`Could not load ${key} (${response.status}).`);
      const data = await response.json() as { pagination: PageInfo } & Record<string, unknown>;
      if (current.signal.aborted) return;
      setItems(data[key] as T[]);
      setPagination(data.pagination);
      setPage(data.pagination.page);
    } catch (failure) {
      if (!current.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (controller === current) { controller = undefined; setLoading(false); }
    }
  };
  createEffect(source, () => { setItems([]); });
  createEffect(requestUrl, url => void reload(false, url));
  onSettled(() => {
    const timer = refreshMs ? window.setInterval(() => { if (!controller) void reload(true); }, refreshMs) : undefined;
    return () => { window.clearInterval(timer); controller?.abort(); };
  });
  return { items, pagination, loading, error, setError, reload, setPage,
    setPageSize: (size: number) => { setPageSize(size); setPage(1); } };
}
