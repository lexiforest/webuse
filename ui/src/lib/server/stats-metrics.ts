import { monitoringConnection, type PromResult } from "./monitoring";
import { pythonJson } from "./python-json";
import { store } from "./store";
import type { StatsFilters, StatsSnapshot } from "../../../shared/lib/stats-data";

export async function addStatsMetrics(snapshot: StatsSnapshot, filters: StatsFilters, signal?: AbortSignal) {
  const connection = await monitoringConnection();
  snapshot.metricsMessage = "Processed-item estimates come from Prometheus; previews do not contribute to totals. Missing measurements show —.";
  if (!connection.prometheusUrl) { snapshot.metricsMessage = "Configure Prometheus to see processed-item statistics. Preview counts are not execution totals."; return snapshot; }
  const labels = [`webuse_instance=${JSON.stringify(store.monitoringInstance())}`, ...(filters.projectId ? [`project_id="${filters.projectId}"`] : []), ...(!filters.includeSamples ? ['sample!="true"'] : [])].join(",");
  const increase = (start: number, end: number) => `increase(webuse_item_processed_total{${labels}}[${Math.max(1, Math.ceil((end - start) / 1000))}s])`;
  const query = (start: number, end: number) => ({ query: `sum(${increase(start, end)})`, time: end / 1000 });
  const full = snapshot.buckets.filter(bucket => bucket.at >= snapshot.start && bucket.at + snapshot.bucketMs <= snapshot.end);
  const partial = snapshot.buckets.filter(bucket => !full.includes(bucket));
  const projects = snapshot.projects.map(project => project.id).join("|") || "none";
  const queries = [query(snapshot.start, snapshot.end), {
    query: `sum by (project_id) (${increase(snapshot.start, snapshot.end).replace("{", `{project_id=~"${projects}",`)})`, time: snapshot.end / 1000, limit: 100,
  }, ...(full.length ? [{ query: `sum(${increase(0, snapshot.bucketMs)})`, start: (full[0].at + snapshot.bucketMs) / 1000, end: (full.at(-1)!.at + snapshot.bucketMs) / 1000, step: snapshot.bucketMs / 1000 }] : []),
  ...partial.map(bucket => query(Math.max(snapshot.start, bucket.at), Math.min(snapshot.end, bucket.at + snapshot.bucketMs)))];
  try {
    const results = await pythonJson<PromResult[]>("webuse.monitoring", { url: connection.prometheusUrl, queries }, signal);
    const values = (result: PromResult | undefined) => result?.error ? [] : (result?.data?.result || []);
    const number = (value: string | undefined) => value !== undefined && Number.isFinite(Number(value)) ? Math.round(Number(value)) : null;
    snapshot.summary.records = number(values(results[0])[0]?.value?.[1]);
    for (const project of snapshot.projects) project.records = number(values(results[1]).find(series => Number(series.metric.project_id) === project.id)?.value?.[1]);
    if (full.length) for (const [at, value] of values(results[2])[0]?.values || []) {
      const bucket = full.find(bucket => bucket.at + snapshot.bucketMs === at * 1000);
      if (bucket) bucket.records = number(value);
    }
    partial.forEach((bucket, index) => { bucket.records = number(values(results[(full.length ? 3 : 2) + index])[0]?.value?.[1]); });
    if (results.length !== queries.length || results.some(result => result.error)) snapshot.metricsMessage = "Some Prometheus measurements are unavailable. Execution status and preview samples remain available.";
  } catch { snapshot.metricsMessage = "Prometheus is unavailable. Execution status and preview samples remain available."; }
  return snapshot;
}
