import type { ApiPath } from "../shared/protocol";
import { localClient } from "../src/local";
import assert from "node:assert/strict";
import { createRoot, createSignal } from "solid-js";
import { createPaginatedList } from "../shared/lib/paginated-list";

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const pending: { url: URL; signal: AbortSignal; resolve: (response: Response) => void }[] = [];
globalThis.window = { location: { origin: "http://localhost" }, clearInterval } as unknown as Window & typeof globalThis;
globalThis.fetch = (url, options) => new Promise(resolve => pending.push({ url: new URL(String(url), "http://localhost"), signal: options!.signal!, resolve }));
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const reply = (index: number, page: number, pageSize = 10) => pending[index].resolve(Response.json({ rows: [page], pagination: { page, pageSize, totalItems: 80, totalPages: Math.ceil(80 / pageSize) } }));
let dispose = () => {};
try {
  const { list, setEndpoint } = createRoot(cleanup => {
    dispose = cleanup;
    const [endpoint, setEndpoint] = createSignal<ApiPath>("executions?project_id=1");
    return { list: createPaginatedList<number>(localClient.request, endpoint, "rows"), setEndpoint };
  });
  await tick();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].url.searchParams.get("page_size"), "10");
  reply(0, 1); await tick();
  list.setPage(2); await tick();
  list.setPage(3); await tick();
  assert.equal(pending[1].signal.aborted, true);
  reply(2, 3); await tick();
  reply(1, 2); await tick();
  assert.deepEqual(list.items(), [3], "A slower previous page cannot replace the requested page");
  list.setPageSize(20); await tick();
  assert.equal(pending[3].url.searchParams.get("page"), "1");
  assert.equal(pending[3].url.searchParams.get("page_size"), "20");
  reply(3, 1, 20); await tick();
  list.setPage(2); await tick();
  setEndpoint("executions?project_id=2"); await tick();
  assert.equal(pending.length, 6, "A filter change sends only the first page request");
  const switched = pending.at(-1)!;
  assert.equal(switched.url.searchParams.get("project_id"), "2");
  assert.equal(switched.url.searchParams.get("page"), "1");
  assert.deepEqual(list.items(), [], "Changing the filter clears the previous project's rows");
  switched.resolve(new Response(null, { status: 503 })); await tick();
  assert.match(list.error()!, /503/);
  void list.reload(); await tick();
  reply(pending.length - 1, 1, 20); await tick();
  assert.equal(list.error(), undefined);
  assert.equal(list.loading(), false);
  void list.reload(true); await tick();
  assert.equal(list.loading(), false, "Background refreshes keep the pagination controls usable");
  reply(pending.length - 1, 1, 20); await tick();
  void list.reload(); await tick();
  dispose();
  assert.equal(pending.at(-1)!.signal.aborted, true, "Unmounting aborts pending requests");
  console.log("Paginated lists passed: page requests, size reset, stale response isolation, filter reset, retry, and cleanup.");
} finally {
  dispose();
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
}
