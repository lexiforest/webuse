import type { APIRoute } from "astro";
import { agentPages, agentSkills, packageVersion, publicPath } from "../agent-docs";

export const GET: APIRoute = ({ site }) => {
  const url = (path: string) => site ? new URL(publicPath(path), site).href : publicPath(path);
  const lines = [
    "# Webuse documentation",
    "",
    `> Source package version: ${packageVersion}. Built from this website's checkout.`,
    "",
    "Use python -m webuse.resources with the crawler's interpreter for installed-version documentation.",
    "The public website may be newer than the installed package. Read the relevant pages, not the entire index at once.",
    "Markdown exports retain their page-relative links and YAML frontmatter.",
    "",
    "## Agent setup",
    "",
    `- [Using documentation with coding agents](${url("user-guide/with-codex/index.md")})`,
    ...agentSkills.map((skill) => `- [${skill.name}](${url(`skills/${skill.name}/SKILL.md`)})`),
    "",
    "## Documentation",
    "",
    ...agentPages.map((page) => `- [${page.title}](${url(page.markdown)})`),
    "",
  ];
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
