import type { WebuseClient } from "../protocol";
export const statsRanges = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" } as const;
export type StatsRange = keyof typeof statsRanges;
export type StatsFilters = { range: StatsRange; projectId?: number; includeSamples: boolean; activePage?: PageRequest; projectsPage?: PageRequest };
export type ExecutionStatus = "queued" | "running" | "pausing" | "paused" | "succeeded" | "failed" | "cancelled";
export type StatsSnapshot = {
  generatedAt: number; start: number; end: number; bucketMs: number;
  projectOptions: { id: number; name: string }[];
  summary: { succeeded: number; failed: number; cancelled: number; completed: number; failureRate: number | null; records: number | null };
  activity: { running: number; queued: number; pausing: number; paused: number };
  activeExecutions: { id: number; projectId: number; project: string; status: ExecutionStatus; since: number; sample: boolean }[];
  activePagination: PageInfo;
  projectsPagination: PageInfo;
  buckets: { at: number; succeeded: number; failed: number; cancelled: number; records: number | null }[];
  projects: {
    id: number; name: string; latest: { id: number; status: ExecutionStatus; at: number; sample: boolean } | null;
    completed: number; failed: number; failureRate: number | null; records: number | null; avgDurationMs: number | null;
    nextRunAt: number | null; scheduleError?: string;
  }[];
  attention: { id: string; project: string; title: string; detail: string; at: number; href: string; executionId?: number; sample?: boolean; kind: "failed" | "stalled" | "schedule" | "monitor" }[];
  moreAttention: boolean;
  staleMinutes: number;
  metricsMessage?: string;
};

export async function loadStats(filters: StatsFilters, fetcher: WebuseClient["request"], signal?: AbortSignal): Promise<StatsSnapshot> {
  const query = new URLSearchParams({ range: filters.range, include_samples: filters.includeSamples ? "1" : "0" });
  if (filters.projectId !== undefined) query.set("project_id", String(filters.projectId));
  for (const [prefix, page] of [["active_", filters.activePage], ["projects_", filters.projectsPage]] as const) {
    if (page) { query.set(`${prefix}page`, String(page.page)); query.set(`${prefix}page_size`, String(page.pageSize)); }
  }
  const response = await fetcher(`stats?${query}`, { signal });
  if (!response.ok) throw new Error("Could not refresh stats. Retry or change the filters.");
  return response.json();
}

export function failureRate(succeeded: number, failed: number) { return succeeded + failed ? failed / (succeeded + failed) : null; }
import type { PageInfo, PageRequest } from "./pagination";

