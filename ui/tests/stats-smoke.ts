import assert from "node:assert/strict";
import type { APIEvent } from "../src/lib/server/http";
import { loadStats, type ExecutionStatus, type StatsFilters } from "../src/lib/stats-data";
import { statsFilters, statsOverview } from "../src/lib/server/stats";
import { store } from "../src/lib/server/store";
import { sqlite } from "../src/lib/server/db";
import { runtime } from "../src/lib/server/runtime";
import { GET } from "../src/routes/api/stats";

const now = Date.now(), hour = 3600000, day = 24 * hour;
const first = store.createProject({ name: "Stats first", files: [] });
const second = store.createProject({ name: "Stats second", files: [] });
const empty = store.createProject({ name: "Stats empty", files: [] });
const base: StatsFilters = { range: "7d", projectId: first.id, includeSamples: false };
function job(projectId: number, status: ExecutionStatus, start: number | null, finish: number | null, sample = false) {
  const result = sqlite.prepare("INSERT INTO executions(project_id,status,command,created_at,updated_at,started_at,finished_at,metadata) VALUES(?,?,'fixture',?,?,?,?,?)")
    .run(projectId, status, start ?? now - day, finish ?? now, start, finish, JSON.stringify(sample ? { assistantSample: { maxRequests: 10 } } : {}));
  return Number(result.lastInsertRowid);
}
function records(id: number, total: number, at: number) {
  for (let i = 0; i < total; i++) sqlite.prepare("INSERT INTO execution_samples(execution_id,sample_id,spider,item,created_at) VALUES(?,randomblob(16),'fixture','{}',?)").run(id, at);
}
try {
  const succeeded = job(first.id, "succeeded", now - 2 * hour, now - hour); records(succeeded, 2, now - hour);
  const failed = job(first.id, "failed", now - hour, now - hour / 2); records(failed, 1, now - hour / 2);
  job(first.id, "cancelled", now - hour / 2, now - hour / 6);
  const noOutput = job(first.id, "succeeded", now - hour, now - hour / 3);
  const sample = job(first.id, "failed", now - hour / 6, now - hour / 12, true); records(sample, 4, now - hour / 12);
  const old = job(first.id, "succeeded", now - 9 * day, now - 8 * day); records(old, 3, now - 8 * day);
  const active = job(first.id, "running", now - 40 * day, null); records(active, 1, now - 60000);
  const stale = job(first.id, "running", now - 2 * hour, null);
  job(first.id, "pausing", now - 2 * hour, null);
  job(first.id, "paused", now - 3 * day, null);
  job(first.id, "queued", now, null);
  job(first.id, "running", now - hour / 4, null, true);
  const other = job(second.id, "succeeded", null, now - hour); records(other, 5, now - hour);
  const future = job(first.id, "failed", now - day, now + hour); records(future, 1, now + hour);
  const boundary = job(first.id, "succeeded", now - 7 * day - hour, now - 7 * day); records(boundary, 1, now - 7 * day);
  sqlite.prepare("INSERT INTO project_monitoring(project_id,last_checked,findings) VALUES(?,?,?)").run(first.id, now - 60000, JSON.stringify([
    { key: "failed", severity: 2, resolved: false, executionId: failed, message: "Check the failed request." },
    { key: "sample", severity: 2, resolved: false, executionId: sample, message: "Sample-specific finding." },
    { key: "resolved", severity: 2, resolved: true, message: "Resolved finding." },
  ]));
  store.updateProjectSettings(first.id, { cron: "0 * * * *" });
  runtime.projectSchedules.set(first.id, { cron: "0 * * * *", nextRunAt: now - hour });

  const data = statsOverview(base, now);
  assert.deepEqual(data.summary, { succeeded: 3, failed: 1, cancelled: 1, completed: 5, failureRate: 0.25, records: null });
  assert.deepEqual(data.activity, { running: 2, queued: 1, pausing: 1, paused: 1 });
  assert.equal(data.projects.length, 1);
  assert.equal(data.projects[0].records, null);
  assert.equal(data.projects[0].nextRunAt, now - hour);
  assert.ok(data.projectOptions.some(project => project.id === second.id));
  for (const key of ["succeeded", "failed", "cancelled"] as const) assert.equal(data.buckets.reduce((sum, bucket) => sum + bucket[key], 0), data.summary[key]);
  assert.ok(data.buckets.some(bucket => !bucket.records && !bucket.succeeded && !bucket.failed), "Zero-activity buckets are filled");
  assert.ok(data.attention.some(item => item.kind === "stalled" && item.executionId === stale));
  assert.ok(!data.attention.some(item => item.kind === "stalled" && item.executionId === active), "Recent records prevent a false stall warning");
  assert.ok(!data.attention.some(item => item.executionId === noOutput), "Missing preview does not prove empty output");
  assert.ok(data.attention.some(item => item.kind === "schedule"));
  assert.equal(data.attention.filter(item => item.kind === "monitor").length, 1);
  assert.ok(data.activeExecutions.some(item => item.id === active), "Current activity is not constrained by the history window");
  assert.ok(!data.attention.some(item => item.executionId === sample || item.executionId === future));
  assert.ok(!data.projects[0].latest?.sample);

  const included = statsOverview({ ...base, includeSamples: true }, now);
  assert.equal(included.summary.failed, 2); assert.equal(included.summary.records, null);
  assert.equal(included.activity.running, 3);
  assert.equal(included.attention.filter(item => item.kind === "monitor").length, 2);
  assert.ok(included.activeExecutions.some(item => item.sample));
  const month = statsOverview({ ...base, range: "30d" }, now);
  assert.equal(month.summary.succeeded, 4); assert.equal(month.summary.records, null);
  const today = statsOverview({ ...base, range: "24h" }, now);
  assert.equal(today.summary.succeeded, 2); assert.equal(today.bucketMs, hour);
  const otherData = statsOverview({ ...base, projectId: second.id }, now);
  assert.equal(otherData.summary.records, null); assert.equal(otherData.projects[0].avgDurationMs, null);
  assert.equal(otherData.attention.length, 0);
  const emptyData = statsOverview({ ...base, projectId: empty.id }, now);
  assert.equal(emptyData.summary.failureRate, null); assert.equal(emptyData.projects[0].latest, null);
  assert.ok(emptyData.buckets.every(bucket => bucket.records === null));

  for (let i = 0; i < 60; i++) job(second.id, "failed", now - hour, now - 1);
  const capped = statsOverview({ ...base, projectId: second.id }, now);
  assert.equal(capped.attention.length, 50); assert.equal(capped.moreAttention, true);
  assert.equal(capped.summary.completed, 61, "Summary aggregation is not truncated with the attention list");
  assert.deepEqual(statsFilters(new URLSearchParams()), { range: "7d", includeSamples: false, projectId: undefined, activePage: { page: 1, pageSize: 10 }, projectsPage: { page: 1, pageSize: 10 } });
  for (const query of ["range=forever", "project_id=NaN", "project_id=0", "include_samples=true", "active_page=0", "active_page_size=101", "projects_page=1.5", "projects_page_size=NaN"]) {
    assert.equal((await GET({ request: new Request(`http://localhost/api/stats?${query}`) } as APIEvent)).status, 400);
  }
  assert.equal((await GET({ request: new Request("http://localhost/api/stats?project_id=99999999") } as APIEvent)).status, 404);
  let requested = "";
  const fake: typeof fetch = async input => { requested = String(input); return Response.json(data); };
  assert.deepEqual(await loadStats(base, fake), JSON.parse(JSON.stringify(data)));
  assert.equal(requested, `/api/stats?range=7d&include_samples=0&project_id=${first.id}`);
  await loadStats({ ...base, activePage: { page: 2, pageSize: 20 }, projectsPage: { page: 3, pageSize: 50 } }, fake);
  assert.ok(requested.endsWith("active_page=2&active_page_size=20&projects_page=3&projects_page_size=50"));
  for (let i = 0; i < 105; i++) job(second.id, "paused", now - hour, null);
  const activeLast = statsOverview({ ...base, projectId: second.id, activePage: { page: 99, pageSize: 20 } }, now);
  assert.deepEqual(activeLast.activePagination, { page: 6, pageSize: 20, totalItems: 105, totalPages: 6 });
  assert.equal(activeLast.activeExecutions.length, 5, "Active executions beyond the former 100-row cap remain accessible");
  assert.equal(activeLast.activity.paused, 105, "Paging does not change activity totals");
  const projectPage = statsOverview({ ...base, projectId: undefined, projectsPage: { page: 2, pageSize: 1 } }, now);
  assert.equal(projectPage.projects.length, 1);
  assert.equal(projectPage.projects[0].id, second.id);
  assert.equal(projectPage.projectsPagination.totalItems, 3);
  const emptyPage = statsOverview({ ...base, projectId: empty.id, activePage: { page: 99, pageSize: 10 } }, now);
  assert.equal(emptyPage.activePagination.page, 1);
  assert.equal(emptyPage.activePagination.totalItems, 0);
  await assert.rejects(loadStats(base, async () => new Response(null, { status: 503 })), /Could not refresh stats/);
  console.log("Stats passed: time/project/sample filters, exact aggregates, bucket boundaries, cancellation semantics, current activity, sparse data, attention and schedule evidence, pagination, and API validation.");
} finally {
  for (const project of [first, second, empty]) {
    sqlite.prepare("UPDATE executions SET status='cancelled' WHERE project_id=? AND status IN ('running','pausing')").run(project.id);
    store.deleteProject(project.id);
  }
}
