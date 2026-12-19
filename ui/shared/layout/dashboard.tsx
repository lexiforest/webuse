import { useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { Button } from "../components/ui/button";
import { useIsRouting, useLocation } from "@solidjs/router";
import ProjectNavigation from "../components/ProjectNavigation";
import ModelIndicator from "../components/ModelIndicator";
import ThemeToggle from "../components/ThemeToggle";
import LanguageSelect from "../components/LanguageSelect";
import { For, Show, type ParentProps } from "solid-js";
import { useSidebar } from "../components/SidebarProvider";
import { AiFillCloud, AiFillGithub } from "solid-icons/ai";
import type { IconTypes } from "solid-icons";
import {
  FiActivity,
  FiChevronDown,
  FiChevronRight,
  FiChevronsLeft,
  FiChevronsRight,
  FiClipboard,
  FiFolder,
  FiHome,
  FiPlus,
  FiSettings,
} from "solid-icons/fi";

const allTabs = [
  { href: "/", label: "Home", icon: FiHome },
  { href: "/projects", label: "Projects", icon: FiFolder },
  { href: "/stats", label: "Stats", icon: FiActivity },
  { href: "/executions", label: "Executions", icon: FiClipboard },
  { href: "/settings", label: "Settings", icon: FiSettings },
];

export default function Dashboard(props: ParentProps) {
  const { href, relative, settings } = useWebuse();
  const { t } = useI18n();
  const location = useLocation();
  const tabs = settings ? allTabs : allTabs.filter(tab => tab.href !== "/settings");
  const navigating = useIsRouting();
  const currentTab = () => (relative(location.pathname) ?? "").split("/")[1] || "home";
  const { collapsed, projectsExpanded, projects, projectsLoading, projectsError, refreshProjects, toggleCollapsed, toggleProjects } = useSidebar();
  const activeProjectId = () => Number((relative(location.pathname) ?? "").match(/^\/projects\/(\d+)(?:\/|$)/)?.[1]);

  const projectList = (id: string, fill = false) => (
    <ul id={id} class={`mt-1 space-y-1 overflow-y-auto border-l border-border pl-2 text-sm ${fill ? "min-h-0 flex-1" : "max-h-[40vh]"}`}>
      <Show when={projectsLoading()}><li class="px-3 py-2 text-muted-foreground">{t("Loading projects…")}</li></Show>
      <Show when={projectsError()}>
        <li><button type="button" class="px-3 py-2 text-left text-warning" onClick={() => refreshProjects()}>{t("Could not load projects. Retry")}</button></li>
      </Show>
      <For each={projects()} fallback={<Show when={!projectsLoading() && !projectsError()}><li class="px-3 py-2 text-muted-foreground">{t("No projects yet.")}</li></Show>}>
        {project => <ProjectNavigation project={project} active={activeProjectId() === project.id} />}
      </For>
    </ul>
  );

  return (
    <div class="relative flex h-full flex-col bg-background text-foreground md:flex-row">
      <header class="shrink-0 border-b border-border bg-sidebar px-3 py-3 md:hidden">
        <div class="mb-3 flex items-center justify-between gap-3">
          <a href={href("/")} class="text-lg font-bold text-brand">
            webuse
          </a>
          <div class="flex min-w-0 flex-wrap items-center justify-end gap-2"><div class="min-w-0 max-w-40"><ModelIndicator /></div><div class="flex items-center gap-2"><ThemeToggle /><LanguageSelect /></div></div>
        </div>
        <nav class="-mx-3 overflow-x-auto px-3">
          <ul class="flex min-w-max gap-2">
            <For each={tabs}>{tab => tab.href === "/projects" ? (
              <ProjectsNavigation active={currentTab() === "projects"} compact={false} open={projectsExpanded()}
                controls="mobile-projects" onToggle={() => toggleProjects()} />
            ) : <Tab {...tab} active={currentTab() === tab.label.toLowerCase()} compact={false} />}</For>
          </ul>
        </nav>
        <Show when={projectsExpanded()}>{projectList("mobile-projects")}</Show>
      </header>

      <aside
        class={`group/sidebar relative hidden shrink-0 flex-col border-r border-border bg-sidebar transition-[width,padding] duration-200 md:flex ${
          collapsed() ? "w-18 px-3 py-6" : "w-64 p-6"
        }`}
      >
        <div class={`mb-6 flex h-8 shrink-0 items-center ${collapsed() ? "justify-center" : ""}`}>
          <a href={href("/")} class={`min-w-0 font-bold text-brand ${collapsed() ? "text-xs" : "text-xl"}`}>
            webuse
          </a>
        </div>
        <nav class="min-h-0 flex-1">
          <ul class="flex h-full min-h-0 flex-col gap-2">
            <For each={tabs}>
              {tab => tab.href === "/projects" ? (
                <ProjectsNavigation active={currentTab() === "projects"} compact={collapsed()}
                  fill={!collapsed() && projectsExpanded()}
                  open={!collapsed() && projectsExpanded()} controls="desktop-projects" onToggle={() => toggleProjects(collapsed())}>
                  <Show when={!collapsed() && projectsExpanded()}>{projectList("desktop-projects", true)}</Show>
                </ProjectsNavigation>
              ) : (
                <Tab
                  {...tab}
                  active={currentTab() === tab.label.toLowerCase()}
                  compact={collapsed()}
                />
              )}
            </For>
          </ul>
        </nav>
        <Button size="icon" variant="secondary"
          class="absolute -right-4 top-6 z-20 border-0 bg-sidebar opacity-0 transition-opacity hover:bg-secondary group-hover/sidebar:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          aria-label={collapsed() ? t("Expand navigation") : t("Collapse navigation")}
          aria-expanded={!collapsed() ? "true" : "false"}
          title={collapsed() ? t("Expand navigation") : t("Collapse navigation")}
          type="button"
          onClick={toggleCollapsed}
        >
          {collapsed() ? (
            <FiChevronsRight size={15} stroke-width={2} aria-hidden="true" />
          ) : (
            <FiChevronsLeft size={15} stroke-width={2} aria-hidden="true" />
          )}
        </Button>
        <hr class="my-4 h-px w-full shrink-0 border-0 bg-secondary" />
        <div class={`flex shrink-0 flex-col gap-2 text-sm text-muted-foreground ${collapsed() ? "items-center" : ""}`}>
          <div class="flex items-center gap-2">
            <AiFillGithub size={16} aria-hidden="true" />
            <Show when={!collapsed()}>
              <span>github:</span>
              <a class="text-primary hover:text-primary-hover" href="https://github.com/lexiforest/webuse">
                lexiforest/webuse
              </a>
            </Show>
          </div>
          <div class="flex items-center gap-2">
            <AiFillCloud size={16} aria-hidden="true" />
            <Show when={!collapsed()}>
              <span>hosting:</span>
              <a class="text-primary hover:text-primary-hover" href="https://impersonate.pro">
                impersonate.pro
              </a>
            </Show>
          </div>
        </div>
      </aside>

      <Show when={navigating()}>
        <div role="progressbar" aria-label={t("Loading…")} class="fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse bg-primary" />
      </Show>
      <main aria-busy={navigating() ? "true" : "false"} class="flex min-h-0 min-w-0 flex-grow flex-col overflow-auto bg-background px-3 py-2">
        <div class="absolute right-3 top-3 z-40 hidden items-center gap-2 md:flex"><div class="min-w-0 max-w-48"><ModelIndicator /></div><ThemeToggle /><LanguageSelect /></div>
        {props.children}
      </main>
    </div>
  );
}

function ProjectsNavigation(props: ParentProps<{ active: boolean; compact: boolean; open: boolean; controls: string; fill?: boolean; onToggle: () => void }>) {
  const { href } = useWebuse();
  const { t } = useI18n();
  return (
    <li class={props.fill ? "flex min-h-0 flex-1 flex-col" : "shrink-0"}>
      <div class="projects-navigation-row relative shrink-0">
      <a href={href("/projects")} aria-label={t("Projects")} aria-current={props.active ? "page" : undefined}
        title={props.compact ? t("Projects") : undefined}
        class={`relative flex w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg py-2 transition-colors ${props.active ? "bg-brand-soft text-brand" : "text-foreground hover:bg-secondary"} ${props.compact ? "justify-center px-2" : "pl-4 pr-10"}`}>
        <span class={`grid h-6 w-6 shrink-0 place-items-center rounded ${props.active ? "bg-brand/10 text-brand" : "bg-card text-muted-foreground"}`}>
          <FiFolder size={17} stroke-width={2} aria-hidden="true" />
        </span>
        <Show when={!props.compact}>
          <span class="flex-1 text-left">{t("Projects")}</span>
        </Show>
      </a>
      <Show when={!props.compact}>
        <button type="button" aria-label={props.open ? t("Collapse projects") : t("Expand projects")}
          aria-expanded={props.open ? "true" : "false"} aria-controls={props.controls} onClick={props.onToggle}
          class="absolute left-0 top-0 grid h-full w-4 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary">
          <Show when={props.open} fallback={<FiChevronRight size={14} aria-hidden="true" />}><FiChevronDown size={14} aria-hidden="true" /></Show>
        </button>
      </Show>
      <a href={href("/projects/create")} aria-label={t("Create project")} title={t("Create project")}
        class={`projects-create-action absolute grid place-items-center rounded text-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary ${props.compact ? "right-0 top-0 h-5 w-5 bg-sidebar" : "right-1 top-1 h-8 w-8"}`}>
        <FiPlus size={16} aria-hidden="true" />
      </a>
      </div>
      {props.children}
    </li>
  );
}

function Tab(props: { href: string; label: string; icon: IconTypes; active: boolean; compact: boolean }) {
  const { href } = useWebuse();
  const { label } = useI18n();
  const Icon = props.icon;

  return (
    <li class="shrink-0">
      <a
        href={href(props.href)}
        aria-current={props.active ? "page" : undefined}
        title={props.compact ? label(props.label) : undefined}
        class={`flex items-center gap-2 whitespace-nowrap rounded-lg py-2 transition-colors ${
          props.active ? "bg-brand-soft text-brand" : "text-foreground hover:bg-secondary"
        } ${props.compact ? "justify-center px-2" : "px-4"}`}
      >
        <span
          class={`grid h-6 w-6 shrink-0 place-items-center rounded ${
            props.active ? "bg-brand/10 text-brand" : "bg-card text-muted-foreground"
          }`}
          aria-hidden="true"
        >
          <Icon size={17} stroke-width={2} />
        </span>
        <Show when={!props.compact}>
          <span>{label(props.label)}</span>
        </Show>
      </a>
    </li>
  );
}
