import { lazy } from "solid-js";
import type { RouteDefinition } from "@solidjs/router";
import { basePath, type WebuseCapabilities } from "./protocol";

export const pages = {
  home: lazy(() => import("./routes/index")),
  about: lazy(() => import("./routes/about")),
  stats: lazy(() => import("./routes/stats")),
  projects: lazy(() => import("./routes/projects/index")),
  create: lazy(() => import("./routes/projects/create")),
  convert: lazy(() => import("./routes/projects/convert")),
  project: lazy(() => import("./routes/projects/[id]")),
  agent: lazy(() => import("./routes/projects/[id]/index")),
  thread: lazy(() => import("./routes/projects/[id]/threads/[threadId]")),
  files: lazy(() => import("./routes/projects/[id]/files")),
  visual: lazy(() => import("./routes/projects/[id]/visual")),
  run: lazy(() => import("./routes/projects/[id]/run")),
  projectSettings: lazy(() => import("./routes/projects/[id]/settings")),
  executions: lazy(() => import("./routes/executions/index")),
  logs: lazy(() => import("./routes/executions/[id]/logs")),
  data: lazy(() => import("./routes/executions/[id]/data")),
  monitor: lazy(() => import("./routes/executions/[id]/monitor")),
  notFound: lazy(() => import("./routes/[...404]")),
};

export function webuseRoutes(base: string, capabilities: WebuseCapabilities, settings?: RouteDefinition["component"]): RouteDefinition[] {
  const prefix = basePath(base);
  const routes: RouteDefinition<string>[] = [
    { path: "/", component: pages.home },
    { path: "/about", component: pages.about },
    { path: "/stats", component: pages.stats },
    { path: "/projects", component: pages.projects },
    { path: "/projects/create", component: pages.create },
    // Reserve "convert" even when disabled so it cannot match a project ID.
    { path: "/projects/convert", component: capabilities.localFiles ? pages.convert : pages.notFound },
    { path: "/projects/:id", component: pages.project, children: [
      { path: "/", component: pages.agent },
      { path: "/threads/:threadId", component: pages.thread },
      { path: "/files", component: pages.files },
      { path: "/visual", component: pages.visual },
      { path: "/run", component: pages.run },
      { path: "/settings", component: pages.projectSettings },
    ] },
    { path: "/executions", component: pages.executions },
    { path: "/executions/:id/logs", component: pages.logs },
    { path: "/executions/:id/data", component: pages.data },
    { path: "/executions/:id/monitor", component: pages.monitor },
    { path: "/*404", component: pages.notFound },
  ];
  if (settings) routes.push({ path: "/settings", component: settings });
  return routes.map(route => ({ ...route, path: prefix + route.path }));
}
