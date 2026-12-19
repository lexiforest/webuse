import { projectFilesWithSettings, projectModifiedAt, projectSchedule, readProjectSettings, writeProjectSettings } from "./project-storage";
import { databasePath, sqlite, transaction } from "./db";
import { type ThinkingLevel } from "../../../shared/lib/thinking";
import type { AssistantQuestion, QuestionAnswer } from "../../../shared/lib/assistant-question";
import { nextCronTime } from "../../../shared/lib/cron";
import { projectFolderName, projectNameError } from "../../../shared/lib/project-name";
import { randomUUID } from "node:crypto";
import { runtime } from "./runtime";
import { watchedWorkspace } from "./workspace-watch";
import { statSync } from "node:fs";
import { ExecutionLogWriter, logDirectory, readLogs, lastLogActivity, deleteLogs, type LogOptions } from "./execution-logs";
import { defaultExplorerLayout, type ExplorerLayout } from "../../../shared/lib/explorer-layout";
import { defaultPanels, panelSelection } from "../../../shared/lib/monitoring";
import { assertWorkspaceIdle, initializeWorkspace, initializeConversionWorkspace, projectDirectory, readWorkspace, workspaceDisplayPath, writeWorkspace, WorkspaceConflict, type ProjectFile } from "./workspace";
export type { ProjectFile } from "./workspace";

type Row = Record<string, unknown>;
export type ProjectInput = {
  name: string;
  cron?: string;
  crawlCommand?: string;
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
  const root = projectDirectory(row.workspace_path as string);
  let settings = { cron: "", crawlCommand: "" };
  let configError: string | undefined;
  try { settings = readProjectSettings(root); }
  catch (error) { configError = error instanceof Error ? error.message : String(error); }
  const nextRunAt = projectSchedule(Number(row.id), settings.cron);
  return {
    id: row.id as number, name: row.project_name as string, ...settings, configError,
    nextRunAt, nextExecutionAt: displayDate(nextRunAt),
    status: (row.status as string) || "Ready",
    updatedAtMs: projectModifiedAt(root), updatedAt: displayDate(projectModifiedAt(root)),
    workspacePath: root, workspaceDisplayPath: workspaceDisplayPath(root),
  };
}
function settingsPatch(input: ProjectInput) {
  return Object.fromEntries(["cron", "crawlCommand"].filter(key => input[key as keyof ProjectInput] !== undefined).map(key => [key, input[key as keyof ProjectInput]])) as Partial<{ cron: string; crawlCommand: string }>;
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
    sampleCount: Number(row.sampleCount || 0),
    metadata,
  };
}

function storedJobMetadata(id: number, metadata: Record<string, unknown>) {
  const row = sqlite.prepare("SELECT j.metadata, p.workspace_path FROM executions j JOIN projects p ON p.id = j.project_id WHERE j.id = ?").get(id) as Row | undefined;
  return JSON.stringify({ ...parseJson(row?.metadata, {}), ...metadata, workspacePath: row?.workspace_path });
}

function jobLogDirectory(id: number, create = false) {
  const row = sqlite.prepare("SELECT p.workspace_path FROM executions j JOIN projects p ON p.id = j.project_id WHERE j.id = ?").get(id) as { workspace_path: string } | undefined;
  if (!row) throw new Error("Execution not found.");
  return logDirectory(projectDirectory(row.workspace_path), id, create);
}

