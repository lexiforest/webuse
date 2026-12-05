import { createHash } from "node:crypto";
import { sqlite, transaction } from "./db";
import { parseDiagnostics } from "./diagnostics";

export const monitorDefaults = { enabled: true, pollSeconds: 60, debounceSeconds: 20, staleMinutes: 30, timeoutSeconds: 90, maxToolCalls: 6, maxTokens: 24_000 };
export type MonitorConfig = typeof monitorDefaults;
export type Finding = { key: string; severity: number; resolved: boolean; message: string; executionId?: number };
export type MonitorReport = { findings: Finding[]; notes: string; followUp?: { minutes: number; afterNextRun: boolean; reason: string } };
export type MonitorRow = {
  project_id: number; observed: string; inspected: string; due_at: number | null; running: number;
  reasons: string; active_reasons: string; force: number; failures: number; retry_at: number; last_checked: number | null;
  last_error: string | null; notes: string; findings: string;
  follow_up_at: number | null; follow_up_after: number | null; follow_up_note: string; follow_up_version: number;
};

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS monitor_config (id integer PRIMARY KEY CHECK (id = 1), value text NOT NULL);
  CREATE TABLE IF NOT EXISTS monitor_projects (
    project_id integer PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    observed text NOT NULL DEFAULT '', inspected text NOT NULL DEFAULT '', due_at integer,
    running integer NOT NULL DEFAULT 0, reasons text NOT NULL DEFAULT '[]', active_reasons text NOT NULL DEFAULT '[]', force integer NOT NULL DEFAULT 0,
    failures integer NOT NULL DEFAULT 0, retry_at integer NOT NULL DEFAULT 0, last_checked integer, last_error text,
    notes text NOT NULL DEFAULT '', findings text NOT NULL DEFAULT '[]',
    follow_up_at integer, follow_up_after integer, follow_up_note text NOT NULL DEFAULT '', follow_up_version integer NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS monitor_due_idx ON monitor_projects(due_at);
  CREATE INDEX IF NOT EXISTS jobs_project_id_idx ON jobs(project_id, id);
`);

export function monitorConfig(): MonitorConfig {
  const row = sqlite.prepare("SELECT value FROM monitor_config WHERE id = 1").get() as { value: string } | undefined;
  return { ...monitorDefaults, ...JSON.parse(row?.value || "{}") };
}
export function validatedMonitorConfig(patch: unknown) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("Monitor settings must be an object.");
  const config = monitorConfig();
  const ranges = { pollSeconds: [10, 3600], debounceSeconds: [10, 30], staleMinutes: [1, 1440], timeoutSeconds: [10, 300], maxToolCalls: [1, 20], maxTokens: [4096, 200_000] };
  for (const [key, value] of Object.entries(patch)) {
    if (key === "enabled") { if (typeof value !== "boolean") throw new Error("Enabled must be a boolean."); config.enabled = value; }
    else {
      const range = ranges[key as keyof typeof ranges];
      if (!range || typeof value !== "number" || !Number.isSafeInteger(value) || value < range[0] || value > range[1]) throw new Error(`Invalid monitor setting: ${key}.`);
      config[key as keyof typeof ranges] = value;
    }
  }
  return config;
}
export function saveMonitorConfig(patch: unknown) {
  const config = validatedMonitorConfig(patch);
  sqlite.prepare("INSERT INTO monitor_config VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value").run(JSON.stringify(config));
  return config;
}

function ensureProject(id: number) {
  if (!Number.isSafeInteger(id) || id < 1 || !sqlite.prepare("SELECT id FROM projects WHERE id = ?").get(id)) throw new Error("Project not found.");
  sqlite.prepare("INSERT OR IGNORE INTO monitor_projects(project_id) VALUES (?)").run(id);
}
export function monitorRow(id: number) { return sqlite.prepare("SELECT * FROM monitor_projects WHERE project_id = ?").get(id) as MonitorRow | undefined; }
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Execution = { id: number; status: string; started_at: number | null; finished_at: number | null; created_at: number; metadata: string; items: number; activity_at: number };

/** A bounded evidence snapshot; clock ticks and ordinary log/item growth do not change its fingerprint. */
export function monitorEvidence(id: number, now = Date.now()) {
  const project = sqlite.prepare("SELECT id, name, cron, next_run_at FROM projects WHERE id = ?").get(id) as { id: number; name: string; cron: string | null; next_run_at: number | null } | undefined;
  if (!project) return undefined;
  const executions = sqlite.prepare(`SELECT j.id, j.status, j.started_at, j.finished_at, j.created_at, j.metadata,
    (SELECT COUNT(*) FROM data_items WHERE job_id = j.id) items,
    MAX(COALESCE(j.started_at, j.created_at), COALESCE((SELECT created_at FROM logs WHERE job_id = j.id ORDER BY id DESC LIMIT 1), 0),
      COALESCE((SELECT created_at FROM data_items WHERE job_id = j.id ORDER BY id DESC LIMIT 1), 0)) activity_at
    FROM jobs j WHERE project_id = ? ORDER BY id DESC LIMIT 12`).all(id) as Execution[];
  const runs = executions.map(run => {
    const metadata = JSON.parse(run.metadata || "{}");
    return { id: run.id, status: run.status, items: run.items, sample: !!metadata.assistantSample,
      finishedAt: run.finished_at, diagnostics: parseDiagnostics(metadata.diagnostics),
      stalled: run.status === "running" && now - run.activity_at >= monitorConfig().staleMinutes * 60_000 };
  });
  const latest = runs.find(run => ["failed", "succeeded"].includes(run.status));
  const previous = runs.filter(run => run.id !== latest?.id && !run.sample && run.status === "succeeded" && run.items > 0).slice(0, 5).map(run => run.items).sort((a, b) => a - b);
  const baseline = previous.length ? previous[Math.floor(previous.length / 2)] : undefined;
  const issues: string[] = [];
  if (latest?.status === "failed") issues.push("execution_failure");
  if (latest?.status === "succeeded" && latest.items === 0) issues.push("empty_output");
  if (latest?.status === "succeeded" && !latest.sample && baseline && baseline >= 5 && latest.items < baseline / 2) issues.push("record_drop");
  const relevant = runs.filter(run => run.id === latest?.id || run.status === "running");
  if (relevant.some(run => Object.values(run.diagnostics?.counts || {}).some(count => count > 0))) issues.push("access_findings");
  if (runs.some(run => run.stalled)) issues.push("possibly_stalled");
  const overdue = !!project.cron && project.next_run_at !== null && now - project.next_run_at >= monitorConfig().staleMinutes * 60_000;
  if (overdue) issues.push("schedule_overdue");
  const threads = sqlite.prepare(`SELECT s.id, m.id message_id FROM assistant_sessions s JOIN assistant_messages m ON m.id =
    (SELECT id FROM assistant_messages WHERE session_id = s.id AND role = 'assistant' ORDER BY id DESC LIMIT 1)
    WHERE s.project_id = ? AND json_extract(m.metadata, '$.error') IS NOT NULL
    AND COALESCE(json_extract(m.metadata, '$.stopped'), 0) = 0
    AND NOT EXISTS (SELECT 1 FROM assistant_messages n WHERE n.session_id = s.id AND n.id > m.id)
    ORDER BY m.id DESC LIMIT 5`).all(id) as { id: number; message_id: number }[];
  if (threads.length) issues.push("harness_error");
  const fingerprint = hash({ latest: latest && [latest.id, latest.status, latest.items],
    diagnostics: relevant.map(run => [run.id, Object.keys(run.diagnostics?.counts || {}).filter(key => run.diagnostics!.counts[key] > 0).sort()]),
    stalled: runs.filter(run => run.stalled).map(run => run.id), overdue: overdue ? project.next_run_at : null, threads });
  return { project, runs, baseline, issues, threads, fingerprint, generatedAt: now };
}
export type MonitorEvidence = NonNullable<ReturnType<typeof monitorEvidence>>;

function enqueue(id: number, reason: string, due: number, force = false) {
  const row = monitorRow(id)!;
  const reasons = [...new Set([...JSON.parse(row.reasons) as string[], reason])].slice(-8);
  sqlite.prepare("UPDATE monitor_projects SET due_at = MIN(COALESCE(due_at, ?), ?), reasons = ?, force = MAX(force, ?) WHERE project_id = ?")
    .run(due, due, JSON.stringify(reasons), Number(force), id);
}

/** Event handlers only persist a small queue entry; evidence collection happens after batching. */
export function queueMonitorEvent(id: number, now = Date.now()) {
  if (!monitorConfig().enabled) return;
  ensureProject(id);
  const row = monitorRow(id)!;
  enqueue(id, "workspace_changed", Math.max(now + monitorConfig().debounceSeconds * 1000, (row.last_checked || 0) + 15 * 60_000));
}

export function observeMonitorProject(id: number, now = Date.now()) {
  if (!monitorConfig().enabled) return;
  const evidence = monitorEvidence(id, now); if (!evidence) return;
  ensureProject(id);
  transaction(() => {
    const row = monitorRow(id)!;
    const open = (JSON.parse(row.findings) as Finding[]).some(finding => !finding.resolved);
    if (evidence.fingerprint !== row.observed) {
      sqlite.prepare("UPDATE monitor_projects SET observed = ? WHERE project_id = ?").run(evidence.fingerprint, id);
      if (evidence.issues.length || open) enqueue(id, "workspace_changed", Math.max(now + monitorConfig().debounceSeconds * 1000, (row.last_checked || 0) + 15 * 60_000));
    }
    const completedNextRun = row.follow_up_after !== null && evidence.runs.some(run => run.id > row.follow_up_after! && ["failed", "succeeded", "cancelled"].includes(run.status));
    if (!row.running && row.follow_up_at !== null && (row.follow_up_at <= now || completedNextRun)) enqueue(id, "follow_up", now, true);
  })();
}

export function requestMonitorCheck(id: number, now = Date.now()) {
  ensureProject(id);
  if (!monitorConfig().enabled) throw new Error("Enable Webie monitoring first.");
  transaction(() => { enqueue(id, "user_requested", now, true); sqlite.prepare("UPDATE monitor_projects SET retry_at = 0 WHERE project_id = ?").run(id); })();
}
export function scheduleMonitorFollowUp(id: number, minutes: number, afterNextRun: boolean, reason: string, now = Date.now()) {
  ensureProject(id);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 10080 || typeof afterNextRun !== "boolean" || !reason.trim() || reason.length > 500) throw new Error("Follow-up needs a reason and a deadline between 1 minute and 7 days.");
  const last = sqlite.prepare("SELECT COALESCE(MAX(id), 0) id FROM jobs WHERE project_id = ?").get(id) as { id: number };
  const pending = withoutFollowUp(monitorRow(id)!);
  sqlite.prepare("UPDATE monitor_projects SET follow_up_at = ?, follow_up_after = ?, follow_up_note = ?, follow_up_version = follow_up_version + 1, reasons = ?, due_at = ?, force = ?, active_reasons = ? WHERE project_id = ?")
    .run(now + minutes * 60_000, afterNextRun ? last.id : null, reason.trim(), ...pending, id);
}
function withoutFollowUp(row: MonitorRow): [string, number | null, number, string] {
  const reasons = (JSON.parse(row.reasons) as string[]).filter(reason => reason !== "follow_up");
  return [JSON.stringify(reasons), reasons.length ? row.due_at : null, reasons.length ? row.force : 0,
    JSON.stringify((JSON.parse(row.active_reasons) as string[]).filter(reason => reason !== "follow_up"))];
}
export function cancelMonitorFollowUp(id: number) {
  ensureProject(id);
  sqlite.prepare("UPDATE monitor_projects SET follow_up_at = NULL, follow_up_after = NULL, follow_up_note = '', follow_up_version = follow_up_version + 1, reasons = ?, due_at = ?, force = ?, active_reasons = ? WHERE project_id = ?")
    .run(...withoutFollowUp(monitorRow(id)!), id);
}

export function recoverMonitor() {
  // Investigations are read-only and may restart. Advice and completion commit together below.
  transaction(() => {
    for (const row of sqlite.prepare("SELECT * FROM monitor_projects WHERE running = 1").all() as MonitorRow[]) {
      const reasons = [...new Set([...JSON.parse(row.active_reasons), ...JSON.parse(row.reasons)])];
      sqlite.prepare("UPDATE monitor_projects SET running = 0, due_at = ?, force = ?, reasons = ? WHERE project_id = ?")
        .run(reasons.length ? row.due_at ?? 0 : null, Number(reasons.length > 0), JSON.stringify(reasons), row.project_id);
    }
  })();
}
export function claimMonitorCheck(now = Date.now()) {
  return transaction(() => {
    const row = sqlite.prepare("SELECT * FROM monitor_projects WHERE running = 0 AND due_at <= ? AND retry_at <= ? ORDER BY force DESC, due_at, project_id LIMIT 1").get(now, now) as MonitorRow | undefined;
    if (!row) return;
    const evidence = monitorEvidence(row.project_id, now); if (!evidence) return;
    if (!row.force && (evidence.fingerprint === row.inspected || (!evidence.issues.length && !(JSON.parse(row.findings) as Finding[]).some(finding => !finding.resolved)))) {
      sqlite.prepare("UPDATE monitor_projects SET due_at = NULL, reasons = '[]' WHERE project_id = ?").run(row.project_id);
      return;
    }
    sqlite.prepare("UPDATE monitor_projects SET running = 1, due_at = NULL, active_reasons = reasons, reasons = '[]', force = 0 WHERE project_id = ?").run(row.project_id);
    return { row, evidence };
  })();
}
export type MonitorCheck = NonNullable<ReturnType<typeof claimMonitorCheck>>;

export function finishMonitorCheck(check: MonitorCheck, report: MonitorReport, now = Date.now()) {
  const current = monitorEvidence(check.row.project_id, now);
  transaction(() => {
    const row = monitorRow(check.row.project_id); if (!row) return;
    if (!current || current.fingerprint !== check.evidence.fingerprint) {
      sqlite.prepare("UPDATE monitor_projects SET running = 0 WHERE project_id = ?").run(row.project_id);
      for (const reason of JSON.parse(check.row.reasons) as string[]) {
        if (reason !== "follow_up" || row.follow_up_version === check.row.follow_up_version) enqueue(row.project_id, reason, now + monitorConfig().debounceSeconds * 1000, !!check.row.force);
      }
      enqueue(row.project_id, "workspace_changed", now + monitorConfig().debounceSeconds * 1000);
      return; // Do not publish advice about a snapshot superseded during investigation.
    }
    const findings = new Map((JSON.parse(row.findings) as Finding[]).map(finding => [finding.key, finding]));
    const notifications: Finding[] = [];
    for (const finding of report.findings) {
      const previous = findings.get(finding.key);
      if ((!finding.resolved && (!previous || previous.resolved || finding.severity > previous.severity)) || (finding.resolved && previous && !previous.resolved)) notifications.push(finding);
      // Keep the notified severity until recovery, avoiding repeated down/up notifications for the same issue.
      findings.set(finding.key, { ...finding, severity: !finding.resolved && previous && !previous.resolved ? Math.max(previous.severity, finding.severity) : finding.severity });
    }
    if (notifications.length) {
      const content = notifications.map(finding => `${finding.resolved ? "Recovered: " : ""}${finding.message}\n\n[Project](/projects/${row.project_id})${finding.executionId ? ` · [Execution #${finding.executionId}](/logs?execution_id=${finding.executionId})` : ""}`).join("\n\n---\n\n");
      sqlite.prepare("INSERT INTO home_messages(role, content, metadata, created_at) VALUES ('assistant', ?, ?, ?)")
        .run(content, JSON.stringify({ monitor: true, projectId: row.project_id }), now);
    }
    sqlite.prepare("UPDATE monitor_projects SET inspected = ?, running = 0, failures = 0, retry_at = 0, last_error = NULL, last_checked = ?, notes = ?, findings = ? WHERE project_id = ?")
      .run(check.evidence.fingerprint, now, report.notes, JSON.stringify([...findings.values()].slice(-20)), row.project_id);
    // A user may have replaced/cancelled the follow-up while the model was working.
    if (row.follow_up_version === check.row.follow_up_version) {
      const followedUp = (JSON.parse(check.row.reasons) as string[]).includes("follow_up");
      if (followedUp) cancelMonitorFollowUp(row.project_id);
      if (report.followUp && (row.follow_up_at === null || followedUp)) {
        scheduleMonitorFollowUp(row.project_id, report.followUp.minutes, report.followUp.afterNextRun, report.followUp.reason, now);
      }
    }
  })();
}
export function failMonitorCheck(check: MonitorCheck, interrupted: boolean, now = Date.now()) {
  const row = monitorRow(check.row.project_id); if (!row) return;
  const reasons = (JSON.parse(check.row.reasons) as string[]).filter(reason => reason !== "follow_up" || row.follow_up_version === check.row.follow_up_version);
  const failures = row.failures + (interrupted ? 0 : 1);
  const retryAt = interrupted ? now : now + Math.min(3600_000, 60_000 * 2 ** Math.min(failures - 1, 6));
  transaction(() => {
    for (const reason of reasons) enqueue(row.project_id, reason, retryAt, true);
    sqlite.prepare("UPDATE monitor_projects SET running = 0, failures = ?, retry_at = ?, last_error = ? WHERE project_id = ?")
      .run(failures, reasons.length ? retryAt : 0, interrupted || !reasons.length ? null : "Investigation failed or reached its limit. Retrying with backoff.", row.project_id);
  })();
}

export function monitorStatus(projectId?: number, limit = -1) {
  const projects = sqlite.prepare(`SELECT p.id, p.name, m.running, m.due_at, m.retry_at, m.last_checked, m.last_error,
    m.follow_up_at, m.follow_up_after, m.follow_up_note, m.findings FROM projects p LEFT JOIN monitor_projects m ON m.project_id = p.id
    WHERE (? IS NULL OR p.id = ?) ORDER BY p.id LIMIT ?`).all(projectId ?? null, projectId ?? null, limit);
  return { config: monitorConfig(), projects };
}
