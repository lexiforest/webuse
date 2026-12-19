import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRouter } from "@solidjs/router";
import postcss from "postcss";
import { pages, webuseRoutes } from "../shared/dist/routes.js";
import { workspacePaths } from "../shared/dist/protocol.js";
import { validCron, parseDiagnostics, panelSelection } from "../shared/dist/shared.js";

const enabled = { localFiles: true, modelConfiguration: true, browser: true, checkpoints: true };
for (const base of ["", "/dashboard/webuse"]) {
  const { href, relative } = workspacePaths(base + "/");
  const routes = webuseRoutes(base, { ...enabled, localFiles: !base }, base ? undefined : () => null);
  const router = createRouter({ routes });
  assert.equal(router.match(base || "/").length, 1);
  for (const path of ["", "/files", "/visual", "/run", "/settings", "/threads/7"]) {
    const matches = router.match(href(`/projects/42${path}`));
    assert.equal(matches.length, 2, path);
    assert.equal(matches[0].match, base + "/projects/42");
    assert.equal(matches[1].path, path === "/threads/7" ? "/threads/:threadId" : path || "/");
  }
  assert.equal(routes.find(r => r.path === base + "/projects/convert").component, base ? pages.notFound : pages.convert);
  assert.equal(router.match(href("/settings"))[0].path, base ? base + "/*404" : "/settings");
  assert.equal(router.match(href("/projects/create"))[0].path, base + "/projects/create");
  assert.equal(router.match(href("/projects/42/unknown"))[0].path, base + "/*404");
  assert.equal(relative(href("/stats?project_id=42#chart")), "/stats?project_id=42#chart");
  assert.throws(() => href("//external.invalid"));
  if (base) {
    for (const path of ["/webuse", "/dashboard/webuse-other", "/api/dashboard/webuse/projects"]) {
      assert.equal(relative(path), undefined);
      assert.deepEqual(router.match(path), []);
    }
    assert.throws(() => href("/../other"));
  }
}
assert.ok(validCron("0 0 * * *"));
assert.equal(parseDiagnostics({}), null);
assert.deepEqual(panelSelection(["http", "http"]), ["http"]);
const host = createRouter({ routes: [
  { path: "/webuse", component: () => null },
  { path: "/dashboard/webuse", component: () => null, children: webuseRoutes("/", enabled) },
] });
assert.equal(host.match("/webuse").length, 1);
assert.deepEqual(host.match("/dashboard/webuse/projects/42/files").map(m => m.path), ["/dashboard/webuse", "/projects/:id", "/files"]);
const css = postcss.parse(readFileSync("shared/dist/theme.css", "utf8"));
css.walkRules(rule => {
  if (rule.parent.name === "keyframes") return;
  for (const selector of rule.selectors) assert.match(selector, /^(?:\.webuse-ui|:where\(\.webuse-ui\))/, selector);
});
console.log("Browser package passed: scoped theme, lazy routes, shared helpers, local and dashboard mounts.");
