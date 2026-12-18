import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

type Sample<T> = { value: T; updatedAt: number };
const samples = new Map<string, Sample<unknown>>();

export function refreshMonitor(execution: number) {
  for (const url of samples.keys()) {
    if (url.split("&")[0] === `/api/monitoring?execution_id=${execution}`) samples.delete(url);
  }
  window.dispatchEvent(new Event("webuse:refresh-monitor"));
}

export function invalidateOverviews() {
  for (const url of samples.keys()) if (!url.includes("&panel=")) samples.delete(url);
}

export async function readMonitoring<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "Monitoring request failed.");
  }
  return response.json();
}

// A panel owns its requests. Only completed samples survive collapsing or changing views.
export function createMonitorPoll<T>(source: () => string | undefined, interval: (data?: T) => number) {
  const url = createMemo(source);
  const [sample, setSample] = createSignal(() => {
    const cached = samples.get(url() ?? "") as Sample<T> | undefined;
    return cached && Date.now() - cached.updatedAt < 300_000 ? cached : undefined;
  });
  const [error, setError] = createSignal<Error>();
  const [fetching, setFetching] = createSignal(false);
  let controller: AbortController | undefined;
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async (key = url()) => {
    if (!key || controller || disposed) return;
    const request = new AbortController();
    controller = request;
    setFetching(true);
    setError(undefined);
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const value = await readMonitoring<T>(key, { signal: request.signal });
          if (request.signal.aborted) return;
          const result = { value, updatedAt: Date.now() };
          samples.delete(key);
          samples.set(key, result);
          // Time-range changes generate new URLs. Bound the cache even during a long run.
          if (samples.size > 40) samples.delete(samples.keys().next().value!);
          setSample(result);
          return;
        } catch (failure) {
          if (request.signal.aborted) return;
          if (attempt) {
            setError(failure instanceof Error ? failure : new Error(String(failure)));
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 1000));
          if (request.signal.aborted) return;
        }
      }
    } finally {
      if (controller === request) {
        controller = undefined;
        setFetching(false);
      }
    }
  };

  createEffect(url, key => {
    setError(undefined);
    setFetching(false);
    if (!key) return;
    const refreshIfStale = () => {
      if (!document.hidden && Date.now() - (samples.get(key)?.updatedAt ?? 0) >= 4000) void load(key);
    };
    refreshIfStale();
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("online", refreshIfStale);
    window.addEventListener("webuse:refresh-monitor", refreshIfStale);
    return () => {
      controller?.abort();
      controller = undefined;
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("online", refreshIfStale);
      window.removeEventListener("webuse:refresh-monitor", refreshIfStale);
    };
  });

  createEffect(() => interval(sample()?.value), delay => {
    if (!delay) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, delay);
    return () => clearInterval(timer);
  });

  const refetch = () => {
    controller?.abort();
    controller = undefined;
    return load();
  };
  return { data: () => sample()?.value, updatedAt: () => sample()?.updatedAt ?? 0, fetching, error, refetch };
}
