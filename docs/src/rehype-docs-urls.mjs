import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const content = fileURLToPath(new URL("./content/docs/", import.meta.url));

export default function rehypeDocsUrls({ prefix }) {
  return function transform(tree, file) {
    // Markdown links are relative to the exported <slug>/index.md, even on slashless pages.
    const path = relative(content, file.path).split(sep).join("/");
    const slug = path.replace(/(?:^|\/)index\.md$/, "").replace(/\.md$/, "");
    const directory = new URL(`${slug}/`, "https://docs.invalid/");

    function visit(node) {
      const prop = node.tagName === "a" ? "href" : node.tagName === "img" ? "src" : null;
      const value = prop && node.properties[prop];
      if (typeof value === "string" && /^(?:\.{1,2}\/|\/(?!\/))/.test(value)) {
        const { pathname, search, hash } = new URL(value, directory);
        node.properties[prop] = (prefix + pathname.replace(/\/$/, "") || "/") + search + hash;
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}
