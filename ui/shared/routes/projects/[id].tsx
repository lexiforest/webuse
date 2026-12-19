import { useWorkspaceNavigate, useWebuse } from "../../context";
import { useI18n } from "../../lib/i18n/context";
import { useLocation, useParams, useSearchParams } from "@solidjs/router";
import { Show, createEffect, createMemo, createSignal, type ParentProps } from "solid-js";

import { ProjectProvider, useProject, type ProjectValue } from "../../components/ProjectProvider";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/Tabs";

type ProjectTab = "harness" | "settings" | "files" | "visual" | "run";
type ProjectDetail = ProjectValue & {
  id: number;
};

export default function ProjectLayout(props: ParentProps) {
  const { client, relative } = useWebuse();
  const { t } = useI18n();
  const params = useParams();
  const navigate = useWorkspaceNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const sessionId = createMemo(() => Number(params.threadId || search.thread) || undefined);
  const [project, setProject] = createSignal<ProjectDetail>();
  const [error, setError] = createSignal<string>();
  const tabFromPath = (): ProjectTab => {
    const view = (relative(location.pathname) ?? "").split("/")[3];
    return view === "files" || view === "settings" || view === "visual" || view === "run" ? view : "harness";
  };
  const activeTab = createMemo(tabFromPath);
  const [menuHidden, setMenuHidden] = createSignal(false);
  createEffect(activeTab, () => { setMenuHidden(false); });
  const changeTab = (value: string) => {
    const tab = value as ProjectTab;
    const base = `/projects/${params.id}`;
    const href = tab === "harness" ? (sessionId() ? `${base}/threads/${sessionId()}` : base) : `${base}/${tab}${sessionId() ? `?thread=${sessionId()}` : ""}`;
    if (href !== (relative(location.pathname) ?? "") + location.search) navigate(href);
  };

  createEffect(() => params.id, id => {
    if (!id) return;
    const controller = new AbortController();
    setProject(undefined);
    setError(undefined);
    void (async () => {
      try {
        const query = new URLSearchParams({ id });
        if (client.capabilities.localFiles) query.set("watch", "1");
        const response = await client.request(`projects?${query}`, { signal: controller.signal });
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
    return () => controller.abort();
  });

  createEffect(() => sessionId() ? undefined : params.id, id => {
    if (!id) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await client.request(`assistant-threads?project_id=${id}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load project threads.");
        let selected = (await response.json()).threads[0] as { id: number } | undefined;
        if (!selected) {
          const created = await client.request("assistant-threads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: Number(id) }), signal: controller.signal });
          if (!created.ok) throw new Error("Could not create a thread.");
          selected = (await created.json()).thread;
        }
        if (controller.signal.aborted) return;
        navigate(activeTab() === "harness" ? `/projects/${id}/threads/${selected!.id}` : `/projects/${id}/${activeTab()}?thread=${selected!.id}`, { replace: true });
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not select a thread.");
      }
    })();
    return () => controller.abort();
  });

  return (
    <Tabs value={activeTab()} onValueChange={value => value && changeTab(value)} class="min-h-0 flex-1" onKeyDown={event => { if (event.key === "Escape") setMenuHidden(false); }}>
      <Show
        when={project()?.id === Number(params.id) ? project() : undefined}
        keyed
        fallback={
          <div class="rounded-lg border border-border bg-background p-6 text-sm text-muted-foreground">
            {error() || t("Loading project...")}
          </div>
        }
      >
        {value => (
          <ProjectProvider
            initialValue={value}
            sessionId={sessionId()}
            onChatScroll={direction => { if (activeTab() === "harness") setMenuHidden(direction === "down"); }}
          >
            <ProjectTabs tab={activeTab()} hidden={menuHidden()} path={client.capabilities.localFiles ? value.workspaceDisplayPath ?? value.workspacePath : undefined}>
              <Show when={sessionId()} fallback={error() || t("Loading thread…")}>
                {props.children}
              </Show>
            </ProjectTabs>
          </ProjectProvider>
        )}
      </Show>
    </Tabs>
  );
}

function ProjectTabs(props: ParentProps<{ tab: ProjectTab; hidden: boolean; path?: string }>) {
  const { t } = useI18n();
  const { expanded, setExpanded, error, externalChange } = useProject();
  createEffect(() => props.tab, tab => { if (tab !== "files") setExpanded(false); });
  return (
    <>
      <Show when={!expanded()}>
        <div class={["project-chat-menu flex min-w-0 items-center gap-3", { "project-chat-menu-hidden": props.hidden }]} inert={props.hidden} aria-hidden={props.hidden ? "true" : "false"}>
          <TabsList variant="line">
            <TabsTrigger value="harness">{t("Agent")}</TabsTrigger>
            <TabsTrigger value="files">{t("Files")}</TabsTrigger>
            <TabsTrigger value="visual">{t("Visual")}</TabsTrigger>
            <TabsTrigger value="run">{t("Run")}</TabsTrigger>
            <TabsTrigger value="settings">{t("Settings")}</TabsTrigger>
          </TabsList>
          <span class="min-w-0 truncate text-xs text-muted-foreground" title={props.path}>{props.path}</span>
        </div>
      </Show>
      <div class={["flex min-h-0 flex-1 flex-col gap-4 overflow-hidden", {
        "fixed inset-2 z-50 rounded-lg border border-border bg-background p-4 shadow-2xl": expanded(),
        "-mx-3": props.tab === "harness",
      }]}>
        <Show when={props.tab !== "run" && error()}>
          <div class="rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error()}</div>
        </Show>
        <Show when={props.tab !== "run" && props.tab !== "harness" && externalChange()}>
          <div class="shrink-0 text-xs text-warning">{t("Files changed on disk. Reload before saving; your editor changes have been kept.")}</div>
        </Show>
        {props.children}
      </div>
    </>
  );
}
