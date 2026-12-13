import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { sidebar } from "./src/navigation";
import rehypeImageBase from "./src/rehype-image-base.mjs";

const site = process.env.DOCS_SITE ?? process.env.READTHEDOCS_CANONICAL_URL;
const base = process.env.DOCS_BASE ?? (site ? new URL(site).pathname : "/");

export default defineConfig({
  site,
  base,
  trailingSlash: "always",
  redirects: { "/user-guide/webie/": "/user-guide/monitoring-agent/" },
  markdown: { rehypePlugins: [[rehypeImageBase, { base }]] },
  integrations: [
    starlight({
      title: "webuse",
      favicon: "/favicon-light.png",
      head: [{
        tag: "script",
        attrs: { src: `${base.replace(/\/$/, "")}/favicon-theme.js`, defer: true },
      }],
      customCss: ["./src/styles/custom.css"],
      components: { Header: "./src/components/Header.astro" },
      routeMiddleware: "./src/routeData.ts",
      sidebar,
    }),
  ],
});
