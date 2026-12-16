import type { StarlightUserConfig } from "@astrojs/starlight/types";

type Sidebar = NonNullable<StarlightUserConfig["sidebar"]>;

export const sections = [
  {
    label: "Documentation",
    slug: "",
    items: [
      {
        label: "Start here",
        items: [
          { label: "Overview", slug: "" },
          { slug: "user-guide/installation" },
          { slug: "user-guide/webuse-agent" },
          { slug: "user-guide/build-with-code" },
          { slug: "user-guide/with-codex" },
          { slug: "user-guide/vs-scrapy" },
          { slug: "user-guide/convert-scrapy" },
        ],
      },
      {
        label: "Core concepts",
        items: [
          { slug: "concepts/how-it-works" },
          { slug: "concepts/architecture" },
          { slug: "concepts/code-first-projects" },
          { slug: "concepts/monitoring-and-recovery" },
        ],
      },
      {
        label: "Examples",
        items: [
          { slug: "examples" },
          { slug: "examples/scrapy" },
        ],
      },
      {
        label: "Run and maintain",
        items: [
          { slug: "user-guide/dashboard" },
          { slug: "user-guide/prometheus" },
          { slug: "user-guide/validate-data" },
          { slug: "user-guide/troubleshooting" },
          { slug: "user-guide/persistent-operation" },
          { slug: "user-guide/settings" },
          { slug: "user-guide/monitoring-agent" },
          { slug: "advanced/state" },
          { slug: "user-guide/faq" },
        ],
      },
      {
        label: "Deploy",
        items: [
          { label: "Self-managed deployment", slug: "user-guide/deployment" },
          { slug: "user-guide/cloud" },
        ],
      },
      {
        label: "Advanced",
        items: [
          { slug: "advanced/custom-commands" },
          { slug: "advanced/overview" },
          { slug: "advanced/engine" },
          { slug: "advanced/spider" },
          { slug: "advanced/cli-internals" },
          { slug: "advanced/agent-internals" },
          { slug: "advanced/monitoring" },
          { slug: "advanced/package-release" },
          { slug: "advanced/documentation-checks" },
          { slug: "references/vendor-catalog" },
        ],
      },
    ],
  },
  {
    label: "Framework",
    slug: "user-guide/inspect-a-website",
    items: [
      {
        label: "Crawler basics",
        items: [
          { slug: "user-guide/inspect-a-website" },
          { slug: "user-guide/writing-code" },
          { slug: "user-guide/extraction" },
          { slug: "user-guide/sessions-and-proxies" },
        ],
      },
      {
        label: "Advanced crawling",
        items: [
          { slug: "user-guide/async" },
          { slug: "advanced/browser" },
          { slug: "advanced/request-hooks" },
          { slug: "advanced/agentic" },
        ],
      },
      {
        label: "Examples",
        items: [
          { slug: "examples/catalog" },
          { slug: "examples/articles" },
          { slug: "examples/javascript" },
          { slug: "examples/repair-selector" },
          { slug: "examples/repeat-and-recover" },
        ],
      },
    ],
  },
  {
    label: "CLI Reference",
    slug: "references/cli",
    items: [
      { label: "Overview", slug: "references/cli" },
      { slug: "cli/request-options" },
      {
        label: "Commands",
        items: [
          { label: "create", slug: "cli/create" },
          { label: "gen", slug: "cli/gen" },
          { label: "fetch", slug: "cli/fetch" },
          { label: "crawl", slug: "cli/crawl" },
          { label: "serve", slug: "cli/serve" },
          { label: "mcp", slug: "cli/mcp" },
          { label: "websocket", slug: "cli/websocket" },
          { label: "telemetry", slug: "cli/telemetry" },
        ],
      },
    ],
  },
  {
    label: "API Reference",
    slug: "references",
    items: [
      { label: "Overview", slug: "references" },
      {
        label: "Crawler APIs",
        items: [
          { slug: "references/http" },
          { slug: "references/documents" },
          { slug: "references/crawling" },
          { slug: "references/models" },
          { slug: "references/errors" },
          { slug: "references/config" },
          { slug: "references/environment" },
          { slug: "references/pipelines" },
          { slug: "references/signals" },
          { slug: "references/agentic" },
        ],
      },
      {
        label: "Agent and Services",
        items: [
          { slug: "references/agent" },
          { slug: "references/protection-detection" },
          { slug: "references/telemetry" },
        ],
      },
    ],
  },
] satisfies { label: string; slug: string; items: Sidebar }[];

function containsPage(items: Sidebar, id: string): boolean {
  return items.some((item) => {
    if (typeof item === "string") return item === id;
    if ("slug" in item) return item.slug === id;
    return "items" in item && containsPage(item.items, id);
  });
}

export function sectionForPage(id: string) {
  return sections.find((section) => containsPage(section.items, id)) ?? sections[0];
}

export const sidebar = sections.map(({ label, items }) => ({ label, items }));
