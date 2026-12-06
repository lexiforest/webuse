import { sqlite } from "./db";
import { pageInfo, pageRequest } from "../pagination";
import { store } from "./store";
import { monitorConfig, monitorStatus, type Finding } from "./monitor-store";
import { failureRate, statsRanges, type ExecutionStatus, type StatsFilters, type StatsSnapshot } from "../stats-data";

export function statsFilters(params: URLSearchParams): StatsFilters {
  const range = params.get("range") ?? "7d";
  if (!Object.hasOwn(statsRanges, range)) throw new Error("Invalid stats range.");
  const raw = params.get("project_id"), projectId = raw === null ? undefined : Number(raw);
  if (projectId !== undefined && (!Number.isSafeInteger(projectId) || projectId < 1)) throw new Error("Invalid project ID.");
  const samples = params.get("include_samples") ?? "0";
  if (!["0", "1"].includes(samples)) throw new Error("Invalid sample filter.");
  return { range: range as StatsFilters["range"], projectId, includeSamples: samples === "1", activePage: pageRequest(params, "active_"), projectsPage: pageRequest(params, "projects_") };
}

export function statsOverview(filters: StatsFilters, now = Date.now()): StatsSnapshot {
  const allProjects = store.listProjects();
  if (filters.projectId !== undefined && !allProjects.some(project => project.id === filters.projectId)) throw new Error("Project not found.");
  const selected = allProjects.filter(project => filters.projectId === undefined || project.id === filters.projectId);
  const start = now - ({ "24h": 1, "7d": 7, "30d": 30 }[filters.range]) * 86400000;
  const bucketMs = filters.range === "24h" ? 3600000 : 86400000;
  const bucketStart = Math.floor(start / bucketMs) * bucketMs;
  const buckets: StatsSnapshot["buckets"] = Array.from({ length: Math.floor((now - bucketStart) / bucketMs) + 1 }, (_, index) => ({ at: bucketStart + index * bucketMs, succeeded: 0, failed: 0, cancelled: 0, records: 0 }));
  const scope = "(? IS NULL OR j.project_id = ?) AND (? = 1 OR json_extract(COALESCE(j.metadata, '{}'), '$.assistantSample') IS NULL)";
  const params = [filters.projectId ?? null, filters.projectId ?? null, Number(filters.includeSamples)];
  const period = `${scope} AND j.finished_at >= ? AND j.finished_at <= ? AND j.status IN ('succeeded','failed','cancelled')`;
  const periodParams = [...params, start, now];
  type Outcomes = { projectId: number; succeeded: number; failed: number; cancelled: number; avgDurationMs: number | null };
  const outcomes = sqlite.prepare(`SELECT j.project_id projectId, SUM(j.status = 'succeeded') succeeded,
    SUM(j.status = 'failed') failed, SUM(j.status = 'cancelled') cancelled,
    AVG(CASE WHEN j.started_at IS NOT NULL AND j.finished_at >= j.started_at THEN j.finished_at - j.started_at END) avgDurationMs
    FROM jobs j WHERE ${period} GROUP BY j.project_id`).all(...periodParams) as Outcomes[];
  const byProject = new Map(outcomes.map(row => [row.projectId, row]));
  const recordScope = `${scope} AND d.created_at >= ? AND d.created_at <= ?`;
  const records = sqlite.prepare(`SELECT j.project_id projectId, COUNT(*) records FROM data_items d JOIN jobs j ON j.id = d.job_id
    WHERE ${recordScope} GROUP BY j.project_id`).all(...periodParams) as { projectId: number; records: number }[];
  const recordsByProject = new Map(records.map(row => [row.projectId, row.records]));
  const summary = { succeeded: 0, failed: 0, cancelled: 0, completed: 0, failureRate: null as number | null, records: records.reduce((sum, row) => sum + row.records, 0) };
  for (const row of outcomes) { summary.succeeded += row.succeeded; summary.failed += row.failed; summary.cancelled += row.cancelled; }
  summary.completed = summary.succeeded + summary.failed + summary.cancelled;
  summary.failureRate = failureRate(summary.succeeded, summary.failed);
  for (const row of sqlite.prepare(`SELECT CAST((j.finished_at - ?) / ? AS INTEGER) bucket, j.status, COUNT(*) count
    FROM jobs j WHERE ${period} GROUP BY bucket, j.status`).all(bucketStart, bucketMs, ...periodParams) as { bucket: number; status: "succeeded" | "failed" | "cancelled"; count: number }[]) {
    buckets[row.bucket][row.status] = row.count;
  }
  for (const row of sqlite.prepare(`SELECT CAST((d.created_at - ?) / ? AS INTEGER) bucket, COUNT(*) count
    FROM data_items d JOIN jobs j ON j.id = d.job_id WHERE ${recordScope} GROUP BY bucket`).all(bucketStart, bucketMs, ...periodParams) as { bucket: number; count: number }[]) {
    buckets[row.bucket].records = row.count;
  }
  const activity = { running: 0, queued: 0, pausing: 0, paused: 0 };
  for (const row of sqlite.prepare(`SELECT j.status, COUNT(*) count FROM jobs j WHERE ${scope}
    AND j.status IN ('running','queued','pausing','paused') GROUP BY j.status`).all(...params) as { status: keyof typeof activity; count: number }[]) activity[row.status] = row.count;
  type Active = Omit<StatsSnapshot["activeExecutions"][number], "sample"> & { sample: number; lastActivity: number };
  const activePagination = pageInfo(filters.activePage ?? { page: 1, pageSize: 10 }, Object.values(activity).reduce((sum, count) => sum + count, 0));
  const activeQuery = sqlite.prepare(`SELECT j.id, j.project_id projectId, p.project_name project, j.status,
    COALESCE(j.started_at, j.created_at) since, json_extract(COALESCE(j.metadata, '{}'), '$.assistantSample') IS NOT NULL sample,
    MAX(COALESCE(j.started_at, j.created_at), COALESCE((SELECT MAX(d.created_at) FROM data_items d WHERE d.job_id = j.id), 0)) lastActivity
    FROM jobs j JOIN projects p ON p.id = j.project_id WHERE ${scope} AND j.status IN ('running','queued','pausing','paused')
    ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'pausing' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END, j.created_at, j.id LIMIT ? OFFSET ?`);
  const active = activeQuery.all(...params, 100, 0) as Active[];
  const activePage = activeQuery.all(...params, activePagination.pageSize, (activePagination.page - 1) * activePagination.pageSize) as Active[];
  const attention: StatsSnapshot["attention"] = [];
  let moreAttention = false;
  const staleMinutes = monitorConfig().staleMinutes;
  for (const job of active.slice(0, 100)) {
    if (job.status !== "running") continue;
    let activityAt: number;
    try { activityAt = Math.max(job.lastActivity, store.lastLogActivity(job.id)); }
    catch { continue; } // Unreadable logs are not evidence of inactivity.
    if (now - activityAt >= staleMinutes * 60000) attention.push({ id: `stalled-${job.id}`, project: job.project, title: "Possibly stalled", detail: `No recorded log or item activity for ${Math.floor((now - activityAt) / 60000)} minutes. A quiet crawler may still be working.`, at: activityAt, href: `/executions/${job.id}/monitor`, executionId: job.id, sample: !!job.sample, kind: "stalled" });
  }
  const latest = sqlite.prepare(`SELECT j.id, j.status, COALESCE(j.finished_at, j.started_at, j.created_at) at,
    json_extract(COALESCE(j.metadata, '{}'), '$.assistantSample') IS NOT NULL sample
    FROM jobs j WHERE j.project_id = ? AND (? = 1 OR json_extract(COALESCE(j.metadata, '{}'), '$.assistantSample') IS NULL)
    ORDER BY j.created_at DESC, j.id DESC LIMIT 1`);
  const projects: StatsSnapshot["projects"] = selected.map(project => {
    const row = byProject.get(project.id);
    if (project.configError || project.nextRunAt !== null && now - project.nextRunAt >= staleMinutes * 60000) {
      attention.push({ id: `schedule-${project.id}`, project: project.name, title: project.configError ? "Project configuration needs attention" : "Schedule overdue", detail: project.configError ?? "The next scheduled run is overdue. Check the scheduler and execution queue.", at: project.nextRunAt ?? now, href: `/projects/${project.id}`, kind: "schedule" });
    }
    const last = latest.get(project.id, Number(filters.includeSamples)) as { id: number; status: ExecutionStatus; at: number; sample: number } | undefined;
    return { id: project.id, name: project.name, latest: last ? { ...last, sample: !!last.sample } : null,
      completed: row ? row.succeeded + row.failed + row.cancelled : 0, failed: row?.failed ?? 0,
      failureRate: row ? failureRate(row.succeeded, row.failed) : null, records: recordsByProject.get(project.id) ?? 0,
      avgDurationMs: row?.avgDurationMs ?? null, nextRunAt: project.nextRunAt, scheduleError: project.configError };
  });
  const problems = sqlite.prepare(`SELECT j.id, p.project_name project, j.status, j.finished_at at,
    json_extract(COALESCE(j.metadata, '{}'), '$.assistantSample') IS NOT NULL sample
    FROM jobs j JOIN projects p ON p.id = j.project_id WHERE ${period}
    AND (j.status = 'failed' OR (j.status = 'succeeded' AND NOT EXISTS (SELECT 1 FROM data_items d WHERE d.job_id = j.id)))
    ORDER BY j.finished_at DESC, j.id DESC LIMIT 51`).all(...periodParams) as { id: number; project: string; status: string; at: number; sample: number }[];
  if (problems.length > 50) moreAttention = true;
  for (const job of problems.slice(0, 50)) attention.push({ id: `execution-${job.id}`, project: job.project, title: job.status === "failed" ? "Execution failed" : "Completed with no records", detail: job.status === "failed" ? "Inspect the execution logs for the failure." : "The process succeeded but saved no records. Check whether empty output was expected.", at: job.at, href: `/executions/${job.id}/logs`, executionId: job.id, sample: !!job.sample, kind: job.status === "failed" ? "failed" : "empty" });
  for (const row of monitorStatus(filters.projectId).projects) {
    const checked = Number(row.last_checked || 0);
    if (checked < start || checked > now) continue;
    let findings: Finding[];
    try { findings = JSON.parse(String(row.findings || "[]")); if (!Array.isArray(findings)) continue; }
    catch { continue; }
    for (const finding of findings) {
      if (finding.resolved) continue;
      const execution = finding.executionId ? sqlite.prepare("SELECT project_id, json_extract(COALESCE(metadata, '{}'), '$.assistantSample') IS NOT NULL sample FROM jobs WHERE id = ?").get(finding.executionId) : undefined;
      if (finding.executionId && (!execution || execution.project_id !== row.id)) continue;
      if (!filters.includeSamples && execution?.sample) continue;
      attention.push({ id: `monitor-${row.id}-${finding.key}`, project: String(row.name), title: "Monitor finding", detail: finding.message, at: checked, href: finding.executionId ? `/executions/${finding.executionId}/monitor` : `/projects/${row.id}`, executionId: finding.executionId, sample: !!execution?.sample, kind: "monitor" });
    }
  }
  attention.sort((a, b) => Number(b.kind === "stalled" || b.kind === "schedule") - Number(a.kind === "stalled" || a.kind === "schedule") || b.at - a.at);
  const projectsPagination = pageInfo(filters.projectsPage ?? { page: 1, pageSize: 10 }, projects.length);
  const projectOffset = (projectsPagination.page - 1) * projectsPagination.pageSize;
  return { generatedAt: now, start, end: now, bucketMs, projectOptions: allProjects.map(project => ({ id: project.id, name: project.name })), summary, activity,
    activeExecutions: activePage.map(({ lastActivity: _, ...job }) => ({ ...job, sample: !!job.sample })), activePagination, projectsPagination,
    buckets, projects: projects.slice(projectOffset, projectOffset + projectsPagination.pageSize), attention: attention.slice(0, 50), moreAttention: moreAttention || attention.length > 50, staleMinutes };
}
