import metadata from "../../pyproject.toml?raw";
import crawlerSkill from "../../ui/skills/webuse-crawlers/SKILL.md?raw";
import migrationSkill from "../../ui/skills/webuse-scrapy-migration/SKILL.md?raw";

const sources = import.meta.glob<string>("./content/docs/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const packageVersion = metadata.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
if (!packageVersion) throw new Error("Cannot read the documentation package version.");

export const agentPages = Object.entries(sources).map(([path, content]) => {
  const relative = path.replace("./content/docs/", "");
  const slug = relative.replace(/(?:^|\/)index\.md$/, "").replace(/\.md$/, "");
  const title = content.match(/^title:\s*(.+)$/m)?.[1].replace(/^["']|["']$/g, "") ?? slug;
  return { slug, title, content, markdown: `${slug ? `${slug}/` : ""}index.md` };
}).sort((a, b) => a.slug.localeCompare(b.slug));

export const agentSkills = [
  { name: "webuse-crawlers", content: crawlerSkill },
  { name: "webuse-scrapy-migration", content: migrationSkill },
];

export function publicPath(path: string) {
  return `${import.meta.env.BASE_URL.replace(/\/$/, "")}/${path}`;
}
