import { defineRouteMiddleware, type StarlightRouteData } from "@astrojs/starlight/route-data";
import { sectionForPage } from "./navigation";

type SidebarEntry = StarlightRouteData["sidebar"][number];

function containsLink(entries: SidebarEntry[], href: string): boolean {
  return entries.some((entry) =>
    entry.type === "link" ? entry.href === href : containsLink(entry.entries, href),
  );
}

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const route = locals.starlightRoute;
  const section = sectionForPage(route.id);
  const group = route.sidebar.find((entry) => entry.label === section.label);
  if (group?.type !== "group") return;

  route.sidebar = group.entries;
  // Keep previous/next navigation within the selected documentation section.
  for (const direction of ["prev", "next"] as const) {
    const link = route.pagination[direction];
    if (link && !containsLink(route.sidebar, link.href)) {
      route.pagination[direction] = undefined;
    }
  }
});
