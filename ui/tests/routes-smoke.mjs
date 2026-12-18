import assert from "node:assert/strict";
import { createRouter } from "@solidjs/router";
import { fileRoutes } from "@solidjs/router/fs";
import { buildRouteTree, PageFileSystemRouter } from "filesystem-routing";

const scanner = new PageFileSystemRouter({ dir: "src/routes", extensions: ["tsx"] });
const pages = (await scanner.getRoutes()).filter(entry => entry.page);
const router = createRouter({ routes: fileRoutes(buildRouteTree(pages)) });

for (const path of ["", "/files", "/visual", "/run", "/settings", "/threads/7"]) {
  const matches = router.match(`/projects/42${path}`);
  assert.equal(matches.length, 2, path);
  assert.equal(matches[0].match, "/projects/42");
  assert.equal(matches[1].path, path === "/threads/7" ? "/threads/:threadId" : path || "/");
}
for (const path of ["/projects/create", "/projects/convert"]) {
  assert.equal(router.match(path)[0].path, path);
}
assert.equal(router.match("/projects/42/unknown")[0].path, "/*404");
assert.ok(!pages.some(entry => entry.path.startsWith("/api/")));
console.log("Routes passed: shared project layout, tabs, threads, static pages and fallback.");
