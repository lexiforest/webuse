import { databasePath, sqlite, transaction } from "./db";
import { type ThinkingLevel } from "../thinking";
import type { AssistantQuestion, QuestionAnswer } from "../assistant-question";
import { nextCronTime, validCron } from "./cron";
import { basename } from "node:path";
import { randomUUID } from "node:crypto";
import { runtime } from "./runtime";
import { watchedWorkspace } from "./workspace-watch";
import { lstatSync, renameSync } from "node:fs";
import { defaultPanels, panelSelection } from "../monitoring";
import { assertWorkspaceIdle, initializeWorkspace, initializeConversionWorkspace, projectDirectory, readWorkspace, workspaceDisplayPath, writeWorkspace, WorkspaceConflict, type ProjectFile } from "./workspace";
export type { ProjectFile } from "./workspace";

type Row = Record<string, unknown>;
export type ProjectInput = {
  name: string;
  target: string;
  cron?: string;
  crawlCommand?: string;
  config?: Record<string, unknown>;
  files?: ProjectFile[];
  revision?: string;
};

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function provisionalTitle(prompt: string) {
  const title = prompt.split("\n", 1)[0].replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim() || "New crawler";
  return title.length > 56 ? `${title.slice(0, 53).trimEnd()}...` : title;
}

function setTitlePending(sessionId: number, pending: boolean) {
  sqlite.prepare("UPDATE assistant_messages SET metadata = json_set(COALESCE(metadata, '{}'), '$.titlePending', json(?)) WHERE id = (SELECT id FROM assistant_messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1)").run(JSON.stringify(pending), sessionId);
}

function displayDate(value: unknown) {
  return typeof value === "number" && value ? new Date(value).toISOString().replace("T", " ").slice(0, 16) : "";
}

