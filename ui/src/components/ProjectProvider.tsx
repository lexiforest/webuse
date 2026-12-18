import { useI18n } from "~/lib/i18n/context";
import { defaultExplorerLayout, type ExplorerLayout } from "~/lib/explorer-layout";
import { projectSettings } from "~/lib/project-settings";
import { createPromptDraft } from "~/lib/prompt-draft";
import { useBeforeLeave } from "@solidjs/router";
import { Router } from "~/router";
import { Show, createContext, createEffect, createMemo, createSignal, onCleanup, onSettled, useContext, type ParentProps } from "solid-js";
import { parse as parseYaml } from "yaml";
import Harness, { type HarnessMessage, type ToolActivity } from "~/components/Harness";
import ThreadBar from "~/components/ThreadBar";
import type { ThinkingLevel } from "~/lib/thinking";
import type { QuestionAnswer } from "~/lib/assistant-question";

export type ProjectFile = {
  path: string;
  content: string;
};

export type ProjectValue = {
  name: string;
  files?: ProjectFile[];
  revision?: string;
  workspacePath?: string;
  workspaceDisplayPath?: string;
  omitted?: string[];
  logPaths?: string[];
  runtimePaths?: string[];
  emptyFolders?: string[];
  explorerLayout?: ExplorerLayout;
};

type ProjectProps = {
  initialValue: ProjectValue & { id: number };
  sessionId?: number;
  onChatScroll: (direction: "up" | "down") => void;
};

type ProjectSaveResponse = {
  version?: string;
  unchanged?: boolean;
  project?: ProjectValue & {
    id: number;
  };
};

function isConfigObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function initialFiles(value: ProjectValue): ProjectFile[] {
  if (value.files) {
    return value.files;
  }
  return [
    {
      path: "webuse.yaml",
      content: "spiders: {}\n",
    },
  ];
}

function projectSnapshot(value: ProjectValue & { files: ProjectFile[] }) {
  return JSON.stringify({
    name: value.name,
    files: value.files
      .map(file => ({ path: file.path, content: file.content }))
      .sort((left, right) => left.path.localeCompare(right.path)),
  });
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    const text = await response.text().catch(() => "");
    throw new Error(
      text.trim().startsWith("<!doctype") || text.trim().startsWith("<html")
        ? "Assistant API returned the app HTML page. Restart the UI dev server so the new API route is loaded."
        : "Assistant API returned a non-JSON response.",
    );
  }
  return response.json() as Promise<T>;
}

async function readError(response: Response, fallback: string) {
  return readJsonResponse<{ error?: string }>(response)
    .then(data => data.error || fallback)
    .catch(() => fallback);
}


