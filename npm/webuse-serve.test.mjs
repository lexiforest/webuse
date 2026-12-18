import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const temporary = realpathSync(mkdtempSync(join(tmpdir(), "webuse-npm-test-")));
after(() => rmSync(temporary, { recursive: true, force: true }));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const npmCli = process.env.npm_execpath;
assert.ok(npmCli, "Run these tests with npm test.");
const packed = spawnSync(process.execPath, [npmCli, "pack", "--json", "--pack-destination", temporary], { cwd: root, encoding: "utf8" });
assert.equal(packed.status, 0, packed.stderr);
const [archive] = JSON.parse(packed.stdout);
const prefix = join(temporary, "installed");
const installed = spawnSync(process.execPath, [npmCli, "install", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false", "--prefer-offline", join(temporary, archive.filename)], { encoding: "utf8" });
assert.equal(installed.status, 0, installed.stderr);
const packageRoot = join(prefix, "node_modules", ...manifest.name.split("/"));
const launcher = join(packageRoot, "npm", "webuse-serve.mjs");

test("npm ships application source and metadata, with no generated build or dependencies", () => {
  assert.deepEqual(manifest.bin, { "webuse-serve": "npm/webuse-serve.mjs" });
  const files = archive.files.map(file => file.path);
  for (const file of ["ui/vite.config.ts", "ui/src/Document.tsx", "ui/build.mjs", "ui/src/entry-client.tsx", "ui/server/index.mjs", "ui/server/services.ts", "ui/skills/webuse-crawlers/SKILL.md", "ui/skills/webuse-scrapy-migration/SKILL.md", "vendors.json", "src/webuse/telemetry-schema.json"]) {
    assert.ok(files.includes(file), `Missing source: ${file}`);
  }
  assert.ok(!files.some(file => /(?:^|\/)(?:node_modules|\.output[^/]*|dist|_ui)(?:\/|$)/.test(file)));
  assert.ok(!files.some(file => /\.(map|gz|br|pyc)$/.test(file)));
  assert.ok(!files.some(file => file.startsWith("src/webuse/") && file.endsWith(".py")));
  assert.ok(!files.some(file => file.startsWith("docs/")));
  assert.ok(archive.size < 350_000, `Source package unexpectedly large: ${archive.size} bytes`);
  for (const name of Object.keys(manifest.dependencies)) {
    assert.ok([packageRoot, prefix].some(base => existsSync(join(base, "node_modules", name, "package.json"))), `Missing dependency: ${name}`);
  }
  assert.ok(!existsSync(join(packageRoot, "ui", ".output")));
});

test("agent keeps built-in skills and discovers source and docs only through Python", async () => {
  const require = createRequire(join(packageRoot, "package.json"));
  const { build } = await import(pathToFileURL(require.resolve("esbuild")).href);
  const runner = join(packageRoot, "npm", "reference-check.mjs");
  await build({
    stdin: { contents: `
      import assert from "node:assert/strict";
      import { mkdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
      import { createWebuseTools, installSkill } from "./ui/src/lib/server/assistant-tools.ts";
      import { store } from "./ui/src/lib/server/store.ts";
      installSkill();
      const project = store.createProject({ name: "References", files: [{ path: "notes.txt", content: "References only" }] });
      const tool = createWebuseTools(project.id, project.workspacePath).find(tool => tool.name === "workspace_info");
      const result = await tool.execute("test", {});
      const info = JSON.parse(result.content[0].text);
      assert.equal(info.python, process.env.WEBUSE_PYTHON_COMMAND);
      assert.equal(info.bundledFramework, undefined);
      assert.equal(info.framework.source, undefined);
      assert.equal(info.framework.docs, undefined);
      assert.match(info.framework.error, /configured Webuse installation/);
      const read = createReadToolDefinition(project.workspacePath);
      for (const [path, expected] of [
        [info.skills.crawlers, "Webuse crawler development"],
        [info.skills.scrapyMigration, "Convert Scrapy to Webuse"],
      ]) {
        const contents = await read.execute("read-test", { path });
        assert.ok(contents.content.some(part => part.type === "text" && part.text.includes(expected)), path);
      }
      console.log("Built-in skills passed without Python");
      if (process.platform !== "win32") {
        const source = join(project.workspacePath, "installed-source");
        const docs = join(project.workspacePath, "installed-docs");
        mkdirSync(source);
        mkdirSync(docs);
        writeFileSync(join(source, "resources.py"), "# Discovered runtime source");
        writeFileSync(join(docs, "index.md"), "Discovered runtime documentation");
        const python = join(project.workspacePath, "python-fixture");
        for (const version of ["0.0.1", "9.9.9"]) {
          const discovered = { version, python, source, docs: { root: docs, pages: [{ path: "index.md", title: "Installed" }] }, docs_error: null, capabilities: [] };
          writeFileSync(python, "#!" + process.execPath + "\\nconsole.log(" + JSON.stringify(JSON.stringify(discovered)) + ");\\n", { mode: 0o755 });
          process.env.WEBUSE_PYTHON_COMMAND = python;
          const discovery = createWebuseTools(project.id, project.workspacePath).find(tool => tool.name === "workspace_info");
          const result = await discovery.execute("installed-test", {});
          const info = JSON.parse(result.content[0].text);
          assert.deepEqual(info.framework, discovered, "References come from the selected Python installation");
          assert.equal(info.bundledFramework, undefined);
          for (const [path, expected] of [
            [join(info.framework.source, "resources.py"), "Discovered runtime source"],
            [join(info.framework.docs.root, "index.md"), "Discovered runtime documentation"],
          ]) {
            const result = await read.execute("installed-read", { path });
            assert.ok(result.content.some(part => part.type === "text" && part.text.includes(expected)), path);
          }
        }
        console.log("Discovered source and docs are readable");
      }
    `, resolveDir: packageRoot },
    outfile: runner, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" },
  });
  const result = spawnSync(process.execPath, [runner], {
    cwd: temporary, encoding: "utf8",
    // Project creation needs Git on PATH. Disable only the Python interpreter.
    env: { ...process.env, WEBUSE_PYTHON_COMMAND: join(temporary, "no-python"),
      WEBUSE_DB_PATH: join(temporary, "references", "state.db"), WEBUSE_CONFIG_PATH: join(temporary, "references", "config.yaml"),
      WEBUSE_WORKSPACE_DIR: join(temporary, "references", "projects"), WEBUSE_TELEMETRY: "0" },
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Built-in skills passed without Python/);
  if (process.platform !== "win32") assert.match(result.stdout, /Discovered source and docs are readable/);
});

test("CLI help and validation work without npm or a build", () => {
  const env = { ...process.env, PATH: "", npm_execpath: "" };
  for (const args of [["--help"], ["--version"], ["--port", "invalid"]]) {
    const result = spawnSync(process.execPath, [launcher, ...args], { cwd: temporary, env, encoding: "utf8" });
    assert.equal(result.status, args[0] === "--port" ? 1 : 0, result.stderr);
    if (args[0] === "--help") assert.match(result.stdout, /Usage: webuse-serve/);
    if (args[0] === "--version") assert.equal(result.stdout.trim(), manifest.version);
    if (args[0] === "--port") assert.match(result.stderr, /Port must be/);
  }
  assert.ok(!existsSync(join(packageRoot, "ui", ".output")));
  const npx = spawnSync(process.execPath, [npmCli, "exec", "--offline", "--", manifest.name, "--help"], { cwd: prefix, encoding: "utf8" });
  assert.equal(npx.status, 0, npx.stderr);
  assert.match(npx.stdout, /Usage: webuse-serve/);
});

test("installed source builds on first start, serves the UI, and reuses the build", { timeout: 300000 }, async (context) => {
  const bin = join(temporary, "bin");
  mkdirSync(bin);
  if (process.platform !== "win32") {
    symlinkSync(process.execPath, join(bin, "node"));
  }
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const env = {
    ...process.env,
    PATH: process.platform === "win32" ? process.env.PATH : bin,
    WEBUSE_PYTHON_COMMAND: join(temporary, "no-python"),
    WEBUSE_DB_PATH: join(temporary, "state", "webuse.db"),
    WEBUSE_CONFIG_PATH: join(temporary, "config.yaml"),
    WEBUSE_WORKSPACE_DIR: join(temporary, "projects"),
    WEBUSE_TELEMETRY: "0",
    HOST: "127.0.0.1", PORT: String(port),
    npm_execpath: "", npm_config_ignore_scripts: "true",
  };
  const stamp = join(packageRoot, "ui", ".output", ".webuse-build");
  let buildTime;
  for (const cached of [false, true]) {
    if (cached) {
      // Explicit flags must override both environment values.
      env.HOST = "invalid host";
      env.PORT = "invalid";
      if (process.platform !== "win32") env.npm_config_script_shell = "/bin/sh";
    }
    const args = cached
      ? [npmCli, "start", "--ignore-scripts", "--", "--host", "127.0.0.1", "--port", String(port)]
      : [launcher];
    const child = spawn(process.execPath, args, { cwd: cached ? packageRoot : temporary, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    const closed = once(child, "close");
    const stop = () => process.platform === "win32"
      ? child.kill("SIGTERM")
      : process.kill(-child.pid, "SIGTERM");
    context.after(async () => {
      if (child.exitCode === null && child.signalCode === null) stop();
      await closed;
    });
    const base = `http://127.0.0.1:${port}`;
    let response;
    for (let attempt = 0; attempt < 2500; attempt++) {
      assert.equal(child.exitCode, null, output);
      try { response = await fetch(base); break; } catch { await delay(100); }
    }
    assert.ok(response, output);
    assert.equal(response.status, 200, output);
    const html = await response.text();
    const asset = html.match(/(?:src|href)="([^\"]*\/assets\/[^\"]+\.(?:js|css))"/);
    assert.ok(asset, "Expected generated client JavaScript or CSS");
    assert.equal((await fetch(new URL(asset[1], base))).status, 200);
    const stylesheet = html.match(/href="([^\"]+\.css)"/);
    assert.ok(stylesheet, "Expected generated CSS");
    const css = await (await fetch(new URL(stylesheet[1], base))).text();
    assert.match(css, /\.flex\s*\{\s*display:\s*flex/, "Installed source must generate Tailwind utilities");
    const deepLink = await fetch(base + "/projects/1/files?thread=2");
    assert.equal(deepLink.status, 200);
    assert.equal(await deepLink.text(), html, "Direct visits must load the dashboard");
    const projects = await fetch(base + "/api/projects");
    assert.deepEqual(await projects.json(), { projects: [] });
    const head = await fetch(base + "/api/projects", { method: "HEAD", headers: { accept: "text/html" } });
    assert.match(head.headers.get("content-type"), /application\/json/);
    assert.equal(await head.text(), "");
    const unsupported = await fetch(base + "/api/home", { method: "DELETE" });
    assert.equal(unsupported.status, 405);
    assert.match(unsupported.headers.get("allow"), /GET/);
    assert.equal((await fetch(base + "/api/not-found", { headers: { accept: "text/html" } })).status, 404);
    for (const path of ["/api/assistant/project", "/api/assistant-project"]) {
      assert.equal((await fetch(base + path)).status, 400, "Both URLs require a project and session");
    }
    assert.equal((await fetch(base + "/api/projects", { method: "POST", body: "{}" })).status, 415);
    assert.ok(existsSync(env.WEBUSE_DB_PATH));
    if (cached) {
      assert.doesNotMatch(output, /Building Webuse for first use/);
      assert.equal(statSync(stamp).mtimeMs, buildTime);
    } else {
      assert.match(output, /Building Webuse for first use/);
      assert.equal(readFileSync(stamp, "utf8"), manifest.version);
      buildTime = statSync(stamp).mtimeMs;
    }
    assert.doesNotMatch(output, /no-python|spawn.*ENOENT/);
    stop();
    const [code, signal] = await closed;
    assert.ok(code === 0 || code === 143 || signal === "SIGTERM", output);
  }
});
