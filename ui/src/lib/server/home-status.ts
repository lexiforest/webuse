import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { sqlite } from "./db";
import { runtime } from "./runtime";
import { store } from "./store";
import { executionPanel, executionRange } from "./monitoring";
import { parseDiagnostics } from "./diagnostics";
import type { HomeActivity, HomeOverview, HomeProject } from "../home";

type Row = Record<string, any>;
type ExecutionRow = { id: number; projectId: number; project: string; status: string; createdAt: number; startedAt: number | null; finishedAt: number | null; sampleCount: number };
function metadata(value: unknown): Record<string, unknown> {
  try { return typeof value === "string" ? JSON.parse(value) || {} : {}; } catch { return {}; }
}

export function homeOverview(filter: { projectId?: number; query?: string } = {}): HomeOverview {
  const rows = sqlite.prepare(`SELECT p.id, p.project_name name,
    j.id execution_id, j.status, j.metadata, COALESCE(j.finished_at, j.started_at, j.created_at) job_at,
    (SELECT COUNT(*) FROM execution_samples d WHERE d.execution_id = j.id) sampleCount,
    (SELECT id FROM assistant_sessions s WHERE s.project_id = p.id ORDER BY s.updated_at DESC, s.id DESC LIMIT 1) session_id
    FROM projects p LEFT JOIN executions j ON j.id = (SELECT id FROM executions WHERE project_id = p.id ORDER BY created_at DESC, id DESC LIMIT 1)
    ORDER BY p.id DESC`).all() as Row[];
  const selected = rows.map((row): Row => { const project = store.projectMetadata(row.id); return { ...row, updated_at: project?.updatedAtMs || 0, next_run_at: project?.nextRunAt }; }).filter(row => (!filter.projectId || row.id === filter.projectId) && (!filter.query || String(row.name).toLowerCase().includes(filter.query.toLowerCase())));
  const byId = new Map(selected.map(row => [row.id, row]));
  const attention: HomeActivity[] = [], active: HomeActivity[] = [];
  const projects: HomeProject[] = selected.map(row => {
    const diagnostics = parseDiagnostics(metadata(row.metadata).diagnostics);
    const findings = Object.entries(diagnostics?.counts || {}).filter(([, count]) => count > 0).map(([category]) => category.replaceAll("_", " "));
    if (row.status === "failed" || findings.length) attention.push({ id: `execution-${row.execution_id}`, projectId: row.id, project: row.name, title: `Execution #${row.execution_id}`, detail: row.status === "failed" ? "Latest execution failed" : `Access findings: ${findings.join(", ")}`, state: "attention", href: `/executions/${row.execution_id}/logs`, at: row.job_at });
    return { id: row.id, name: row.name, href: row.session_id ? `/projects/${row.id}/threads/${row.session_id}` : `/projects/${row.id}`, updatedAt: row.updated_at, nextRunAt: row.next_run_at ?? null, latestExecution: row.execution_id ? { id: row.execution_id, status: row.status, at: row.job_at, sampleCount: row.sampleCount } : null };
  });
  for (const row of sqlite.prepare("SELECT id, project_id, status, COALESCE(started_at, created_at) at FROM executions WHERE status IN ('running', 'queued') ORDER BY id DESC").all() as Row[]) {
    const project = byId.get(row.project_id); if (!project) continue;
    active.push({ id: `execution-${row.id}`, projectId: project.id, project: project.name, title: `Execution #${row.id}`, detail: "Crawler execution", state: row.status, href: `/executions/${row.id}/logs`, at: row.at });
  }
  const threads = sqlite.prepare(`SELECT s.id, s.project_id, s.title, s.updated_at,
    (SELECT metadata FROM assistant_messages m WHERE m.session_id = s.id AND m.role = 'assistant' ORDER BY m.id DESC LIMIT 1) metadata,
    (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id AND m.role = 'user' AND json_extract(m.metadata, '$.pending') = 1) pending
    FROM assistant_sessions s`).all() as Row[];
  for (const row of threads) {
    const project = byId.get(row.project_id); if (!project) continue;
    const running = runtime.assistantTurns.get(project.id)?.sessionId === row.id;
    const item = { id: `thread-${row.id}`, projectId: project.id, project: project.name, title: row.title || "Untitled thread", href: `/projects/${project.id}/threads/${row.id}`, at: row.updated_at };
    if (running || row.pending) active.push({ ...item, detail: running ? `Harness working${row.pending ? ` · ${row.pending} queued` : ""}` : `${row.pending} pending message${row.pending === 1 ? "" : "s"}`, state: running ? "running" : "queued" });
    const info = metadata(row.metadata);
    if (info.error && !info.stopped && !running && !row.pending) attention.push({ ...item, detail: String(info.error).slice(0, 240), state: "attention" });
  }
  attention.sort((a, b) => b.at - a.at); active.sort((a, b) => b.at - a.at);
  return { generatedAt: Date.now(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, counts: { projects: projects.length, attention: attention.length, running: active.filter(item => item.state === "running").length, queued: active.filter(item => item.state === "queued").length }, attention: attention.slice(0, 50), active: active.slice(0, 50), projects: projects.slice(0, 50), moreProjects: projects.length > 50 };
}

export function listStatusExecutions(args: { projectId?: number; status?: string; since?: string; until?: string; beforeId?: number } = {}) {
  const clauses: string[] = [], values: (string | number)[] = [];
  if (args.projectId) { clauses.push("j.project_id = ?"); values.push(args.projectId); }
  if (args.status) { clauses.push("j.status = ?"); values.push(args.status); }
  if (args.beforeId) { clauses.push("j.id < ?"); values.push(args.beforeId); }
  for (const [value, comparison] of [[args.since, ">="], [args.until, "<"]] as const) {
    if (value) {
      const timestamp = Date.parse(value); if (!Number.isFinite(timestamp)) throw new Error("Use an ISO date with timezone for since/until.");
      clauses.push(`COALESCE(j.finished_at, j.started_at, j.created_at) ${comparison} ?`); values.push(timestamp);
    }
  }
  const rows = sqlite.prepare(`SELECT j.id, j.project_id projectId, p.project_name project, j.status, j.created_at createdAt, j.started_at startedAt, j.finished_at finishedAt,
    (SELECT COUNT(*) FROM execution_samples d WHERE d.execution_id = j.id) sampleCount
    FROM executions j JOIN projects p ON p.id = j.project_id ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""} ORDER BY j.id DESC LIMIT 51`).all(...values) as ExecutionRow[];
  return { executions: rows.slice(0, 50).map(row => ({ ...row, href: `/executions/${row.id}/logs` })), nextBeforeId: rows.length > 50 ? rows[49].id : null };
}

export function inspectStatusExecution(executionId: number) {
  const job = store.getJob(executionId); if (!job) throw new Error("Execution not found.");
  const page = store.readLogs(executionId, { limit: 20 });
  const logs = page.logs;
  return { id: job.id, projectId: job.projectId, project: job.project, status: job.status, sampleCount: job.sampleCount, startedAt: job.startedAtMs, finishedAt: job.finishedAtMs,
    diagnostics: parseDiagnostics(job.metadata.diagnostics), logs: logs.map(log => ({ stream: log.stream, message: String(log.message).slice(0, 1000) })),
    truncated: page.hasMore || (page.retainedFrom ?? 1) > 1 || logs.some(log => String(log.message).length > 1000), href: `/executions/${job.id}/logs`, projectHref: `/projects/${job.projectId}` };
}

const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }], details: {} });
export function createStatusTools(projectId?: number) {
  return [
    defineTool({ name: "project_status", label: "Project statuses", description: "Read current project statuses, latest execution findings, active/queued threads and crawls, schedules, and project/thread links. Filter by project ID or a name substring. Unknown or missing diagnostics do not imply healthy data. Results are a timestamped snapshot with total counts; each list contains up to the 50 most recent entries. Narrow by project or name when truncated.", parameters: Type.Object({ projectId: Type.Optional(Type.Integer({ minimum: 1 })), query: Type.Optional(Type.String({ maxLength: 200 })) }), async execute(_id, args) { return result(homeOverview({ ...args, projectId: projectId ?? args.projectId })); } }),
    defineTool({ name: "list_executions", label: "Execution history", description: "Read execution history, optionally filtered by project, status, or since/until ISO timestamps. Dates filter the finished time, or start/queue time for unfinished runs. Up to 50 results; use nextBeforeId as beforeId for the next page.", parameters: Type.Object({ projectId: Type.Optional(Type.Integer({ minimum: 1 })), status: Type.Optional(Type.Union([Type.Literal("failed"), Type.Literal("succeeded"), Type.Literal("running"), Type.Literal("queued"), Type.Literal("cancelled")])), since: Type.Optional(Type.String()), until: Type.Optional(Type.String()), beforeId: Type.Optional(Type.Integer({ minimum: 1 })) }), async execute(_id, args) { return result(listStatusExecutions({ ...args, projectId: projectId ?? args.projectId })); } }),
    defineTool({ name: "inspect_execution", label: "Execution details", description: "Read execution status, Prometheus counters, bounded recent logs, preview sample count, and recorded access diagnostics. Null diagnostics means unavailable. Does not run a crawler or edit anything.", parameters: Type.Object({ executionId: Type.Integer({ minimum: 1 }) }), async execute(_id, args, signal) {
      if (projectId !== undefined && store.getJob(args.executionId)?.projectId !== projectId) throw new Error("Execution is outside this project.");
      const evidence = inspectStatusExecution(args.executionId);
      const job = store.getJob(args.executionId)!;
      const metrics = await executionPanel(job, "progress", executionRange(job), signal).catch(() => ({ message: "Prometheus is unavailable." }));
      return result({ ...evidence, metrics });
    } }),
  ];
}