export const store = {
  databasePath,
  monitoringInstance() {
    sqlite.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('monitoring-instance', ?, ?)").run(randomUUID(), Date.now());
    return String((sqlite.prepare("SELECT value FROM settings WHERE key = 'monitoring-instance'").get() as Row).value);
  },
  monitoringPanels(projectId: number) {
    const row = sqlite.prepare("SELECT panel_layout FROM projects WHERE id = ?").get(projectId) as Row | undefined;
    return row ? panelSelection(parseJson(row.panel_layout, defaultPanels)) : [...defaultPanels];
  },
  saveMonitoringPanels(projectId: number, panels: unknown) {
    const value = panelSelection(panels);
    sqlite.prepare("UPDATE projects SET panel_layout = ? WHERE id = ?").run(JSON.stringify(value), projectId);
    return value;
  },
  explorerLayout(projectId: number): ExplorerLayout {
    const row = sqlite.prepare("SELECT expanded_folders, sidebar_open FROM projects WHERE id=?").get(projectId);
    return row ? { expandedFolders: parseJson(row.expanded_folders, []), sidebarOpen: !!row.sidebar_open } : defaultExplorerLayout();
  },
  saveExplorerLayout(projectId: number, input: unknown): ExplorerLayout {
    const value = input as ExplorerLayout | undefined;
    if (!value || typeof value.sidebarOpen !== "boolean" || !Array.isArray(value.expandedFolders) || value.expandedFolders.length > 1000 || value.expandedFolders.some(path => typeof path !== "string" || !path || path.length > 1024 || path.includes("\\") || path.includes("\0") || path.split("/").some(part => !part || part === "." || part === ".."))) throw new Error("Invalid file explorer layout.");
    const expandedFolders = [...new Set(value.expandedFolders)].sort();
    sqlite.prepare("UPDATE projects SET expanded_folders=?, sidebar_open=? WHERE id=?").run(JSON.stringify(expandedFolders), Number(value.sidebarOpen), projectId);
    return { expandedFolders, sidebarOpen: value.sidebarOpen };
  },
  countProjects() { return Number(sqlite.prepare("SELECT COUNT(*) total FROM projects").get()!.total); },
  listProjects(limit = -1, offset = 0) {
    return (sqlite.prepare(`SELECT p.*, COALESCE((SELECT status FROM executions WHERE project_id = p.id ORDER BY created_at DESC, id DESC LIMIT 1), 'Ready') status FROM projects p ORDER BY id DESC LIMIT ? OFFSET ?`).all(limit, offset) as Row[]).map(projectRow);
  },
  projectMetadata(id: number) {
    const row = sqlite.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
    return row ? projectRow(row) : undefined;
  },
  getProject(id: number, editor?: { force: boolean }) {
    const row = sqlite.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
    if (!row) return undefined;
    const project = projectRow(row);
    const workspace = editor ? watchedWorkspace(project.workspacePath, editor.force) : readWorkspace(project.workspacePath);
    return { ...project, ...workspace, explorerLayout: this.explorerLayout(id) };
  },
  createProject(value: ProjectInput, source?: { directory: string; revision: string }) {
    const workspacePath = projectFolderName(value.name);
    if (sqlite.prepare("SELECT 1 FROM projects WHERE project_name = ?").get(value.name)) throw new WorkspaceConflict("A project with this name already exists. Choose another name.");
    if (sqlite.prepare("SELECT 1 FROM projects WHERE workspace_path = ?").get(workspacePath)) throw new WorkspaceConflict("A project with this workspace folder already exists. Choose another name.");
    const files = projectFilesWithSettings(value.files || [], settingsPatch(value));
    const result = sqlite.prepare("INSERT INTO projects (project_name, workspace_path) VALUES (?, '')").run(value.name);
    const id = Number(result.lastInsertRowid);
    try {
      if (source) initializeConversionWorkspace(workspacePath, source);
      else initializeWorkspace(workspacePath, files);
      if (source) writeProjectSettings(projectDirectory(workspacePath), settingsPatch(value));
      sqlite.prepare("UPDATE projects SET workspace_path = ? WHERE id = ?").run(workspacePath, id);
    } catch (error) {
      sqlite.prepare("DELETE FROM projects WHERE id = ?").run(id);
      throw error;
    }
    return this.getProject(id)!;
  },
  createHarnessProject(prompt: string, thinkingLevel: ThinkingLevel = "medium", projectName?: string, origin?: "home") {
    const name = projectName?.trim() || provisionalTitle(prompt);
    const project = this.createProject({ name, files: [{ path: "webuse.yaml", content: `name: ${JSON.stringify(name)}\nspiders: {}\n` }] });
    const session = this.getOrCreateSession(project.id)!;
    this.setAssistantThinking(session.id, thinkingLevel);
    this.appendMessage(session.id, "user", prompt, { pending: true, origin });
    return project;
  },
  updateProject(id: number, input: ProjectInput) {
    assertWorkspaceIdle(id);
    const nameError = projectNameError(input.name);
    if (nameError) throw new Error(nameError);
    const current = this.getProject(id);
    if (!current) return undefined;
    if (sqlite.prepare("SELECT 1 FROM projects WHERE project_name = ? AND id != ?").get(input.name, id)) throw new WorkspaceConflict("A project with this name already exists.");
    writeWorkspace(current.workspacePath, projectFilesWithSettings(input.files || [], settingsPatch(input)), input.revision || "");
    sqlite.prepare("UPDATE projects SET project_name = ? WHERE id = ?").run(input.name, id);
    return this.getProject(id);
  },
  saveWorkspace(id: number, files: ProjectFile[], revision: string) {
    assertWorkspaceIdle(id);
    const project = this.getProject(id);
    if (!project) return undefined;
    writeWorkspace(project.workspacePath, files, revision);
    return this.getProject(id);
  },
  updateProjectSettings(id: number, patch: { cron?: string; crawlCommand?: string }) {
    const row = sqlite.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Row | undefined;
    if (!row) return undefined;
    writeProjectSettings(projectDirectory(row.workspace_path as string), patch);
    return projectRow(row);
  },
  deleteProject(id: number) {
    assertWorkspaceIdle(id);
    if (sqlite.prepare("SELECT 1 FROM executions WHERE project_id = ? AND status IN ('running', 'pausing')").get(id)) throw new Error("Cancel the running project before deleting it.");
    const project = sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(id) as Row | undefined;
    transaction(() => {
      for (const row of sqlite.prepare("SELECT id FROM executions WHERE project_id = ?").all(id) as { id: number }[]) {
        this.closeLog(row.id);
        deleteLogs(jobLogDirectory(row.id));
        sqlite.prepare("DELETE FROM execution_samples WHERE execution_id = ?").run(row.id);
      }
      sqlite.prepare("DELETE FROM executions WHERE project_id = ?").run(id);
      sqlite.prepare("DELETE FROM projects WHERE id = ?").run(id);
    })();
    runtime.projectSchedules.delete(id);
    if (project) runtime.workspaceWatches?.close(projectDirectory(project.workspace_path as string));
  },
  countJobs(projectId?: number) {
    return Number(sqlite.prepare(`SELECT COUNT(*) total FROM executions ${projectId ? "WHERE project_id = ?" : ""}`).get(...(projectId ? [projectId] : []))!.total);
  },
  listJobs(projectId?: number, limit = -1, offset = 0) {
    const condition = projectId ? "WHERE j.project_id = ?" : "";
    return (sqlite.prepare(`SELECT j.*, p.project_name project, (SELECT COUNT(*) FROM execution_samples d WHERE d.execution_id = j.id) sampleCount FROM executions j JOIN projects p ON p.id = j.project_id ${condition} ORDER BY j.created_at DESC, j.id DESC LIMIT ? OFFSET ?`).all(...(projectId ? [projectId] : []), limit, offset) as Row[]).map(jobRow);
  },
  getJob(id: number) {
    const row = sqlite.prepare(`SELECT j.*, p.project_name project, COUNT(d.id) sampleCount FROM executions j JOIN projects p ON p.id = j.project_id LEFT JOIN execution_samples d ON d.execution_id = j.id WHERE j.id = ? GROUP BY j.id`).get(id) as Row | undefined;
    return row ? jobRow(row) : undefined;
  },
  firstSampleRecordsAge(projectId: number, jobId: number) {
    try {
      const previous = sqlite.prepare("SELECT 1 FROM executions j WHERE j.project_id = ? AND j.id != ? AND j.status = 'succeeded' AND json_extract(j.metadata, '$.assistantSample') IS NOT NULL AND EXISTS (SELECT 1 FROM execution_samples d WHERE d.execution_id = j.id) LIMIT 1").get(projectId, jobId);
      const project = sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(projectId) as { workspace_path: string } | undefined;
      return !previous && project ? Date.now() - statSync(projectDirectory(project.workspace_path)).birthtimeMs : undefined;
    } catch { return undefined; }
  },
  createJob(projectId: number, metadata: Record<string, unknown> = {}) {
    const project = sqlite.prepare("SELECT workspace_path FROM projects WHERE id = ?").get(projectId) as Row | undefined;
    if (!project) return undefined;
    if (sqlite.prepare("SELECT 1 FROM executions WHERE project_id = ? AND status IN ('pausing', 'paused')").get(projectId)) throw new Error("Resume or cancel the paused execution before starting another crawl in this project.");
    const now = Date.now();
    const result = sqlite.prepare("INSERT INTO executions (project_id, status, command, metadata, created_at, updated_at) VALUES (?, 'queued', ?, ?, ?, ?)").run(projectId, `python -m webuse.cli crawl project:${projectId}`, JSON.stringify({ ...metadata, workspacePath: project.workspace_path }), now, now);
    return this.getJob(Number(result.lastInsertRowid));
  },
  claimJob() {
    return transaction(() => {
      const queued = sqlite.prepare("SELECT j.id FROM executions j WHERE j.status = 'queued' AND NOT EXISTS (SELECT 1 FROM executions other WHERE other.project_id = j.project_id AND other.status IN ('running', 'pausing', 'paused')) ORDER BY j.created_at, j.id LIMIT 1").get() as { id: number } | undefined;
      if (!queued) return undefined;
      const now = Date.now();
      sqlite.prepare("UPDATE executions SET status = 'running', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?").run(now, now, queued.id);
      return this.getJob(queued.id);
    })();
  },
  updateJobCommand(id: number, command: string) { sqlite.prepare("UPDATE executions SET command = ?, updated_at = ? WHERE id = ?").run(command, Date.now(), id); },
  updateJobMetadata(id: number, metadata: Record<string, unknown>) {
    sqlite.prepare("UPDATE executions SET metadata = ? WHERE id = ?").run(storedJobMetadata(id, metadata), id);
    if (metadata.diagnostics && runtime.monitor.notify) { const job = sqlite.prepare("SELECT project_id FROM executions WHERE id = ?").get(id); if (job) runtime.monitor.notify(Number(job.project_id)); }
  },
  finishJob(id: number, status: string, metadata: Record<string, unknown> = {}) {
    const now = Date.now(); sqlite.prepare("UPDATE executions SET status = ?, finished_at = ?, metadata = ?, updated_at = ? WHERE id = ?").run(status, now, storedJobMetadata(id, metadata), now, id);
    if (runtime.monitor.notify) { const job = sqlite.prepare("SELECT project_id FROM executions WHERE id = ?").get(id); if (job) runtime.monitor.notify(Number(job.project_id)); }
  },
  cancelQueuedJob(id: number) { const now = Date.now(); return sqlite.prepare("UPDATE executions SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'paused')").run(now, now, id).changes > 0; },
  updateJobStatus(id: number, from: string, to: string) {
    return sqlite.prepare("UPDATE executions SET status = ?, finished_at = NULL, updated_at = ? WHERE id = ? AND status = ?").run(to, Date.now(), id, from).changes > 0;
  },
  pauseJob(id: number, metadata: Record<string, unknown> = {}) {
    return transaction(() => {
      const changed = sqlite.prepare("UPDATE executions SET status = 'paused', finished_at = NULL, updated_at = ? WHERE id = ? AND status IN ('queued', 'pausing')").run(Date.now(), id).changes > 0;
      if (changed) this.updateJobMetadata(id, metadata);
      return changed;
    })();
  },
  appendLog(jobId: number, stream: "stdout" | "stderr", message: string, timestamp = Date.now()) {
    let writer = runtime.logWriters.get(jobId);
    if (!writer) {
      writer = new ExecutionLogWriter(jobLogDirectory(jobId, true));
      runtime.logWriters.set(jobId, writer);
    }
    try { writer.append(stream, message, timestamp); }
    catch (error) { this.closeLog(jobId); throw error; }
  },
  closeLog(jobId: number) {
    const writer = runtime.logWriters.get(jobId);
    runtime.logWriters.delete(jobId);
    writer?.close();
  },
  readLogs(jobId: number, options: LogOptions = {}) { return readLogs(jobLogDirectory(jobId), jobId, options); },
  listLogs(jobId: number, limit = 100) { return this.readLogs(jobId, { direction: "forward", limit }).logs; },
  lastLogActivity(jobId: number) { return lastLogActivity(jobLogDirectory(jobId)); },
  countSamples(jobId: number) {
    return Number(sqlite.prepare("SELECT COUNT(*) total FROM execution_samples WHERE execution_id=?").get(jobId)!.total);
  },
  listSamples(jobId: number, limit = 100, offset = 0) {
    const rows = sqlite.prepare("SELECT id,execution_id,spider,item,created_at FROM execution_samples WHERE execution_id=? ORDER BY id LIMIT ? OFFSET ?").all(jobId, Math.min(100, Math.max(0, limit)), offset) as Row[];
    return rows.map(row => ({ id: row.id, jobId: row.execution_id, spider: row.spider, item: parseJson<Record<string, unknown>>(row.item, {}), createdAt: displayDate(row.created_at) }));
  },
  enqueueDueJobs(now = Date.now()) {
    for (const row of sqlite.prepare("SELECT * FROM projects ORDER BY id").all() as Row[]) {
      let cron: string;
      try { cron = readProjectSettings(projectDirectory(row.workspace_path as string)).cron; }
      catch { continue; } // An invalid project must not prevent other schedules from running.
      const id = Number(row.id), due = projectSchedule(id, cron, now);
      if (due === null || due > now) continue;
      transaction(() => {
        runtime.projectSchedules.set(id, { cron, nextRunAt: nextCronTime(cron, now) });
        if (sqlite.prepare("SELECT 1 FROM executions WHERE project_id = ? AND (status IN ('queued', 'running', 'pausing', 'paused') OR json_extract(metadata, '$.scheduledFor') = ?)").get(id, due)) return;
        this.createJob(id, { scheduled: true, cron, scheduledAt: now, scheduledFor: due });
      })();
    }
  },
  reconcileRunningJobs() {
    for (const row of sqlite.prepare("SELECT id FROM executions WHERE status IN ('running', 'pausing')").all() as { id: number }[]) {
      try { this.appendLog(row.id, "stderr", "Node orchestrator restarted while this crawl was running"); }
      catch (error) { console.error("Could not write restart log", error); }
      finally { this.closeLog(row.id); }
    }
    const now = Date.now();
    sqlite.prepare("UPDATE executions SET status = 'failed', finished_at = ?, updated_at = ? WHERE status IN ('running', 'pausing')").run(now, now);
  },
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
    const rows = sqlite.prepare(`SELECT m.id, m.metadata, s.id session_id, s.title thread_title, p.id project_id, p.project_name project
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
    const result = sqlite.prepare("INSERT INTO assistant_messages (session_id, role, content, metadata, created_at) VALUES (?, ?, ?, ?, ?)").run(sessionId, role, content, JSON.stringify(metadata), now);
    sqlite.prepare("UPDATE assistant_sessions SET updated_at = ? WHERE id = ?").run(now, sessionId);
    return Number(result.lastInsertRowid);
  },
};
