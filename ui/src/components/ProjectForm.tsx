import { useI18n } from "~/lib/i18n/context";
import ProjectRun from "~/components/ProjectRun";
import { defaultExplorerLayout, type ExplorerLayout } from "~/lib/explorer-layout";
import { runtimeRoot } from "~/lib/runtime-paths";
import { projectSettings } from "~/lib/project-settings";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { useBeforeLeave, useNavigate } from "@solidjs/router";
import { conversionStarter } from "~/lib/scrapy-conversion";
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, type JSX } from "solid-js";
import {
  FiAlertCircle,
  FiChevronRight,
  FiChevronsLeft,
  FiChevronsRight,
  FiEdit3,
  FiFile,
  FiFolder,
  FiMaximize2,
  FiMessageSquare,
  FiMinimize2,
  FiPlus,
  FiSidebar,
  FiTrash2,
} from "solid-icons/fi";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { Button } from "~/components/ui/button";
import Harness, { type HarnessMessage, type ToolActivity } from "~/components/Harness";
import ThreadBar from "~/components/ThreadBar";
import type { ThinkingLevel } from "~/lib/thinking";
import type { QuestionAnswer } from "~/lib/assistant-question";
import ReadOnlyProjectFile from "~/components/ReadOnlyProjectFile";
import ProjectVisual from "~/components/ProjectVisual";
import ModelIndicator from "~/components/ModelIndicator";
import { highlightCode } from "~/lib/highlight-code";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/Collapsible";
import { TabsContent } from "~/components/ui/Tabs";

export type ProjectFile = {
  path: string;
  content: string;
};

