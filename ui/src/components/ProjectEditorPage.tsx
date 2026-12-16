import { useI18n } from "~/lib/i18n/context";
import { useLocation, useNavigate, useParams, useSearchParams } from "@solidjs/router";
import { Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import ProjectForm, { type ProjectFormTab, type ProjectFormValue } from "~/components/ProjectForm";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/Tabs";

type ProjectDetail = ProjectFormValue & {
  id: number;
};

export default function ProjectEditorPage() {
  const { t } = useI18n();
  const params = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const sessionId = createMemo(() => Number(params.threadId || search.thread) || undefined);
  const [project, setProject] = createSignal<ProjectDetail>();
  const [error, setError] = createSignal<string>();
  const [expanded, setExpanded] = createSignal(false);
  const [menuHidden, setMenuHidden] = createSignal(false);
  const tabFromPath = (): ProjectFormTab => {
    const view = location.pathname.split("/")[3];
    return view === "files" || view === "settings" || view === "visual" || view === "run" ? view : "harness";
  };
  const [activeTab, setActiveTab] = createSignal<ProjectFormTab>(tabFromPath());
  createEffect(() => { setActiveTab(tabFromPath()); setMenuHidden(false); });
  const changeTab = (value: string) => {
    const tab = value as ProjectFormTab;
    const base = `/projects/${params.id}`;
    const href = tab === "harness" ? (sessionId() ? `${base}/threads/${sessionId()}` : base) : `${base}/${tab}${sessionId() ? `?thread=${sessionId()}` : ""}`;
    if (href !== location.pathname + location.search) navigate(href);
  };

  createEffect(() => {
    const id = params.id;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    setProject(undefined);
    setExpanded(false);
    setError(undefined);
    void (async () => {
      try {
        const response = await fetch(`/api/projects?id=${id}&watch=1`, { signal: controller.signal });
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || `Failed to load project (${response.status})`);
        }

        const data = (await response.json()) as { project: ProjectDetail };
        if (controller.signal.aborted) return;
        setProject(data.project);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Failed to load project");
      }
    })();
  });

  createEffect(() => {
    const id = params.id;
    if (params.threadId || search.thread) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void (async () => {
      try {
        const response = await fetch(`/api/assistant-threads?project_id=${id}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load project threads.");
        let selected = (await response.json()).threads[0] as { id: number } | undefined;
        if (!selected) {
          const created = await fetch("/api/assistant-threads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: Number(id) }), signal: controller.signal });
          if (!created.ok) throw new Error("Could not create a thread.");
          selected = (await created.json()).thread;
        }
        if (controller.signal.aborted) return;
        navigate(activeTab() === "harness" ? `/projects/${id}/threads/${selected!.id}` : `/projects/${id}/${activeTab()}?thread=${selected!.id}`, { replace: true });
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not select a thread.");
      }
    })();
  });

  return (
      <Tabs value={activeTab()} onChange={changeTab} class="min-h-0 flex-1" onKeyDown={event => { if (event.key === "Escape") setMenuHidden(false); }}>
        <Show when={!expanded()}>
          <div class="project-chat-menu flex min-w-0 items-center gap-3" classList={{ "project-chat-menu-hidden": menuHidden() }} inert={menuHidden()} aria-hidden={menuHidden()}>
          <TabsList variant="line">
            <TabsTrigger value="harness">{t("Agent")}</TabsTrigger>
            <TabsTrigger value="files">{t("Files")}</TabsTrigger>
            <TabsTrigger value="visual">{t("Visual")}</TabsTrigger>
            <TabsTrigger value="run">{t("Run")}</TabsTrigger>
            <TabsTrigger value="settings">{t("Settings")}</TabsTrigger>
          </TabsList>
          <Show when={project()}>
            {value => <span class="min-w-0 truncate text-xs text-muted-foreground" title={value().workspaceDisplayPath ?? value().workspacePath}>{value().workspaceDisplayPath ?? value().workspacePath}</span>}
          </Show>
          </div>
        </Show>
        <Show
          when={project()?.id === Number(params.id) && (params.threadId || search.thread) ? project() : undefined}
          keyed
          fallback={
            <div class="rounded-lg border border-border bg-background p-6 text-sm text-muted-foreground">
              {error() || t("Loading project...")}
            </div>
          }
        >
          {value => (
            <ProjectForm
              defaultTab={activeTab()}
              onTabChange={changeTab}
              onExpandedChange={setExpanded}
              onChatScroll={direction => { if (activeTab() === "harness") setMenuHidden(direction === "down"); }}
              endpoint={`/api/projects?id=${value.id}`}
              initialValue={value}
              method="PUT"
              projectId={value.id}
              sessionId={value.id === Number(params.id) ? sessionId() : undefined}
              submitLabel={t("Save project")}
              tabBasePath={`/projects/${value.id}`}
            />
          )}
        </Show>
      </Tabs>
  );
}
