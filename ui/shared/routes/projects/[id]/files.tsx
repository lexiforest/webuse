import { useI18n } from "../../../lib/i18n/context";
import { runtimeRoot } from "../../../lib/runtime-paths";
import { For, Show, createMemo, createSignal } from "solid-js";
import { useProject, type ProjectFile } from "../../../components/ProjectProvider";
import type { JSX } from "@solidjs/web";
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
import { Button } from "../../../components/ui/button";
import ReadOnlyProjectFile from "../../../components/ReadOnlyProjectFile";
import ModelIndicator from "../../../components/ModelIndicator";
import { highlightCode } from "../../../lib/highlight-code";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../../components/ui/Collapsible";
import { TabsContent } from "../../../components/ui/Tabs";

type FileTreeNode = {
  name: string;
  path: string;
  type: "folder" | "file";
  children: FileTreeNode[];
};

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

export default function Files() {
  const { t } = useI18n();
  const {
    projectId, files, setFiles, revision, saving, projectBusy, isDirty,
    setError, reloadWorkspace, saveFiles, visibleFiles, readOnlyPaths, emptyFolders,
    selectedPath, setSelectedPath, explorerLayout, fileSidebarOpen, setFileSidebarOpen,
    setFolderOpen, harnessWidth, setHarnessWidth, expanded, setExpanded, Agent,
  } = useProject();
  const toggleExpanded = () => setExpanded(value => !value);
  const [resizingHarness, setResizingHarness] = createSignal(false);
  let highlightRef: HTMLPreElement | undefined;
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
    if (patch.path !== undefined) setSelectedPath(patch.path);
    setFiles(current =>
      current.map(file => {
        if (file.path !== currentPath) {
          return file;
        }
        return { ...file, ...patch };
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

  return (
    <TabsContent value="files" class="flex min-h-0 flex-1 flex-col gap-4">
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
            <Show when={selectedReadOnly()} fallback={
              <div class="highlighted-editor">
                <div ref={lineNumberRef} class="editor-line-numbers" aria-hidden="true">
                  <For each={lineNumbers()}>{number => <div>{number}</div>}</For>
                </div>
                <pre ref={highlightRef} class="syntax-highlight" aria-hidden="true">
                  <code innerHTML={highlightedContent() + "\n"} />
                </pre>
                <textarea
                  aria-label={selectedFile() ? t("Edit {{path}}", { path: selectedFile()!.path }) : t("File editor")}
                  readonly={projectBusy() || saving()}
                  spellcheck={false}
                  value={selectedContent()}
                  wrap="off"
                  onInput={event => updateSelectedFile({ content: event.currentTarget.value })}
                  onScroll={syncHighlightScroll}
                />
              </div>
            }>
              <ReadOnlyProjectFile projectId={projectId} path={selectedFile()!.path} revision={revision()} />
            </Show>
          </div>

          <div
            aria-label={t("Resize agent panel")}
            class={`project-harness-resizer ${resizingHarness() ? "project-harness-resizer-active" : ""}`}
            role="separator"
            tabindex={0}
            onPointerDown={startHarnessResize}
          />

          <aside class="project-harness">
            <div class="flex items-center gap-2 border-b border-border px-3 py-2 text-sm font-medium text-foreground">
              <FiMessageSquare size={14} stroke-width={2} aria-hidden="true" />
              <span>{t("Agent")}</span>
            </div>
            <div class="flex min-h-0 flex-1 flex-col p-3">
              <Agent />
            </div>
          </aside>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <Button variant="secondary" type="button" disabled={saving() || projectBusy()} onClick={() => void reloadWorkspace(true)}>{t("Reload files")}</Button>
        <Button variant="primary" type="button" disabled={saving() || projectBusy()} onClick={() => void saveFiles()}>{t("Save files")}</Button>
      </div>
    </TabsContent>
  );
}