function displayDuration(start: unknown, finish: unknown) {
  if (typeof start !== "number") return "";
  const seconds = Math.max(0, Math.round(((typeof finish === "number" ? finish : Date.now()) - start) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

function projectRow(row: Row) {
  return {
    id: row.id as number,
    name: row.name as string,
    target: (row.target as string) || "",
    cron: (row.cron as string) || "",
    crawlCommand: (row.crawl_command as string) || "",
    nextExecutionAt: displayDate(row.next_run_at),
    status: (row.status as string) || "Ready",
    updatedAt: displayDate(row.updated_at),
    workspacePath: projectDirectory(row.workspace_path as string),
    workspaceDisplayPath: workspaceDisplayPath(projectDirectory(row.workspace_path as string)),
  };
}

function sessionRow(row: Row) {
  return { id: Number(row.id), projectId: Number(row.project_id), title: String(row.title || "New thread"), thinkingLevel: row.thinking_level as ThinkingLevel };
}

function jobRow(row: Row) {
  const metadata = parseJson<Record<string, unknown>>(row.metadata, {});
  if (typeof metadata.workspacePath === "string") metadata.workspacePath = projectDirectory(metadata.workspacePath);
  return {
    id: row.id as number,
    projectId: row.project_id as number,
    project: row.project as string,
    status: row.status as "queued" | "running" | "pausing" | "paused" | "succeeded" | "failed" | "cancelled",
    command: row.command as string,
    startedAt: displayDate((row.started_at as number) || row.created_at),
    finishedAt: displayDate(row.finished_at),
    startedAtMs: Number(row.started_at || row.created_at),
    finishedAtMs: row.finished_at ? Number(row.finished_at) : null,
    duration: displayDuration(row.started_at, row.finished_at),
    items: Number(row.items || 0),
    metadata,
  };
}

function storedJobMetadata(id: number, metadata: Record<string, unknown>) {
  const row = sqlite.prepare("SELECT j.metadata, p.workspace_path FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.id = ?").get(id) as Row | undefined;
  return JSON.stringify({ ...parseJson(row?.metadata, {}), ...metadata, workspacePath: row?.workspace_path });
}

export const store = {
  databasePath,
  monitoringInstance() {
    sqlite.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('monitoring-instance', ?, ?)").run(randomUUID(), Date.now());
    return String((sqlite.prepare("SELECT value FROM settings WHERE key = 'monitoring-instance'").get() as Row).value);
  },
  monitoringPanels(projectId: number) {
    const row = sqlite.prepare("SELECT panels FROM monitoring_preferences WHERE project_id = ?").get(projectId) as Row | undefined;
    return row ? panelSelection(parseJson(row.panels, defaultPanels)) : [...defaultPanels];
  },
  saveMonitoringPanels(projectId: number, panels: unknown) {
    const value = panelSelection(panels);
    sqlite.prepare("INSERT INTO monitoring_preferences (project_id, panels) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET panels = excluded.panels").run(projectId, JSON.stringify(value));
    return value;
  },
  listProjects() {
    return (sqlite.prepare(`SELECT p.*, COALESCE((SELECT status FROM jobs WHERE project_id = p.id ORDER BY created_at DESC LIMIT 1), 'Ready') status FROM projects p ORDER BY updated_at DESC, id DESC`).all() as Row[]).map(projectRow);
  },
  getProject(id: number, editor?: { force: boolean }) {
    const row = sqlite.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
    if (!row) return undefined;
    const project = projectRow(row);
    const workspace = editor ? watchedWorkspace(project.workspacePath, editor.force) : readWorkspace(project.workspacePath);
    return { ...project, config: parseJson<Record<string, unknown> | undefined>(row.config, undefined), ...workspace };
  },
  createProject(value: ProjectInput, source?: { directory: string; revision: string }) {
    projectDirectory(value.name);
    if (sqlite.prepare("SELECT 1 FROM projects WHERE name = ?").get(value.name)) throw new WorkspaceConflict("A project with this name already exists. Choose another name.");
    const now = Date.now();
    const cron = value.cron?.trim() || null;
    // Allocate IDs durably; workspace names are never silently suffixed or reused.
    const result = sqlite.prepare(`INSERT INTO projects (name, target, config, cron, next_run_at, created_at, updated_at, crawl_command, workspace_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')`).run(
      value.name, value.target, value.config ? JSON.stringify(value.config) : null, cron, cron ? nextCronTime(cron, now) : null, now, now, value.crawlCommand?.trim() || "",
    );
    const id = Number(result.lastInsertRowid);
    try {
      if (source) initializeConversionWorkspace(value.name, source);
      else initializeWorkspace(value.name, value.files || []);
      sqlite.prepare("UPDATE projects SET workspace_path = ? WHERE id = ?").run(value.name, id);
    } catch (error) {
      sqlite.prepare("DELETE FROM projects WHERE id = ?").run(id);
      throw error;
    }
    return this.getProject(id)!;
  },
  createHarnessProject(prompt: string, thinkingLevel: ThinkingLevel = "medium", projectName?: string) {
    const name = projectName?.trim() || provisionalTitle(prompt);
    const target = prompt.match(/https?:\/\/[^\s<>"')\]]+/i)?.[0]?.replace(/[.,;:!?]+$/, "") || "Generated from prompt";
    const project = this.createProject({ name, target, files: [{ path: "webuse.yaml", content: `name: ${JSON.stringify(name)}\nspiders: {}\n` }] });
    const session = this.getOrCreateSession(project.id)!;
    this.setAssistantThinking(session.id, thinkingLevel);
    this.appendMessage(session.id, "user", prompt, { pending: true });
    return project;
  },
  updateProject(id: number, input: ProjectInput) {
    assertWorkspaceIdle(id);
    const current = this.getProject(id);
    if (!current) return undefined;
    const renamed = input.name !== current.name;
    const root = renamed ? projectDirectory(input.name) : current.workspacePath;
    if (renamed) {
      if (sqlite.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND status IN ('queued', 'running', 'pausing', 'paused')").get(id)) throw new WorkspaceConflict("Finish or cancel queued, running, or paused executions before renaming this project.");
      if (sqlite.prepare("SELECT 1 FROM projects WHERE name = ? AND id != ?").get(input.name, id)) throw new WorkspaceConflict("A project with this name already exists.");
      try { lstatSync(root); throw new WorkspaceConflict("A project folder with this name already exists."); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    writeWorkspace(current.workspacePath, input.files || [], input.revision || "");
    const now = Date.now();
    const cron = input.cron?.trim() || null;
    if (renamed) { runtime.workspaceWatches?.close(current.workspacePath); renameSync(current.workspacePath, root); }
    try {
      transaction(() => {
        sqlite.prepare(`UPDATE projects SET name = ?, target = ?, config = ?, cron = ?, next_run_at = ?, updated_at = ?, crawl_command = ?, workspace_path = ? WHERE id = ?`).run(
          input.name, input.target, input.config ? JSON.stringify(input.config) : null, cron, cron ? nextCronTime(cron, now) : null, now, input.crawlCommand?.trim() || "", basename(root), id,
        );
        if (renamed) {
          sqlite.prepare("UPDATE jobs SET metadata = json_set(metadata, '$.workspacePath', ?) WHERE project_id = ? AND json_extract(metadata, '$.workspacePath') = ?").run(basename(root), id, basename(current.workspacePath));
          for (const state of sqlite.prepare("SELECT a.session_id, a.entries FROM assistant_state a JOIN assistant_sessions s ON s.id = a.session_id WHERE s.project_id = ?").all(id) as { session_id: number; entries: string }[]) {
            const entries = JSON.parse(state.entries);
            this.saveAssistantState(state.session_id, entries);
          }
        }
      })();
    } catch (error) {
      if (renamed) renameSync(root, current.workspacePath);
      throw error;
    }
    return this.getProject(id);
  },
  saveWorkspace(id: number, files: ProjectFile[], revision: string) {
    assertWorkspaceIdle(id);
    const project = this.getProject(id);
    if (!project) return undefined;
    writeWorkspace(project.workspacePath, files, revision);
    return this.getProject(id);
  },
  updateProjectSettings(id: number, patch: { target?: string; cron?: string; crawlCommand?: string }) {
    // Metadata-only updates are safe during the project's own assistant turn.
    // Renames move the workspace and still require updateProject's idle checks.
    for (const [key, value] of Object.entries(patch)) {
      if (!["target", "cron", "crawlCommand"].includes(key) || typeof value !== "string") throw new Error("Settings must contain only target, cron, and crawlCommand strings.");
    }
    if (patch.cron?.trim() && !validCron(patch.cron)) throw new Error("Project cron must be a valid five-field cron expression (UTC).");
    if (patch.crawlCommand !== undefined && (patch.crawlCommand.length > 16_000 || patch.crawlCommand.includes("\0"))) throw new Error("Crawl command must be text under 16,000 characters without null bytes.");
    const row = sqlite.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
    if (!row) return undefined;
    const cron = patch.cron === undefined ? (row.cron as string | null) : patch.cron.trim() || null;
    const nextRun = cron === row.cron ? row.next_run_at as number | null : cron ? nextCronTime(cron) : null;
    const target = patch.target?.trim() ?? String(row.target || "");
    const command = patch.crawlCommand?.trim() ?? String(row.crawl_command || "");
    const now = Date.now();
    sqlite.prepare("UPDATE projects SET target = ?, cron = ?, next_run_at = ?, crawl_command = ?, updated_at = ? WHERE id = ?")
      .run(target, cron, nextRun, command, now, id);
    return projectRow({ ...row, target, cron, next_run_at: nextRun, crawl_command: command, updated_at: now });
  },
  deleteProject(id: number) {
    assertWorkspaceIdle(id);
    if (sqlite.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND status IN ('running', 'pausing')").get(id)) throw new Error("Cancel the running project before deleting it.");
    const project = sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(id) as Row | undefined;
    transaction(() => {
      for (const row of sqlite.prepare("SELECT id FROM jobs WHERE project_id = ?").all(id) as { id: number }[]) {
        sqlite.prepare("DELETE FROM logs WHERE job_id = ?").run(row.id);
        sqlite.prepare("DELETE FROM data_items WHERE job_id = ?").run(row.id);
      }
      sqlite.prepare("DELETE FROM jobs WHERE project_id = ?").run(id);
      sqlite.prepare("DELETE FROM projects WHERE id = ?").run(id);
    })();
    if (project) runtime.workspaceWatches?.close(projectDirectory(project.workspace_path as string));
  },
  listJobs(projectId?: number, limit = -1) {
    const condition = projectId ? "WHERE j.project_id = ?" : "";
    return (sqlite.prepare(`SELECT j.*, p.name project, COUNT(d.id) items FROM jobs j JOIN projects p ON p.id = j.project_id LEFT JOIN data_items d ON d.job_id = j.id ${condition} GROUP BY j.id ORDER BY j.created_at DESC, j.id DESC LIMIT ?`).all(...(projectId ? [projectId] : []), limit) as Row[]).map(jobRow);
  },
  getJob(id: number) {
    const row = sqlite.prepare(`SELECT j.*, p.name project, COUNT(d.id) items FROM jobs j JOIN projects p ON p.id = j.project_id LEFT JOIN data_items d ON d.job_id = j.id WHERE j.id = ? GROUP BY j.id`).get(id) as Row | undefined;
    return row ? jobRow(row) : undefined;
  },
  firstSampleRecordsAge(projectId: number, jobId: number) {
    try {
      const previous = sqlite.prepare("SELECT 1 FROM jobs j WHERE j.project_id = ? AND j.id != ? AND j.status = 'succeeded' AND json_extract(j.metadata, '$.assistantSample') IS NOT NULL AND EXISTS (SELECT 1 FROM data_items d WHERE d.job_id = j.id) LIMIT 1").get(projectId, jobId);
      const project = sqlite.prepare("SELECT created_at FROM projects WHERE id = ?").get(projectId) as { created_at: number } | undefined;
      return !previous && project ? Date.now() - project.created_at : undefined;
    } catch { return undefined; }
  },
  createJob(projectId: number, metadata: Record<string, unknown> = {}) {
    const project = sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(projectId) as Row | undefined;
    if (!project) return undefined;
    if (sqlite.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND status IN ('pausing', 'paused')").get(projectId)) throw new Error("Resume or cancel the paused execution before starting another crawl in this project.");
    const now = Date.now();
    const result = sqlite.prepare("INSERT INTO jobs (project_id, status, command, metadata, created_at, updated_at) VALUES (?, 'queued', ?, ?, ?, ?)").run(projectId, `python -m webuse.cli crawl project:${projectId}`, JSON.stringify({ ...metadata, workspacePath: project.workspace_path }), now, now);
    return this.getJob(Number(result.lastInsertRowid));
  },
  claimJob() {
    return transaction(() => {
      const queued = sqlite.prepare("SELECT j.id FROM jobs j WHERE j.status = 'queued' AND NOT EXISTS (SELECT 1 FROM jobs other WHERE other.project_id = j.project_id AND other.status IN ('running', 'pausing', 'paused')) ORDER BY j.created_at, j.id LIMIT 1").get() as { id: number } | undefined;
      if (!queued) return undefined;
      const now = Date.now();
      sqlite.prepare("UPDATE jobs SET status = 'running', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?").run(now, now, queued.id);
      return this.getJob(queued.id);
    })();
  },
  updateJobCommand(id: number, command: string) { sqlite.prepare("UPDATE jobs SET command = ?, updated_at = ? WHERE id = ?").run(command, Date.now(), id); },
  updateJobMetadata(id: number, metadata: Record<string, unknown>) {
    sqlite.prepare("UPDATE jobs SET metadata = ? WHERE id = ?").run(storedJobMetadata(id, metadata), id);
    if (metadata.diagnostics && runtime.monitor.notify) { const job = sqlite.prepare("SELECT project_id FROM jobs WHERE id = ?").get(id); if (job) runtime.monitor.notify(Number(job.project_id)); }
  },
  finishJob(id: number, status: string, metadata: Record<string, unknown> = {}) {
    const now = Date.now(); sqlite.prepare("UPDATE jobs SET status = ?, finished_at = ?, metadata = ?, updated_at = ? WHERE id = ?").run(status, now, storedJobMetadata(id, metadata), now, id);
    if (runtime.monitor.notify) { const job = sqlite.prepare("SELECT project_id FROM jobs WHERE id = ?").get(id); if (job) runtime.monitor.notify(Number(job.project_id)); }
  },
  cancelQueuedJob(id: number) { const now = Date.now(); return sqlite.prepare("UPDATE jobs SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'paused')").run(now, now, id).changes > 0; },
  updateJobStatus(id: number, from: string, to: string) {
    return sqlite.prepare("UPDATE jobs SET status = ?, finished_at = NULL, updated_at = ? WHERE id = ? AND status = ?").run(to, Date.now(), id, from).changes > 0;
  },
  pauseJob(id: number, metadata: Record<string, unknown> = {}) {
    return transaction(() => {
      const changed = sqlite.prepare("UPDATE jobs SET status = 'paused', finished_at = NULL, updated_at = ? WHERE id = ? AND status IN ('queued', 'pausing')").run(Date.now(), id).changes > 0;
      if (changed) this.updateJobMetadata(id, metadata);
      return changed;
    })();
  },
  appendLog(jobId: number, stream: "stdout" | "stderr", message: string) { sqlite.prepare("INSERT INTO logs (job_id, stream, message, created_at) VALUES (?, ?, ?, ?)").run(jobId, stream, message, Date.now()); },
  listLogs(jobId?: number, limit = 100, offset = 0) {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const rows = (jobId ? sqlite.prepare("SELECT * FROM logs WHERE job_id = ? ORDER BY created_at, id LIMIT ? OFFSET ?").all(jobId, safeLimit, Math.max(offset, 0)) : sqlite.prepare("SELECT * FROM logs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?").all(safeLimit, Math.max(offset, 0))) as Row[];
    return rows.map(row => ({ id: row.id, jobId: row.job_id, stream: row.stream, message: row.message, time: new Date(row.created_at as number).toLocaleTimeString("en-GB") }));
  },
  countLogs(jobId?: number) {
    const row = (jobId ? sqlite.prepare("SELECT COUNT(*) total FROM logs WHERE job_id = ?").get(jobId) : sqlite.prepare("SELECT COUNT(*) total FROM logs").get()) as Row;
    return Number(row.total || 0);
  },
  insertDataItem(jobId: number, item: Record<string, unknown>) { sqlite.prepare("INSERT INTO data_items (job_id, url, item, created_at) VALUES (?, ?, ?, ?)").run(jobId, typeof item.url === "string" ? item.url : null, JSON.stringify(item), Date.now()); },
  clearDataItems(jobId: number) { sqlite.prepare("DELETE FROM data_items WHERE job_id = ?").run(jobId); },
  listDataItems(jobId?: number, limit = -1) {
    const rows = (jobId ? sqlite.prepare("SELECT * FROM data_items WHERE job_id = ? ORDER BY id LIMIT ?").all(jobId, limit) : sqlite.prepare("SELECT * FROM data_items ORDER BY created_at DESC, id DESC LIMIT 500").all()) as Row[];
    return rows.map(row => ({ id: row.id, jobId: row.job_id, url: row.url || "", item: parseJson(row.item, {}), createdAt: displayDate(row.created_at) }));
  },
  enqueueDueJobs(now = Date.now()) {
    const due = sqlite.prepare("SELECT id, cron FROM projects WHERE cron IS NOT NULL AND cron != '' AND next_run_at <= ? ORDER BY next_run_at, id").all(now) as { id: number; cron: string }[];
    for (const project of due) {
      sqlite.prepare("UPDATE projects SET next_run_at = ?, updated_at = ? WHERE id = ?").run(nextCronTime(project.cron, now), now, project.id);
      if (!sqlite.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND status IN ('queued', 'running', 'pausing', 'paused')").get(project.id)) this.createJob(project.id, { scheduled: true, cron: project.cron, scheduledAt: now });
    }
  },
  reconcileRunningJobs() {
    for (const row of sqlite.prepare("SELECT id FROM jobs WHERE status IN ('running', 'pausing')").all() as { id: number }[]) this.appendLog(row.id, "stderr", "Node orchestrator restarted while this crawl was running");
    const now = Date.now();
    sqlite.prepare("UPDATE jobs SET status = 'failed', finished_at = ?, updated_at = ? WHERE status IN ('running', 'pausing')").run(now, now);
  },
  getSettings() { return parseJson<Record<string, unknown>>((sqlite.prepare("SELECT value FROM settings WHERE key = 'settings'").get() as Row | undefined)?.value, {}); },
  saveSettings(settings: Record<string, unknown>) { sqlite.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('settings', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(JSON.stringify(settings), Date.now()); },
  getAssistantState(sessionId: number): unknown[] {
    const entries = parseJson<Row[]>((sqlite.prepare("SELECT entries FROM assistant_state WHERE session_id = ?").get(sessionId) as Row | undefined)?.entries, []);
    return entries.map(entry => entry.type === "session" ? { ...entry, cwd: projectDirectory(entry.cwd as string) } : entry);
  },
  saveAssistantState(sessionId: number, entries: unknown[]) {
    const project = sqlite.prepare("SELECT p.workspace_path FROM projects p JOIN assistant_sessions s ON s.project_id = p.id WHERE s.id = ?").get(sessionId) as Row | undefined;
    if (!project) throw new Error("Conversation not found.");
    const stored = entries.map(entry => entry && typeof entry === "object" && "type" in entry && entry.type === "session" ? { ...entry, cwd: project.workspace_path } : entry);
    sqlite.prepare("INSERT INTO assistant_state (session_id, entries) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET entries = excluded.entries").run(sessionId, JSON.stringify(stored));
  },
  listSessions(projectId: number) {
    return (sqlite.prepare("SELECT * FROM assistant_sessions WHERE project_id = ? ORDER BY updated_at DESC, id DESC").all(projectId) as Row[]).map(sessionRow);
  },
  getSession(sessionId: number, projectId?: number) {
    const row = sqlite.prepare("SELECT * FROM assistant_sessions WHERE id = ?").get(sessionId) as Row | undefined;
    return row && (projectId === undefined || row.project_id === projectId) ? sessionRow(row) : undefined;
  },
  createSession(projectId: number, title?: string) {
    if (!sqlite.prepare("SELECT id FROM projects WHERE id = ?").get(projectId)) throw new Error("Project not found.");
    const now = Date.now();
    const result = sqlite.prepare("INSERT INTO assistant_sessions (project_id, title, thinking_level, title_pending, created_at, updated_at) VALUES (?, ?, 'medium', ?, ?, ?)").run(projectId, title?.trim() || "New thread", title?.trim() ? 0 : 1, now, now);
    return this.getSession(Number(result.lastInsertRowid))!;
  },
  getOrCreateSession(projectId: number) {
    return this.listSessions(projectId)[0] ?? (sqlite.prepare("SELECT id FROM projects WHERE id = ?").get(projectId) ? this.createSession(projectId) : undefined);
  },
  deleteSession(sessionId: number) {
    sqlite.prepare("DELETE FROM assistant_sessions WHERE id = ?").run(sessionId);
  },
  nextQueuedMessage(projectId: number) {
    const row = sqlite.prepare("SELECT m.id, m.session_id FROM assistant_messages m JOIN assistant_sessions s ON s.id = m.session_id WHERE s.project_id = ? AND m.role = 'user' AND json_extract(m.metadata, '$.pending') = 1 AND json_extract(m.metadata, '$.queued') = 1 ORDER BY m.id LIMIT 1").get(projectId) as Row | undefined;
    return row ? { id: Number(row.id), sessionId: Number(row.session_id) } : undefined;
  },
  getAssistantThinking(sessionId: number): ThinkingLevel {
    const row = sqlite.prepare("SELECT thinking_level FROM assistant_sessions WHERE id = ?").get(sessionId) as Row | undefined;
    if (!row) throw new Error("Conversation not found.");
    return row.thinking_level as ThinkingLevel;
  },
  setAssistantThinking(sessionId: number, thinkingLevel: ThinkingLevel) {
    sqlite.prepare("UPDATE assistant_sessions SET thinking_level = ? WHERE id = ?").run(thinkingLevel, sessionId);
  },
  sessionTitlePrompt(sessionId: number) {
    const row = sqlite.prepare("SELECT title_pending FROM assistant_sessions WHERE id = ?").get(sessionId) as Row | undefined;
    if (!row?.title_pending) return undefined;
    return (sqlite.prepare("SELECT content FROM assistant_messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1").get(sessionId) as Row | undefined)?.content as string | undefined;
  },
  renameSession(sessionId: number, title: string, expectedName: string) {
    const changed = sqlite.prepare("UPDATE assistant_sessions SET title = ?, title_pending = 0, updated_at = ? WHERE id = ? AND title = ?").run(title, Date.now(), sessionId, expectedName);
    if (changed.changes) setTitlePending(sessionId, false);
    return !!changed.changes;
  },
  listMessages(sessionId: number) { return (sqlite.prepare("SELECT * FROM assistant_messages WHERE session_id = ? ORDER BY created_at, id").all(sessionId) as Row[]).map(row => ({ id: row.id as number, sessionId: row.session_id as number, role: row.role as "user" | "assistant", content: row.content as string, metadata: parseJson<Record<string, unknown>>(row.metadata, {}) })); },
  getAssistantQuestion(sessionId: number, questionId: string) {
    const row = sqlite.prepare("SELECT metadata FROM assistant_messages WHERE session_id = ? AND json_extract(metadata, '$.question.id') = ?").get(sessionId, questionId) as Row | undefined;
    return row ? parseJson<{ question?: AssistantQuestion }>(row.metadata, {}).question : undefined;
  },
  answerAssistantQuestion(sessionId: number, questionId: string, answer: QuestionAnswer) {
    return !!sqlite.prepare("UPDATE assistant_messages SET metadata = json_set(metadata, '$.question.answer', json(?)) WHERE session_id = ? AND json_extract(metadata, '$.question.id') = ? AND json_extract(metadata, '$.question.answer') IS NULL")
      .run(JSON.stringify(answer), sessionId, questionId).changes;
  },
  assistantCompletions(after?: number) {
    const latest = Number((sqlite.prepare("SELECT COALESCE(MAX(id), 0) id FROM assistant_messages").get() as Row).id);
    if (after === undefined) return { cursor: latest, completions: [] };
    const rows = sqlite.prepare(`SELECT m.id, m.metadata, s.id session_id, s.title thread_title, p.id project_id, p.name project
      FROM assistant_messages m JOIN assistant_sessions s ON s.id = m.session_id JOIN projects p ON p.id = s.project_id
      WHERE m.id > ? AND m.role = 'assistant' AND json_extract(m.metadata, '$.backgroundTurn') = 1
      ORDER BY m.id LIMIT 100`).all(after) as Row[];
    const completions = rows.map(row => {
      const metadata = parseJson<Record<string, unknown>>(row.metadata, {});
      return { id: Number(row.id), projectId: Number(row.project_id), sessionId: Number(row.session_id), thread: String(row.thread_title), project: String(row.project), outcome: metadata.stopped ? "stopped" : metadata.error ? "failed" : "completed" };
    });
    return { cursor: rows.length === 100 ? Number(rows.at(-1)!.id) : latest, completions };
  },
  claimPendingMessage(sessionId: number, messageId: number) {
    return transaction(() => {
      const message = this.listMessages(sessionId).find(message => message.id === messageId && message.role === "user" && message.metadata.pending === true);
      if (!message) return undefined;
      sqlite.prepare("UPDATE assistant_messages SET metadata = ? WHERE id = ?").run(JSON.stringify({ ...message.metadata, pending: false, queued: false }), messageId);
      return message.content;
    })();
  },
  cancelQueuedMessages(sessionId: number) {
    sqlite.prepare("UPDATE assistant_messages SET metadata = json_set(metadata, '$.pending', json('false'), '$.queued', json('false'), '$.cancelled', json('true')) WHERE session_id = ? AND role = 'user' AND json_extract(metadata, '$.queued') = 1").run(sessionId);
  },
  appendMessage(sessionId: number, role: "user" | "assistant", content: string, metadata: Record<string, unknown> = {}) {
    const now = Date.now();
    if (role === "user" && !sqlite.prepare("SELECT 1 FROM assistant_messages WHERE session_id = ? AND role = 'user' LIMIT 1").get(sessionId)) metadata = { titlePending: true, ...metadata };
    sqlite.prepare("INSERT INTO assistant_messages (session_id, role, content, metadata, created_at) VALUES (?, ?, ?, ?, ?)").run(sessionId, role, content, JSON.stringify(metadata), now);
    sqlite.prepare("UPDATE assistant_sessions SET updated_at = ? WHERE id = ?").run(now, sessionId);
    sqlite.prepare("UPDATE projects SET updated_at = ? WHERE id = (SELECT project_id FROM assistant_sessions WHERE id = ?)").run(now, sessionId);
  },
};