function createProject(props: ProjectProps) {
  const { t } = useI18n();
  const projectId = props.initialValue.id;
  const endpoint = "/api/projects?id=" + projectId;
  const initialFileState = initialFiles(props.initialValue);
  const [name, setName] = createSignal(props.initialValue.name);
  const [files, setFiles] = createSignal<ProjectFile[]>(initialFileState);
  const [revision, setRevision] = createSignal(props.initialValue.revision);
  const [omitted, setOmitted] = createSignal(props.initialValue.omitted ?? []);
  const runtimeFiles = (value: ProjectValue) => [...(value.logPaths ?? []), ...(value.runtimePaths ?? [])];
  const [runtimePaths, setRuntimePaths] = createSignal(runtimeFiles(props.initialValue));
  const [emptyFolders, setEmptyFolders] = createSignal(props.initialValue.emptyFolders ?? []);
  const readOnlyPaths = createMemo(() => new Set([...omitted(), ...runtimePaths()]));
  const [externalChange, setExternalChange] = createSignal(false);
  const [selectedPath, setSelectedPath] = createSignal(initialFileState[0]?.path ?? props.initialValue.omitted?.[0] ?? runtimeFiles(props.initialValue)[0] ?? "webuse.yaml");
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [explorerLayout, setExplorerLayout] = createSignal(props.initialValue.explorerLayout ?? defaultExplorerLayout());
  const fileSidebarOpen = () => explorerLayout().sidebarOpen;
  let explorerSave = Promise.resolve();
  const saveExplorerLayout = (next: ExplorerLayout) => {
    setExplorerLayout(next);
    // Serialize writes so rapid toggles cannot persist out of order. Keep the
    // final request alive when switching projects or leaving the page.
    explorerSave = explorerSave.then(async () => {
      const response = await fetch(`/api/project-explorer?project_id=${projectId}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next), keepalive: true,
      });
      if (!response.ok) throw new Error(await readError(response, "Could not save file explorer layout."));
    }).catch(err => { if (!disposed) setError(err instanceof Error ? err.message : String(err)); });
  };
  const setFileSidebarOpen = (value: boolean | ((current: boolean) => boolean)) => saveExplorerLayout({ ...explorerLayout(), sidebarOpen: typeof value === "function" ? value(fileSidebarOpen()) : value });
  const setFolderOpen = (path: string, open: boolean) => {
    const folders = new Set(explorerLayout().expandedFolders);
    if (open) folders.add(path); else folders.delete(path);
    saveExplorerLayout({ ...explorerLayout(), expandedFolders: [...folders] });
  };
  const [expanded, setExpanded] = createSignal(false);
  const [harnessWidth, setHarnessWidth] = createSignal(352);
  const [harnessInput, setHarnessInput] = createPromptDraft(() => `project:${projectId}:${props.sessionId}`);
  const [harnessMessages, setHarnessMessages] = createSignal<HarnessMessage[]>([]);
  const [harnessError, setHarnessError] = createSignal<string>();
  const [harnessSessionId, setHarnessSessionId] = createSignal(() => props.sessionId);
  const [threadTitle, setThreadTitle] = createSignal("");
  const [projectBusy, setProjectBusy] = createSignal(false);
  const [thinkingLevel, setThinkingLevel] = createSignal<ThinkingLevel>("medium");
  const [thinkingSaving, setThinkingSaving] = createSignal(false);
  const [harnessLoading, setHarnessLoading] = createSignal(() => !!props.sessionId);
  const [harnessSending, setHarnessSending] = createSignal(false);
  const [harnessText, setHarnessText] = createSignal("");
  const [harnessThinking, setHarnessThinking] = createSignal("");
  const [harnessTools, setHarnessTools] = createSignal<ToolActivity[]>([]);
  const [harnessStatus, setHarnessStatus] = createSignal("");
  const [queueSubmitting, setQueueSubmitting] = createSignal(false);
  let harnessRequest: AbortController | undefined;
  let harnessGeneration = 0;
  let threadGeneration = 0;
  let disposed = false;
  onCleanup(() => { disposed = true; harnessRequest?.abort(); });
  const [savedSnapshot, setSavedSnapshot] = createSignal(
    projectSnapshot({ ...props.initialValue, files: initialFileState }),
  );

  const currentSnapshot = createMemo(() =>
    projectSnapshot({
      name: name(),
      files: files(),
    }),
  );
  const isDirty = createMemo(() => currentSnapshot() !== savedSnapshot());
  const acceptWorkspace = (project: ProjectValue) => {
    setFiles(project.files ?? []);
    setRevision(project.revision);
    setOmitted(project.omitted ?? []);
    const snapshot = projectSnapshot({ ...project, files: project.files ?? [] });
    setSavedSnapshot(snapshot);
    setExternalChange(false);
    return snapshot;
  };
  let workspaceVersion: { value: string; revision?: string; snapshot: string } | undefined;
  let workspaceRequest: AbortController | undefined;
  onCleanup(() => workspaceRequest?.abort());
  const reloadWorkspace = async (explicit = false) => {
    if (projectBusy() || saving()) return;
    if (explicit && isDirty() && !window.confirm(t("Discard unsaved editor changes and reload files from disk?"))) return;
    if (workspaceRequest && !explicit) return;
    workspaceRequest?.abort();
    const controller = new AbortController();
    workspaceRequest = controller;
    const loadedRevision = revision();
    try {
      const url = new URL(endpoint, window.location.origin);
      url.searchParams.set("watch", "1");
      if (explicit) url.searchParams.set("force", "1");
      else if (workspaceVersion && workspaceVersion.revision === loadedRevision && workspaceVersion.snapshot === savedSnapshot()) url.searchParams.set("since", workspaceVersion.value);
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(await readError(response, "Could not reload workspace."));
      const data = await response.json() as ProjectSaveResponse;
      if (disposed || controller.signal.aborted || data.unchanged || !data.project || projectBusy() || saving() || loadedRevision !== revision()) return;
      setRuntimePaths(runtimeFiles(data.project));
      setEmptyFolders(data.project.emptyFolders ?? []);
      if (!explicit && isDirty()) {
        if (data.project.revision !== revision()) setExternalChange(true);
        return;
      }
      if (!isDirty()) {
        setName(data.project.name);
      }
      const snapshot = acceptWorkspace(data.project);
      workspaceVersion = data.version ? { value: data.version, revision: data.project.revision, snapshot } : undefined;
      if (explicit) setError(undefined);
    } catch (err) { if (explicit && !controller.signal.aborted) setError(err instanceof Error ? err.message : String(err)); }
    finally { if (workspaceRequest === controller) workspaceRequest = undefined; }
  };
  const saveFiles = async () => {
    if (projectBusy() || saving()) return;
    setSaving(true); setError(undefined);
    try {
      const response = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: files(), revision: revision() }) });
      if (!response.ok) throw new Error(await readError(response, "Could not save workspace."));
      const data = await response.json() as ProjectSaveResponse;
      if (data.project) acceptWorkspace(data.project);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  };
  const visibleFiles = createMemo(() => [...files(), ...Array.from(readOnlyPaths(), path => ({ path, content: "" }))]);

  const confirmDiscardChanges = () =>
    window.confirm(t("You have unsaved project changes. Leave without saving?")) &&
    window.confirm(t("Unsaved project changes will be lost. Leave anyway?"));

  useBeforeLeave(event => {
    if (event.defaultPrevented || !isDirty()) return;
    // For Back/Forward, popstate has already updated the browser URL.
    const target = typeof event.to === "number" ? window.location.pathname : event.to;
    if (Router.match(target).some(route => route.match === `/projects/${projectId}`)) return;
    event.preventDefault();
    setTimeout(() => {
      if (confirmDiscardChanges()) {
        event.retry(true);
      }
    }, 0);
  });

  onSettled(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty()) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    const refresh = () => void reloadWorkspace();
    const poll = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    return () => { window.removeEventListener("beforeunload", handleBeforeUnload); clearInterval(poll); window.removeEventListener("focus", refresh); };
  });

  createEffect(() => props.sessionId, sessionId => {
    threadGeneration++;
    harnessGeneration++;
    harnessRequest?.abort();
    harnessRequest = undefined;
    setHarnessMessages([]); setHarnessError(undefined);
    setThreadTitle(""); setThinkingLevel("medium"); setThinkingSaving(false);
    setHarnessSending(false); setQueueSubmitting(false);
    setHarnessText(""); setHarnessThinking(""); setHarnessTools([]); setHarnessStatus("");
    const controller = new AbortController();
    const stop = () => { controller.abort(); harnessRequest?.abort(); threadGeneration++; harnessGeneration++; };
    if (sessionId) {
      let historyLoading = false;
      const syncHistory = async () => {
        if (historyLoading || harnessRequest || disposed || controller.signal.aborted) return;
        historyLoading = true;
        const generation = harnessGeneration;
        try {
          const response = await fetch(`/api/assistant-project?project_id=${projectId}&session_id=${sessionId}`, { signal: controller.signal });
          if (!response.ok) {
            throw new Error(await readError(response, `Failed to load assistant history (${response.status})`));
          }
          const data = await readJsonResponse<{
            session?: { id: number; title: string; thinkingLevel: ThinkingLevel };
            messages?: HarnessMessage[];
            pendingMessageId?: number;
            running?: boolean;
            projectRunning?: boolean;
            progress?: { text: string; thinking?: string; tools: ToolActivity[]; status: string };
          }>(response);
          if (disposed || controller.signal.aborted || harnessRequest || generation !== harnessGeneration) return;
          const wasRunning = harnessSending();
          setHarnessSessionId(data.session?.id);
          if (!thinkingSaving()) setThinkingLevel(data.session?.thinkingLevel ?? "medium");
          setHarnessMessages(data.messages ?? []);
          setHarnessSending(!!data.running);
          setProjectBusy(!!data.projectRunning);
          setHarnessText(data.progress?.text ?? "");
          setHarnessThinking(data.progress?.thinking ?? "");
          setHarnessTools(data.progress?.tools ?? []);
          setHarnessStatus(data.progress?.status ?? "");
          setHarnessError(data.running ? undefined : data.messages?.at(-1)?.metadata?.error);
          if (data.session?.title) setThreadTitle(data.session.title);
          setHarnessLoading(false);
          // Let the session and busy flags commit before the handoff reads them.
          await Promise.resolve();
          if (disposed || controller.signal.aborted || generation !== harnessGeneration) return;
          if (wasRunning && !data.running) {
            window.dispatchEvent(new Event("webuse:projects-changed"));
            void reloadWorkspace();
          }
          if (data.pendingMessageId && !data.projectRunning) await sendHarnessMessage(data.pendingMessageId);
        } catch (err) {
          if (!disposed && !controller.signal.aborted && generation === harnessGeneration) setHarnessError(err instanceof Error ? err.message : "Failed to load assistant history");
        } finally {
          historyLoading = false;
          if (!disposed && !controller.signal.aborted && generation === harnessGeneration) setHarnessLoading(false);
        }
      };
      void syncHistory();
      const historyPoll = setInterval(() => void syncHistory(), 2000);
      window.addEventListener("focus", syncHistory);
      return () => { stop(); clearInterval(historyPoll); window.removeEventListener("focus", syncHistory); };
    } else setHarnessError("Thread not found in this project.");
    return stop;
  });

  const sendHarnessMessage = async (pendingMessageId?: number) => {
    if (queueSubmitting() || saving() || thinkingSaving() || harnessLoading()) return;
    const generation = threadGeneration;
    const current = () => !disposed && generation === threadGeneration;
    const prompt = pendingMessageId ? "" : harnessInput().trim();
    if (!prompt && !pendingMessageId) {
      return;
    }

    if (projectBusy() && !pendingMessageId) {
      setQueueSubmitting(true);
      setHarnessError(undefined);
      setHarnessInput("");
      try {
        const response = await fetch("/api/assistant-project", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, sessionId: harnessSessionId(), message: prompt, queue: true, selectedPath: selectedPath() }),
        });
        if (!response.ok) throw new Error(await readError(response, "Could not queue message."));
        const data = await response.json();
        if (current()) { setHarnessMessages(data.messages); setHarnessSending(!!data.running); setProjectBusy(!!data.projectRunning); }
      } catch (error) {
        if (current()) {
          setHarnessError(error instanceof Error ? error.message : String(error));
          if (!harnessInput()) setHarnessInput(prompt);
        }
      } finally { if (current()) setQueueSubmitting(false); }
      return;
    }

    harnessGeneration++;
    setHarnessError(undefined);
    setHarnessSending(true);
    setProjectBusy(true);
    setHarnessThinking(""); setHarnessText(""); setHarnessTools([]); setHarnessStatus("");
    harnessRequest = new AbortController();
    if (!pendingMessageId) setHarnessMessages(current => [...current, { role: "user", content: prompt }]);
    if (!pendingMessageId) setHarnessInput("");
    let accepted = false;
    let completed = false;

    try {
      const response = await fetch("/api/assistant-project", {
        method: "POST",
        signal: harnessRequest.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          sessionId: harnessSessionId(),
          message: prompt,
          pendingMessageId,
          files: files(),
          revision: revision(),
          selectedPath: selectedPath(),
        }),
      });

      if (!response.ok) {
        throw new Error(await readError(response, `Assistant request failed (${response.status})`));
      }
      if (!current()) return;
      accepted = true;

      if (response.status === 202) {
        const data = await response.json();
        if (current()) { setHarnessMessages(data.messages); setHarnessSending(!!data.running); setProjectBusy(!!data.projectRunning); }
        return;
      }

      // The server saves submitted files before starting the background turn.
      const saved = JSON.parse(savedSnapshot()) as ProjectValue;
      setSavedSnapshot(projectSnapshot({ ...saved, files: files() }));

      if (!response.body) throw new Error("Assistant stream is unavailable.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const receive = (line: string) => {
        if (!current()) return;
        const data = JSON.parse(line) as { type: string; text?: string; replace?: boolean; tool?: ToolActivity; error?: string; session?: { id: number }; sessionTitle?: string; messages?: HarnessMessage[]; files?: ProjectFile[]; selectedPath?: string; revision?: string; omitted?: string[] };
        if (data.type === "text") setHarnessText(current => data.replace ? (data.text || "") : current + (data.text || ""));
        if (data.type === "thinking") setHarnessThinking(current => current + (data.text || ""));
        if (data.type === "status") setHarnessStatus(data.text || "");
        if (data.type === "tool" && data.tool) {
          const tool = data.tool;
          setHarnessTools(current => current.some(item => item.id === tool.id) ? current.map(item => item.id === tool.id ? tool : item) : [...current, tool]);
          setHarnessStatus("");
        }
        if (data.type === "error") throw new Error(data.error || "Assistant failed.");
        if (data.type === "messages" && data.messages) setHarnessMessages(data.messages);
        if (data.type === "result") {
          completed = true;
          if (data.session?.id) setHarnessSessionId(data.session.id);
          if (data.messages) setHarnessMessages(data.messages);
          if (data.error) setHarnessError(data.error);
          if (data.sessionTitle) {
            setThreadTitle(data.sessionTitle);
          }
          if (data.files) {
            setFiles(data.files);
            setRevision(data.revision);
            setOmitted(data.omitted ?? []);
            const saved = JSON.parse(savedSnapshot()) as ProjectValue;
            setSavedSnapshot(projectSnapshot({ ...saved, files: data.files }));
            setExternalChange(false);
            setSelectedPath(data.selectedPath && data.files.some(file => file.path === data.selectedPath) ? data.selectedPath : data.files[0]?.path ?? "");
          }
        }
      };
      try {
        while (true) {
          const chunk = await reader.read();
          buffer += decoder.decode(chunk.value, { stream: !chunk.done });
          const lines = buffer.split("\n"); buffer = lines.pop() || "";
          for (const line of lines) if (line.trim()) receive(line);
          if (chunk.done) break;
        }
        if (buffer.trim()) receive(buffer);
        if (!completed) throw new Error("Assistant connection ended before the result arrived.");
      } finally { reader.releaseLock(); }
    } catch (err) {
      if (current()) setHarnessError(err instanceof Error ? err.message : "Assistant request failed");
    } finally {
      if (current()) {
        harnessRequest = undefined;
        // History polling reconnects to the turn if only the stream was interrupted.
        if (completed || !accepted) setHarnessSending(false);
        window.dispatchEvent(new Event("webuse:projects-changed"));
        void reloadWorkspace();
      }
    }
  };

  const answerQuestion = async (questionId: string, answer: QuestionAnswer) => {
    const generation = threadGeneration;
    const response = await fetch("/api/assistant-answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, sessionId: harnessSessionId(), questionId, answer }),
    });
    if (!response.ok) throw new Error(await readError(response, "Could not submit answer."));
    // The stream or history poll supplies the authoritative message list. Avoid
    // overwriting newer model messages with the answer request's older snapshot.
    if (!disposed && generation === threadGeneration) setHarnessMessages(messages => messages.map(message =>
      message.metadata?.question?.id === questionId ? { ...message, metadata: { ...message.metadata, question: { ...message.metadata.question, answer } } } : message));
  };

  const stopHarness = async () => {
    const generation = threadGeneration;
    const current = () => !disposed && generation === threadGeneration;
    setHarnessStatus(t("Stopping..."));
    try {
      const response = await fetch(`/api/assistant-project?project_id=${projectId}&session_id=${harnessSessionId()}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not stop the assistant.");
    } catch (error) { if (current()) setHarnessError(error instanceof Error ? error.message : String(error)); }
  };

  const changeThinkingLevel = async (level: ThinkingLevel) => {
    if (thinkingSaving() || harnessLoading()) return;
    const generation = threadGeneration;
    const current = () => !disposed && generation === threadGeneration;
    setThinkingSaving(true);
    setHarnessError(undefined);
    harnessGeneration++;
    try {
      const response = await fetch("/api/assistant-project", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, sessionId: harnessSessionId(), thinkingLevel: level }),
      });
      if (!response.ok) throw new Error(await readError(response, "Could not save thinking level."));
      const data = await response.json();
      if (current()) setThinkingLevel(data.session.thinkingLevel);
    } catch (error) {
      if (current()) setHarnessError(error instanceof Error ? error.message : String(error));
    } finally {
      if (current()) { harnessGeneration++; setThinkingSaving(false); }
    }
  };

  const renderHarness = () => (
    <>
      <Show when={harnessSessionId()} keyed>{sessionId => <ThreadBar projectId={projectId} sessionId={sessionId} title={threadTitle() || t("Loading thread…")} running={harnessSending()} disabled={harnessLoading()} onTitle={setThreadTitle} />}</Show>
      <Harness
        filePaths={[...files().map(file => file.path), ...omitted()]}
        onChatScroll={props.onChatScroll}
        messages={harnessMessages()}
        value={harnessInput()}
        pending={harnessSending()}
        busy={projectBusy()}
        waiting={!harnessSending() && harnessMessages().some(message => message.metadata?.queued)}
        submitting={queueSubmitting()}
        thinkingLevel={thinkingLevel()}
        thinkingSaving={thinkingSaving()}
        onThinkingLevelChange={level => void changeThinkingLevel(level)}
        streamedText={harnessText()}
        streamedThinking={harnessThinking()}
        tools={harnessTools()}
        pendingText={harnessStatus()}
        onCancel={stopHarness}
        onAnswer={answerQuestion}
        loading={harnessLoading()}
        placeholder={t("Ask about this project")}
        emptyTitle={t("No messages yet")}
        assistantName="webuse"
        onValueChange={value => {
          setHarnessInput(value);
          setHarnessError(undefined);
        }}
        onSubmit={() => void sendHarnessMessage()}
      />
      <Show when={harnessError()}>
        <div class="mt-2 rounded border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          {harnessError()}
        </div>
      </Show>
    </>
  );

  const deriveConfig = () => {
    const webuseFile = files().find(file => file.path === "webuse.yaml");
    if (!webuseFile || webuseFile.content.trim().length === 0) {
      return undefined;
    }
    const value = parseYaml(webuseFile.content) as unknown;
    if (!isConfigObject(value)) {
      throw new Error("webuse.yaml must be a YAML mapping.");
    }
    return value;
  };

  const submitProject = async (event: SubmitEvent) => {
    event.preventDefault();
    if (projectBusy() || saving()) return;
    setError(undefined);
    setSaving(true);

    try {
      deriveConfig();
      projectSettings(files().find(file => file.path === "webuse.yaml")?.content || "");

      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name(),
          files: files(),
          revision: revision(),
        }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Failed to save project (${response.status})`);
      }

      const data = (await response.json()) as ProjectSaveResponse;
      if (data.project) acceptWorkspace(data.project);
      window.dispatchEvent(new Event("webuse:projects-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save project");
    } finally {
      setSaving(false);
    }
  };

  return {
    projectId, name, setName, files, setFiles, revision, saving, projectBusy, isDirty,
    error, setError, externalChange, reloadWorkspace, saveFiles, submitProject,
    visibleFiles, readOnlyPaths, emptyFolders, selectedPath, setSelectedPath,
    explorerLayout, fileSidebarOpen, setFileSidebarOpen, setFolderOpen, harnessWidth, setHarnessWidth,
    expanded, setExpanded, Agent: renderHarness,
  };
}

const ProjectContext = createContext<ReturnType<typeof createProject>>();

export function ProjectProvider(props: ParentProps<ProjectProps>) {
  const project = createProject(props);
  return <ProjectContext value={project}>{props.children}</ProjectContext>;
}

export function useProject() {
  const project = useContext(ProjectContext);
  if (!project) throw new Error("Project routes require ProjectProvider");
  return project;
}