export type ProjectFormValue = {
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

type ProjectFormProps = {
  initialValue: ProjectFormValue;
  method: "POST" | "PUT";
  submitLabel: string;
  endpoint: string;
  projectId?: number;
  sessionId?: number;
  defaultTab?: ProjectFormTab;
  onTabChange: (tab: ProjectFormTab) => void;
  onExpandedChange: (expanded: boolean) => void;
  onChatScroll?: (direction: "up" | "down") => void;
  tabBasePath?: string;
};

export type ProjectFormTab = "harness" | "settings" | "files" | "visual" | "run";

type ProjectSaveResponse = {
  version?: string;
  unchanged?: boolean;
  project?: ProjectFormValue & {
    id: number;
  };
};

type FileTreeNode = {
  name: string;
  path: string;
  type: "folder" | "file";
  children: FileTreeNode[];
};

function normalizeTab(value: unknown): ProjectFormTab | undefined {
  return value === "harness" || value === "settings" || value === "files" || value === "visual" || value === "run" ? value : undefined;
}

function isConfigObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function initialFiles(value: ProjectFormValue): ProjectFile[] {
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

function projectSnapshot(value: ProjectFormValue & { files: ProjectFile[] }) {
  return JSON.stringify({
    name: value.name,
    files: value.files
      .map(file => ({ path: file.path, content: file.content }))
      .sort((left, right) => left.path.localeCompare(right.path)),
  });
}

function sortTree(nodes: FileTreeNode[]) {
  nodes.sort((left, right) => {
    if (left.type !== right.type) {
      return left.type === "folder" ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });
  for (const node of nodes) {
    sortTree(node.children);
  }
}

function buildFileTree(files: ProjectFile[], emptyFolders: string[]) {
  const root: FileTreeNode = {
    name: "",
    path: "",
    type: "folder",
    children: [],
  };

  function insert(entry: string, type: FileTreeNode["type"]) {
    const parts = entry.split("/");
    let parent = root;

    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index];
      const path = parts.slice(0, index + 1).join("/");
      const isFile = type === "file" && index === parts.length - 1;

      if (isFile) {
        parent.children.push({ name, path, type: "file", children: [] });
        continue;
      }

      let folder = parent.children.find(
        child => child.type === "folder" && child.name === name,
      );
      if (!folder) {
        folder = { name, path, type: "folder", children: [] };
        parent.children.push(folder);
      }
      parent = folder;
    }
  }

  for (const file of files) insert(file.path, "file");
  for (const folder of emptyFolders) insert(folder, "folder");
  sortTree(root.children);
  return root.children;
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


export default function ProjectForm(props: ProjectFormProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const initialFileState = initialFiles(props.initialValue);
  const [name, setName] = createSignal(props.initialValue.name);
  const [files, setFiles] = createSignal<ProjectFile[]>(initialFileState);
  const [revision, setRevision] = createSignal(props.initialValue.revision);
  const [omitted, setOmitted] = createSignal(props.initialValue.omitted ?? []);
  const runtimeFiles = (value: ProjectFormValue) => [...(value.logPaths ?? []), ...(value.runtimePaths ?? [])];
  const [runtimePaths, setRuntimePaths] = createSignal(runtimeFiles(props.initialValue));
  const [emptyFolders, setEmptyFolders] = createSignal(props.initialValue.emptyFolders ?? []);
  const readOnlyPaths = createMemo(() => new Set([...omitted(), ...runtimePaths()]));
  const [externalChange, setExternalChange] = createSignal(false);
  const [selectedPath, setSelectedPath] = createSignal(files()[0]?.path ?? omitted()[0] ?? runtimePaths()[0] ?? "webuse.yaml");
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [explorerLayout, setExplorerLayout] = createSignal(props.initialValue.explorerLayout ?? defaultExplorerLayout());
  const fileSidebarOpen = () => explorerLayout().sidebarOpen;
  const explorerProjectId = props.projectId;
  let explorerSave = Promise.resolve();
  const saveExplorerLayout = (next: ExplorerLayout) => {
    setExplorerLayout(next);
    if (!explorerProjectId) return;
    // Serialize writes so rapid toggles cannot persist out of order. Keep the
    // final request alive when switching projects or leaving the page.
    explorerSave = explorerSave.then(async () => {
      const response = await fetch(`/api/project-explorer?project_id=${explorerProjectId}`, {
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
  const [resizingHarness, setResizingHarness] = createSignal(false);
  const [harnessInput, setHarnessInput] = createSignal("");
  const [harnessMessages, setHarnessMessages] = createSignal<HarnessMessage[]>([]);
  const [harnessError, setHarnessError] = createSignal<string>();
  const [harnessSessionId, setHarnessSessionId] = createSignal<number | undefined>(props.sessionId);
  const [threadTitle, setThreadTitle] = createSignal(t("New thread"));
  const [projectBusy, setProjectBusy] = createSignal(false);
  const [thinkingLevel, setThinkingLevel] = createSignal<ThinkingLevel>("medium");
  const [thinkingSaving, setThinkingSaving] = createSignal(false);
  const [harnessLoading, setHarnessLoading] = createSignal(false);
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
  const activeTab = () => props.defaultTab ?? "settings";
  createEffect(() => props.onExpandedChange(expanded()));
  const [savedSnapshot, setSavedSnapshot] = createSignal(
    projectSnapshot({ ...props.initialValue, files: initialFileState }),
  );
  let highlightRef: HTMLPreElement | undefined;

  const currentSnapshot = createMemo(() =>
    projectSnapshot({
      name: name(),
      files: files(),
    }),
  );
  const isDirty = createMemo(() => currentSnapshot() !== savedSnapshot());
  const acceptWorkspace = (project: ProjectFormValue) => {
    setFiles(project.files ?? []);
    setRevision(project.revision);
    setOmitted(project.omitted ?? []);
    setSavedSnapshot(projectSnapshot({ ...project, files: project.files ?? [] }));
    setExternalChange(false);
  };
  let workspaceVersion: { value: string; revision?: string; snapshot: string } | undefined;
  let workspaceRequest: AbortController | undefined;
  onCleanup(() => workspaceRequest?.abort());
  const reloadWorkspace = async (explicit = false) => {
    if (!props.projectId || projectBusy() || saving()) return;
    if (explicit && isDirty() && !window.confirm(t("Discard unsaved editor changes and reload files from disk?"))) return;
    if (workspaceRequest && !explicit) return;
    workspaceRequest?.abort();
    const controller = new AbortController();
    workspaceRequest = controller;
    const loadedRevision = revision();
    try {
      const url = new URL(props.endpoint, window.location.origin);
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
      acceptWorkspace(data.project);
      workspaceVersion = data.version ? { value: data.version, revision: revision(), snapshot: savedSnapshot() } : undefined;
      if (explicit) setError(undefined);
    } catch (err) { if (explicit && !controller.signal.aborted) setError(err instanceof Error ? err.message : String(err)); }
    finally { if (workspaceRequest === controller) workspaceRequest = undefined; }
  };
  const saveFiles = async () => {
    if (!props.projectId || projectBusy() || saving()) return;
    setSaving(true); setError(undefined);
    try {
      const response = await fetch(props.endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: files(), revision: revision() }) });
      if (!response.ok) throw new Error(await readError(response, "Could not save workspace."));
      const data = await response.json() as ProjectSaveResponse;
      if (data.project) acceptWorkspace(data.project);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  };
  const visibleFiles = createMemo(() => [...files(), ...Array.from(readOnlyPaths(), path => ({ path, content: "" }))]);
  const fileTree = createMemo(() => buildFileTree(visibleFiles(), emptyFolders()));

  const selectedFile = () => visibleFiles().find(file => file.path === selectedPath()) ?? visibleFiles()[0];
  const selectedReadOnly = () => readOnlyPaths().has(selectedFile()?.path ?? "");
  const selectedContent = () => selectedFile()?.content ?? "";
  const highlightedContent = createMemo(() => highlightCode(selectedFile()?.path ?? "", selectedContent()));
  let lineNumberRef: HTMLDivElement | undefined;
  const codeLines = () => {
    const value = selectedContent();
    return value.length > 0 ? value.split("\n") : [""];
  };
  const lineNumbers = createMemo(() => codeLines().map((_, index) => index + 1));

  const confirmDiscardChanges = () =>
    window.confirm(t("You have unsaved project changes. Leave without saving?")) &&
    window.confirm(t("Unsaved project changes will be lost. Leave anyway?"));

  useBeforeLeave(event => {
    if (event.defaultPrevented) {
      return;
    }

    // The shared project layout preserves edits when changing views or threads.
    if (typeof event.to === "string") {
      const path = new URL(event.to, window.location.href).pathname;
      if (path.startsWith(`${props.tabBasePath}/`) && new URL(event.to, window.location.href).searchParams.has("thread")) return;
      if (path.startsWith(`${props.tabBasePath}/threads/`)) return;
    }
    if (!isDirty()) {
      return;
    }
    event.preventDefault();
    setTimeout(() => {
      if (confirmDiscardChanges()) {
        event.retry(true);
      }
    }, 0);
  });

  onMount(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty()) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    onCleanup(() => window.removeEventListener("beforeunload", handleBeforeUnload));
    const refresh = () => void reloadWorkspace();
    const poll = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    onCleanup(() => { clearInterval(poll); window.removeEventListener("focus", refresh); });
  });

  createEffect(on(() => props.sessionId, sessionId => {
    threadGeneration++;
    harnessGeneration++;
    harnessRequest?.abort();
    harnessRequest = undefined;
    setExpanded(false);
    setHarnessSessionId(sessionId);
    setHarnessInput(""); setHarnessMessages([]); setHarnessError(undefined);
    setThreadTitle(t("Loading thread…")); setThinkingLevel("medium"); setThinkingSaving(false);
    setHarnessSending(false); setQueueSubmitting(false);
    setHarnessText(""); setHarnessThinking(""); setHarnessTools([]); setHarnessStatus("");
    setHarnessLoading(true);
    const controller = new AbortController();
    onCleanup(() => { controller.abort(); harnessRequest?.abort(); threadGeneration++; harnessGeneration++; });
    const projectId = props.projectId;
    if (projectId && sessionId) {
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
      onCleanup(() => { clearInterval(historyPoll); window.removeEventListener("focus", syncHistory); });
    } else setHarnessError("Thread not found in this project.");
  }));

  const changeTab = (value: string) => props.onTabChange(normalizeTab(value) ?? "settings");

  const toggleExpanded = () => {
    if (!expanded()) {
      changeTab("files");
    }
    setExpanded(value => !value);
  };

  const syncHighlightScroll = (event: Event) => {
    const textarea = event.currentTarget as HTMLTextAreaElement;
    if (highlightRef) {
      highlightRef.scrollTop = textarea.scrollTop;
      highlightRef.scrollLeft = textarea.scrollLeft;
    }
    if (lineNumberRef) {
      lineNumberRef.scrollTop = textarea.scrollTop;
    }
  };

  const startHarnessResize = (event: PointerEvent) => {
    event.preventDefault();
    const pointerId = event.pointerId;
    const target = event.currentTarget as HTMLElement;
    const editor = target.closest(".project-file-editor") as HTMLElement | null;
    if (!editor) {
      return;
    }

    target.setPointerCapture(pointerId);
    setResizingHarness(true);

    const onMove = (moveEvent: PointerEvent) => {
      const rect = editor.getBoundingClientRect();
      const nextWidth = rect.right - moveEvent.clientX;
      const maxWidth = Math.max(280, rect.width - 360);
      setHarnessWidth(Math.round(Math.min(Math.max(nextWidth, 280), maxWidth)));
    };
    const onDone = () => {
      setResizingHarness(false);
      if (target.hasPointerCapture(pointerId)) {
        target.releasePointerCapture(pointerId);
      }
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onDone);
      target.removeEventListener("pointercancel", onDone);
    };

    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onDone);
    target.addEventListener("pointercancel", onDone);
  };

  const updateSelectedFile = (patch: Partial<ProjectFile>) => {
    if (projectBusy() || saving()) return;
    const currentPath = selectedFile()?.path;
    if (selectedReadOnly() || !currentPath) {
      return;
    }
    setFiles(current =>
      current.map(file => {
        if (file.path !== currentPath) {
          return file;
        }
        const next = { ...file, ...patch };
        if (patch.path !== undefined) {
          setSelectedPath(patch.path);
        }
        return next;
      }),
    );
  };

  const addFile = () => {
    if (projectBusy() || saving()) return;
    const path = window.prompt(t("New file path"), "spiders/new_spider.py")?.trim();
    if (!path) {
      return;
    }
    const reserved = runtimeRoot(path);
    if (reserved) return setError(`${t("Read-only")}: ${reserved}`);
    if (visibleFiles().some(file => file.path === path)) {
      setError(`File already exists: ${path}`);
      return;
    }
    setError(undefined);
    setFiles(current => [...current, { path, content: "" }].sort((left, right) => left.path.localeCompare(right.path)));
    setSelectedPath(path);
  };

  const renameFile = (path: string, nextPathValue: string) => {
    if (readOnlyPaths().has(path) || projectBusy() || saving()) return;
    const nextPath = nextPathValue.trim();
    if (!nextPath) {
      return;
    }
    if (nextPath === path) {
      return;
    }
    const reserved = runtimeRoot(nextPath);
    if (reserved) return setError(`${t("Read-only")}: ${reserved}`);
    if (visibleFiles().some(file => file.path === nextPath)) {
      setError(`File already exists: ${nextPath}`);
      return;
    }
    setError(undefined);
    setFiles(current =>
      current
        .map(file => (file.path === path ? { ...file, path: nextPath } : file))
        .sort((left, right) => left.path.localeCompare(right.path)),
    );
    setSelectedPath(nextPath);
  };

  const promptRenameFile = (path: string) => {
    const nextPath = window.prompt(t("Rename file path"), path);
    if (nextPath === null) {
      return;
    }
    renameFile(path, nextPath);
  };

  const deleteFile = (path: string) => {
    if (readOnlyPaths().has(path) || projectBusy() || saving()) return;
    if (files().length <= 1) {
      return;
    }
    if (!window.confirm(t("Delete {{path}}?", { path }))) {
      return;
    }
    const next = files().filter(item => item.path !== path);
    setFiles(next);
    setSelectedPath(next[0]?.path ?? "webuse.yaml");
  };

  const sendHarnessMessage = async (pendingMessageId?: number) => {
    if (queueSubmitting() || saving() || thinkingSaving() || harnessLoading()) return;
    const generation = threadGeneration;
    const current = () => !disposed && generation === threadGeneration;
    const prompt = harnessInput().trim();
    if (!prompt && !pendingMessageId) {
      return;
    }
    if (!props.projectId) {
      setHarnessError(t("Save the project before using the agent."));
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
          body: JSON.stringify({ projectId: props.projectId, sessionId: harnessSessionId(), message: prompt, queue: true, selectedPath: selectedPath() }),
        });
        if (!response.ok) throw new Error(await readError(response, "Could not queue message."));
        const data = await response.json();
        if (current()) { setHarnessMessages(data.messages); setHarnessSending(!!data.running); setProjectBusy(!!data.projectRunning); }
      } catch (error) {
        if (current()) {
          setHarnessError(error instanceof Error ? error.message : String(error));
          setHarnessInput(current => current || prompt);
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
          projectId: props.projectId,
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
      const saved = JSON.parse(savedSnapshot()) as ProjectFormValue;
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
            const saved = JSON.parse(savedSnapshot()) as ProjectFormValue;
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
      body: JSON.stringify({ projectId: props.projectId, sessionId: harnessSessionId(), questionId, answer }),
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
      const response = await fetch(`/api/assistant-project?project_id=${props.projectId}&session_id=${harnessSessionId()}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not stop the assistant.");
    } catch (error) { if (current()) setHarnessError(error instanceof Error ? error.message : String(error)); }
  };

  const changeThinkingLevel = async (level: ThinkingLevel) => {
    if (!props.projectId || thinkingSaving() || harnessLoading()) return;
    const generation = threadGeneration;
    const current = () => !disposed && generation === threadGeneration;
    setThinkingSaving(true);
    setHarnessError(undefined);
    harnessGeneration++;
    try {
      const response = await fetch("/api/assistant-project", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: props.projectId, sessionId: harnessSessionId(), thinkingLevel: level }),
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
      <Show when={props.projectId && harnessSessionId()} keyed>{sessionId => <ThreadBar projectId={props.projectId!} sessionId={sessionId} title={threadTitle()} running={harnessSending()} disabled={harnessLoading()} onTitle={setThreadTitle} />}</Show>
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
        disabled={!props.projectId}
        placeholder={props.projectId ? t("Ask about this project") : t("Save the project before using the agent")}
        starter={{ label: t("Convert this Scrapy project to Webuse"), prompt: conversionStarter }}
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

  const renderTreeNode = (node: FileTreeNode): JSX.Element => {
    if (node.type === "folder") {
      return (
        <Collapsible open={explorerLayout().expandedFolders.includes(node.path)} onOpenChange={open => setFolderOpen(node.path, open)} class="project-tree-folder">
          <CollapsibleTrigger class="project-tree-folder-trigger">
            <FiChevronRight class="project-tree-chevron" size={14} stroke-width={2} aria-hidden="true" />
            <FiFolder size={14} stroke-width={2} aria-hidden="true" />
            <span>{node.name}</span>
          </CollapsibleTrigger>
          <CollapsibleContent class="project-tree-folder-content">
            <For each={node.children}>{child => renderTreeNode(child)}</For>
          </CollapsibleContent>
        </Collapsible>
      );
    }

    return (
      <div
        class={`project-tree-file group ${selectedPath() === node.path ? "project-tree-file-active" : ""}`}
        onClick={() => setSelectedPath(node.path)}
      >
        <FiFile size={14} stroke-width={2} aria-hidden="true" />
        <span>{node.name}</span>
        <Show when={!readOnlyPaths().has(node.path)} fallback={<span class="ml-auto text-xs text-muted-foreground">{t("Read-only")}</span>}>
          <Button variant="secondary"
            aria-label={t("Rename {{path}}", { path: node.path })}
            class="project-tree-file-action opacity-0 focus:opacity-100 group-hover:opacity-100"
            size="icon"
            type="button"
            onClick={event => {
              event.stopPropagation();
              promptRenameFile(node.path);
            }}
          >
            <FiEdit3 size={12} stroke-width={2} aria-hidden="true" />
          </Button>
          <Button
            aria-label={t("Delete {{path}}", { path: node.path })}
            class="project-tree-file-action opacity-0 focus:opacity-100 group-hover:opacity-100"
            size="icon"
            variant="destructive"
            type="button"
            disabled={files().length <= 1}
            onClick={event => {
              event.stopPropagation();
              deleteFile(node.path);
            }}
          >
            <FiTrash2 size={12} stroke-width={2} aria-hidden="true" />
          </Button>
        </Show>
      </div>
    );
  };

  const submitProject = async (event: SubmitEvent) => {
    event.preventDefault();
    if (projectBusy() || saving()) return;
    setError(undefined);
    setSaving(true);

    try {
      deriveConfig();
      projectSettings(files().find(file => file.path === "webuse.yaml")?.content || "");

      const response = await fetch(props.endpoint, {
        method: props.method,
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
      if (props.method === "POST" && data.project?.id) {
        navigate(`/projects/${data.project.id}/files`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save project");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <TabsContent value="run" class="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <Show when={props.projectId}>{id => <ProjectRun projectId={id()} unsaved={isDirty()} busy={saving() || projectBusy()} />}</Show>
    </TabsContent>
    <form
      class={`${activeTab() === "run" ? "hidden" : "flex"} min-h-0 flex-1 flex-col overflow-hidden ${
        expanded() ? "fixed inset-2 z-50 rounded-lg border border-border bg-background p-4 shadow-2xl" : ""
      } ${activeTab() === "harness" && !expanded() ? "-mx-3" : ""}`}
      onSubmit={submitProject}
    >
      {error() && (
        <div class="mb-4 rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error()}
        </div>
      )}
      <div class="flex min-h-0 flex-1 flex-col gap-4">
        <div class="flex min-h-0 flex-1 flex-col gap-4">
          <Show when={props.projectId && activeTab() !== "harness" && externalChange()}>
            <div class="shrink-0 text-xs text-warning">{t("Files changed on disk. Reload before saving; your editor changes have been kept.")}</div>
          </Show>

          <TabsContent value="harness" class="flex min-h-0 flex-1 flex-col">
            <div class="project-harness-full flex min-h-0 w-full flex-1 flex-col">
              {renderHarness()}
            </div>
          </TabsContent>

          <TabsContent value="settings" class="overflow-y-auto px-4 py-6 sm:px-6">
            <div class="grid w-full max-w-lg justify-items-start gap-4">
              <TextField class="w-full" value={name()} required onChange={value => setName(value)}>
                <TextFieldLabel>{t("Project name")}</TextFieldLabel>
                <TextFieldInput />
              </TextField>
              <Button variant="primary" type="submit" disabled={saving() || projectBusy()}>
                {saving() ? t("Saving...") : props.submitLabel}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="files" class="flex min-h-0 flex-1 flex-col">
            <div class="flex min-h-0 flex-1 flex-col gap-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2 text-sm text-foreground">
                  <Button variant="secondary"
                    aria-label={fileSidebarOpen() ? t("Collapse file sidebar") : t("Expand file sidebar")}
                    size="icon"
                    type="button"
                    onClick={() => setFileSidebarOpen(value => !value)}
                  >
                    <FiSidebar size={14} stroke-width={2} aria-hidden="true" />
                  </Button>
                  <span class="min-w-0 truncate font-mono text-xs text-muted-foreground">
                    {selectedFile()?.path ?? t("No file selected")}
                  </span>
                  <Show when={isDirty()}>
                    <FiAlertCircle
                      aria-label={t("Unsaved changes")}
                      class="shrink-0 text-warning"
                      size={14}
                      stroke-width={2}
                    />
                  </Show>
                </div>
                <div class="ml-auto flex min-w-0 items-center gap-2">
                  <Show when={expanded()}><div class="min-w-0 max-w-48"><ModelIndicator /></div></Show>
                  <Button variant="secondary"
                    aria-label={expanded() ? t("Collapse editor") : t("Expand editor")}
                    size="icon"
                    type="button"
                    onClick={toggleExpanded}
                  >
                    {expanded() ? (
                      <FiMinimize2 size={13} stroke-width={2} aria-hidden="true" />
                    ) : (
                      <FiMaximize2 size={13} stroke-width={2} aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>

              <div
                class={`project-file-editor ${fileSidebarOpen() ? "" : "project-file-editor-tree-collapsed"}`}
                style={{ "--project-harness-width": `${harnessWidth()}px` }}
              >
                <Show when={fileSidebarOpen()}>
                  <aside class="project-file-tree">
                    <div class="mb-2 flex items-center justify-between gap-2">
                      <span class="text-xs font-medium uppercase text-muted-foreground">{t("Files")}</span>
                      <div class="flex shrink-0 items-center gap-1.5">
                        <Button variant="secondary"
                          aria-label={t("Add file")}
                          size="icon"
                          type="button"
                          onClick={addFile}
                        >
                          <FiPlus size={13} stroke-width={2} aria-hidden="true" />
                        </Button>
                        <Button variant="secondary"
                          aria-label={t("Collapse file sidebar")}
                          size="icon"
                          type="button"
                          onClick={() => setFileSidebarOpen(false)}
                        >
                          <FiChevronsLeft size={13} stroke-width={2} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <Show when={fileTree().length > 0}>
                      <div class="project-tree">
                        <For each={fileTree()}>{node => renderTreeNode(node)}</For>
                      </div>
                    </Show>
                  </aside>
                </Show>

                <Show when={!fileSidebarOpen()}>
                  <Button variant="secondary"
                    aria-label={t("Expand file sidebar")}
                    class="project-file-tree-rail"
                    size="icon"
                    type="button"
                    onClick={() => setFileSidebarOpen(true)}
                  >
                    <FiChevronsRight size={13} stroke-width={2} aria-hidden="true" />
                  </Button>
                </Show>

                <div class="project-code-pane">
                  <Show when={selectedReadOnly() && props.projectId} fallback={
                    <div class="highlighted-editor">
                      <div ref={lineNumberRef} class="editor-line-numbers" aria-hidden="true">
                        <For each={lineNumbers()}>{number => <div>{number}</div>}</For>
                      </div>
                      <pre ref={highlightRef} class="syntax-highlight" aria-hidden="true">
                        <code innerHTML={highlightedContent() + "\n"} />
                      </pre>
                      <textarea
                        aria-label={selectedFile() ? t("Edit {{path}}", { path: selectedFile()!.path }) : t("File editor")}
                        readOnly={projectBusy() || saving()}
                        spellcheck={false}
                        value={selectedContent()}
                        wrap="off"
                        onInput={event => updateSelectedFile({ content: event.currentTarget.value })}
                        onScroll={syncHighlightScroll}
                      />
                    </div>
                  }>
                    <ReadOnlyProjectFile projectId={props.projectId!} path={selectedFile()!.path} revision={revision()} />
                  </Show>
                </div>

                <div
                  aria-label={t("Resize agent panel")}
                  class={`project-harness-resizer ${resizingHarness() ? "project-harness-resizer-active" : ""}`}
                  role="separator"
                  tabIndex={0}
                  onPointerDown={startHarnessResize}
                />

                <aside class="project-harness">
                  <div class="flex items-center gap-2 border-b border-border px-3 py-2 text-sm font-medium text-foreground">
                    <FiMessageSquare size={14} stroke-width={2} aria-hidden="true" />
                    <span>{t("Agent")}</span>
                  </div>
                  <div class="flex min-h-0 flex-1 flex-col p-3">
                    {renderHarness()}
                  </div>
                </aside>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="visual" class="flex min-h-0 flex-1 flex-col">
            <ProjectVisual files={files()} />
          </TabsContent>
        </div>

        <Show when={props.projectId && activeTab() === "files"}>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" type="button" disabled={saving() || projectBusy()} onClick={() => void reloadWorkspace(true)}>{t("Reload files")}</Button>
            <Button variant="primary" type="button" disabled={saving() || projectBusy()} onClick={() => void saveFiles()}>{t("Save files")}</Button>
          </div>
        </Show>
      </div>
    </form>
    </>
  );
}
