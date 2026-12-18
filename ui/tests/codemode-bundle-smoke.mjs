// Run after npm run build. The relocated server cannot resolve repo dependencies.
import assert from "node:assert/strict";
import { responseChunks } from "./responses-fixture.ts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = await mkdtemp(join(tmpdir(), "webuse-codemode-bundle-"));
let child;
let childExit;
let log = "";
let requests = 0;
let modelError;
const script = `const input = await tools.read({path: "input.txt"}); await tools.write({path: "output.txt", content: input + " bundled"}); store("marker", "saved"); text("BUNDLE_OK");`;
const model = createServer(async (request, response) => {
  try {
    // A configured Webuse Python environment also probes the model catalog.
    if (request.method === "GET") {
      if (request.url !== "/v1/models") {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "bundle-test" }] }));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    assert.equal(request.url, "/v1/responses");
    const body = JSON.parse(Buffer.concat(chunks).toString());
    let delta = { content: "Bundled codemode passed." };
    if (body.tools?.length) {
      assert.ok(body.tools.some(tool => tool.name === "codemode"));
      if (requests++ === 0) delta = { tool_calls: [{ index: 0, id: "bundle-script", type: "function", function: { name: "codemode", arguments: JSON.stringify({ code: script }) } }] };
      else assert.match(body.input.filter(message => message.type === "function_call_output").at(-1).output, /BUNDLE_OK/);
    }
    const chunk = responseChunks();
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(chunk({ role: "assistant", ...delta }, null) + chunk({}, delta.tool_calls ? "tool_calls" : "stop"));
  } catch (error) {
    modelError = error;
    response.writeHead(500); response.end(String(error));
  }
});

try {
  await cp(resolve(process.argv[2] ?? ".output"), join(root, "app"), { recursive: true });
  const manifest = JSON.parse(await readFile(join(root, "app/server/package.json"), "utf8").catch(error => { if (error.code === "ENOENT") return "{}"; throw error; }));
  assert.equal(Object.keys(manifest.dependencies ?? {}).length, 0, "Release bundle must not require dependency installation");
  const assets = await readdir(join(root, "app/server"), { recursive: true });
  assert.ok(!assets.some(path => /\.(node|so|dylib|dll|exe)$/.test(path)), "Release bundle must stay platform independent");
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [join(root, "app/server/index.mjs")], {
    cwd: root,
    env: { ...process.env, NODE_PATH: "", HOST: "127.0.0.1", PORT: String(port), WEBUSE_DB_PATH: join(root, "test.sqlite"), WEBUSE_CONFIG_PATH: join(root, "config.yaml"), WEBUSE_TELEMETRY: "0", WEBUSE_MEMORY_DIR: join(root, "memory"), WEBUSE_WORKSPACE_DIR: join(root, "projects") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  childExit = once(child, "exit");
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { log = (log + chunk).slice(-20_000); });
  const deadline = Date.now() + 30_000;
  while (true) {
    assert.equal(child.exitCode, null, log);
    try { if ((await fetch(`${base}/api/projects`)).ok) break; } catch {}
    assert.ok(Date.now() < deadline, `Server did not start: ${log}`);
    await delay(100);
  }
  const api = async (path, value, method = "POST") => {
    const response = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    const text = await response.text();
    assert.ok(response.ok, `${path}: ${text}\n${log}`);
    return JSON.parse(text);
  };
  await api("settings", { settings: { llm: { model: "bundle-test", contextWindow: "131072", maxOutputTokens: "8192", apiKey: "test", baseUrl: `http://127.0.0.1:${model.address().port}/v1` } } }, "PUT");
  const { project, session } = await api("projects", { name: "Bundle", files: [{ path: "input.txt", content: "original" }] });
  const response = await fetch(`${base}/api/assistant-project`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ projectId: project.id, sessionId: session.id, message: "Test codemode", files: project.files, revision: project.revision }),
  });
  const text = await response.text();
  assert.ok(response.ok, text);
  const events = text.trim().split("\n").map(line => JSON.parse(line));
  const result = events.find(event => event.type === "result");
  assert.ok(result, text);
  assert.equal(result.error, undefined, JSON.stringify(result));
  assert.equal(modelError, undefined, String(modelError));
  assert.ok(result.toolResults.every(tool => tool.status === "succeeded"), JSON.stringify(result));
  assert.deepEqual(result.toolResults.map(tool => tool.name), ["codemode", "read", "write"]);
  assert.equal(await readFile(join(project.workspacePath, "output.txt"), "utf8"), "original bundled");
  assert.equal(requests, 2);
  console.log("Relocated production bundle passed: QuickJS WASM, worker, streamed JSON tool calls, nested activity, and workspace edits.");
} finally {
  child?.kill("SIGTERM");
  if (childExit) await childExit;
  model.closeAllConnections();
  await new Promise(resolve => model.close(resolve));
  await rm(root, { recursive: true, force: true });
}
