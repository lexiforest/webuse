import assert from "node:assert/strict";
import fixture from "../shared/fixtures.json";
import { assistantEvents, createHttpClient, protocolVersion, type WebuseClient } from "../shared/protocol";
import { createWorkspace } from "../shared/context";
import { localClient } from "../src/local";
import { checkCapabilities } from "../src/lib/server/capabilities";

const denied = { localFiles: false, modelConfiguration: false, browser: false, checkpoints: false };
assert.equal(protocolVersion, fixture.protocolVersion);
for (const [path, method] of [["project-conversion", "POST"], ["models", "GET"], ["settings", "PUT"], ["executions", "PATCH"]]) {
  const request = new Request("http://localhost/api/" + path + "?checkpoints=true", { method });
  assert.equal(checkCapabilities(request, denied)?.status, 403);
  assert.equal(checkCapabilities(request), undefined);
}
assert.equal(checkCapabilities(new Request("http://localhost/api/data-files"), denied), undefined);

const { project, thread, execution, events, file } = fixture;
async function exercise(client: WebuseClient, base: string) {
  const signal = new AbortController().signal;
  const response = await client.request(`projects?id=${project.id}`, { signal });
  assert.deepEqual(await response.json(), { project });
  const result = await client.request(`executions?id=${execution.id}`, {
    method: "DELETE", signal,
  });
  assert.equal(result.status, 409);
  const stream = await client.stream("assistant-project", {
    method: "POST", body: JSON.stringify({ projectId: project.id, sessionId: thread.id, message: "Hello", files: project.files, revision: project.revision }),
    headers: { "content-type": "application/json" }, signal,
  });
  const received = [];
  for await (const event of assistantEvents(stream)) received.push(event);
  assert.deepEqual(received, events);
  const url = new URL(client.downloadUrl(String(execution.id), file.path), "https://example.invalid");
  assert.equal(url.pathname, base + "/data-files");
  assert.equal(url.searchParams.get("path"), file.path);
  assert.equal(url.searchParams.get("execution_id"), String(execution.id));
}

const original = globalThis.fetch;
try {
  for (const base of ["/api", "/api/dashboard/webuse"]) {
    const send = async (url: string, options?: RequestInit) => {
      assert.ok(options?.signal instanceof AbortSignal);
      if (url === base + "/projects?id=42") return Response.json({ project });
      if (url === base + "/executions?id=19" && options.method === "DELETE") return new Response(null, { status: 409 });
      assert.equal(url, base + "/assistant-project");
      assert.equal(options.method, "POST");
      const payload = JSON.parse(String(options.body));
      assert.equal(payload.sessionId, thread.id);
      assert.equal(payload.revision, project.revision);
      assert.deepEqual(payload.files, project.files);
      const bytes = new TextEncoder().encode(events.map(event => JSON.stringify(event)).join("\n"));
      return new Response(new ReadableStream({ start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      } }));
    };
    globalThis.fetch = (url, init) => send(String(url), init);
    const client = base === "/api" ? localClient : createHttpClient(base, denied, send);
    await exercise(client, base);
    const options = { basePath: "/", client, storageKey: "test" };
    const a = createWorkspace(options), b = createWorkspace({ ...options, storageKey: "other" });
    a.drafts.set("home:1", "private");
    a.samples.set("monitoring?execution_id=1", { value: "private", updatedAt: 1 });
    assert.equal(b.drafts.size + b.samples.size, 0);
    assert.throws(() => createWorkspace({ ...options, client: { ...client, protocolVersion: 0 } as unknown as WebuseClient }));
  }
} finally { globalThis.fetch = original; }
console.log("Webuse adapter contract passed: read, mutation, stream, download, capabilities and cache isolation.");
