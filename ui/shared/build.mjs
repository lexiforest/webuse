import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import postcss from "postcss";
import { build } from "vite";

// Emit compiled browser ESM. Leave dependencies, especially Solid and Router,
// to the host bundler so the package never owns a second runtime.
await build({
  configFile: false,
  root: "shared",
  publicDir: false,
  plugins: [solid(), tailwindcss()],
  build: {
    cssCodeSplit: true,
    lib: {
      entry: { index: "index.ts", routes: "routes.ts", protocol: "protocol.ts", shared: "shared.ts", theme: "app.css" },
      formats: ["es"],
      cssFileName: "theme",
    },
    rolldownOptions: { external: id => !id.startsWith(".") && !id.startsWith("/") && !id.startsWith("\0") },
  },
});

// Scope Tailwind's generated utilities and preflight as well as our own rules.
// Keep nested selectors relative to their scoped parent and leave keyframes alone.
const stylesheet = "shared/dist/theme.css";
const css = postcss.parse(readFileSync(stylesheet, "utf8"));
css.walkAtRules("keyframes", rule => {
  if (rule.params === "pulse") rule.params = "webuse-pulse";
});
css.walkDecls("--animate-pulse", decl => { decl.value = decl.value.replace(/^pulse /, "webuse-pulse "); });
css.walkRules(rule => {
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type === "rule" || parent.name === "keyframes") return;
  }
  rule.selectors = [...new Set(rule.selectors.map(selector => {
    if (selector.startsWith(".webuse-ui")) return selector;
    if ([":root", ":host", "html"].includes(selector)) return ".webuse-ui";
    return `:where(.webuse-ui) ${selector}`;
  }))];
});
writeFileSync(stylesheet, css.toString());
mkdirSync("shared/dist/lib/i18n", { recursive: true });
copyFileSync("shared/lib/i18n/en.json", "shared/dist/lib/i18n/en.json");
copyFileSync("public/THIRD_PARTY_NOTICES.md", "shared/dist/THIRD_PARTY_NOTICES.md");
copyFileSync("../LICENSE", "shared/dist/LICENSE");
copyFileSync("shared/fixtures.json", "shared/dist/fixtures.json");
