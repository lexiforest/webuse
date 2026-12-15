import { defineConfig } from "astro/config";
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import rehypeRaw from "rehype-raw";
import { sidebar } from "./src/navigation";
import rehypeDocsUrls from "./src/rehype-docs-urls.mjs";

const site = process.env.DOCS_SITE ?? process.env.READTHEDOCS_CANONICAL_URL;
const base = process.env.DOCS_BASE ?? (site ? new URL(site).pathname : "/");
const prefix = base.replace(/\/$/, "");

export default defineConfig({
  site,
  base,
  trailingSlash: "never",
  redirects: { "/user-guide/webie": `${prefix}/user-guide/monitoring-agent` },
  markdown: {
    processor: unified({ rehypePlugins: [rehypeRaw, [rehypeDocsUrls, { prefix }]] }),
  },
  integrations: [
    starlight({
      title: "webuse",
      expressiveCode: {
        shiki: { langAlias: { prompt: "text" } },
        defaultProps: {
          frame: "none",
          overridesByLang: { prompt: { wrap: true } },
        },
        // The frames plugin still emits a figcaption when the frame is disabled.
        plugins: [{
          name: "Remove code captions",
          hooks: {
            postprocessRenderedBlock({ renderData: { blockAst } }) {
              blockAst.children = blockAst.children.filter(node => node.tagName !== "figcaption");
            },
          },
        }],
      },
      favicon: "/favicon-light.png",
      head: [{
        tag: "script",
        attrs: { src: `${prefix}/favicon-theme.js`, defer: true },
      }],
      customCss: ["./src/styles/custom.css"],
      components: { Header: "./src/components/Header.astro" },
      routeMiddleware: "./src/routeData.ts",
      sidebar,
    }),
  ],
});
