export const panels = [
  { id: "progress", title: "Execution summary", default: true },
  { id: "throughput", title: "Throughput", default: true },
  { id: "http", title: "HTTP health", default: true },
  { id: "extraction", title: "Extraction & pipelines", default: true },
  { id: "quality", title: "Data quality", default: true },
  { id: "errors", title: "Recent logs", default: true },
  { id: "resources", title: "Resources", default: false },
  { id: "llm", title: "LLM usage", default: false },
  { id: "insights", title: "Insights", default: false },
] as const;
export type PanelId = typeof panels[number]["id"];
export const defaultPanels = panels.filter(panel => panel.default).map(panel => panel.id);
export function panelSelection(value: unknown): PanelId[] {
  if (!Array.isArray(value) || value.some(id => !panels.some(panel => panel.id === id))) throw new Error("Unknown monitoring panel.");
  return panels.filter(panel => value.includes(panel.id)).map(panel => panel.id);
}
export type MetricSeries = { name: string; unit: string; values: [number, number | null][] };
export type PanelData = {
  series: MetricSeries[];
  stats?: { label: string; value: number | string | null; unit?: string }[];
  columns?: string[];
  rows?: (string | number | null)[][];
  message?: string;
  warnings?: string[];
  fetchedAt: number;
};
export type MonitoringConnection = { prometheusUrl: string; source: string; error?: string };

export function prometheusUrl(value: unknown) {
  if (value === undefined || value === "") return "";
  if (typeof value !== "string") throw new Error("Prometheus URL must be text.");
  const text = value.trim().replace(/\/+$/, "");
  if (!text) return "";
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
  } catch { throw new Error("Prometheus URL must be an HTTP(S) URL without embedded credentials, a query, or a fragment."); }
  return text;
}

export type PromResult = { error?: string; warnings?: string[]; data?: { resultType: string; result: { metric: Record<string, string>; value?: [number, string]; values?: [number, string][] }[] } };

export function executionRange(execution: { startedAtMs: number; finishedAtMs?: number | null }, start?: number, end?: number, points = 600) {
  const lower = execution.startedAtMs / 1000;
  // Include two scrape intervals to collect final events from short executions.
  const upper = Math.max(lower, Math.min(Date.now() / 1000, execution.finishedAtMs ? execution.finishedAtMs / 1000 + 10 : Infinity));
  if ((start !== undefined && !Number.isFinite(start)) || (end !== undefined && !Number.isFinite(end)) || !Number.isFinite(points)) throw new Error("Invalid time range.");
  const from = Math.max(lower, start ?? lower);
  const to = Math.min(upper, end ?? upper);
  if (to < from) throw new Error("The selected interval is outside this execution.");
  return { start: from, end: to, step: Math.max(1, Math.ceil((to - from) / Math.max(50, Math.min(1000, points)))) };
}

export function normalizeSeries(result: PromResult, name: string, unit: string): MetricSeries[] {
  if (!result.data || !["matrix", "vector"].includes(result.data.resultType) || !Array.isArray(result.data.result)) return [];
  return result.data.result.slice(0, 50).map(series => ({
    name: [name, ...Object.entries(series.metric || {}).filter(([key]) => key !== "__name__").map(([key, value]) => `${key}=${value}`)].join(" · "), unit,
    values: (series.values || (series.value ? [series.value] : [])).map(([time, value]) => [time * 1000, Number.isFinite(Number(value)) ? Number(value) : null]),
  }));
}
