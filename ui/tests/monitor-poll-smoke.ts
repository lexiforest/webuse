import type { ApiPath } from "../shared/protocol";
import { localClient } from "../src/local";
import assert from "node:assert/strict";
import { createRoot, createSignal } from "solid-js";
import { createMonitorPoll, refreshMonitor } from "../shared/lib/monitor-poll";

const pending: { signal: AbortSignal; resolve: (response: Response) => void }[] = [];
const originals = { fetch: globalThis.fetch, window: globalThis.window, document: globalThis.document };
const page = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, {
  window: new EventTarget(), document: page,
  fetch: (_url: string, { signal }: RequestInit) => new Promise(resolve => pending.push({ signal: signal!, resolve })),
});
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const reply = (index: number, value: number) => pending[index].resolve(Response.json(value));
const samples = new Map();
const endpoint = "monitoring?execution_id=7&panel=progress";
const { poll, setUrl, setDelay, dispose } = createRoot(dispose => {
  const [url, setUrl] = createSignal<ApiPath>(endpoint);
  const [delay, setDelay] = createSignal(0);
  return { poll: createMonitorPoll<number>({ client: localClient, samples }, url, delay), setUrl, setDelay, dispose };
});
try {
  await tick();
  reply(0, 42);
  await tick();
  assert.equal(poll.data(), 42);
  setUrl(`${endpoint}&start=1`);
  await tick();
  assert.equal(poll.data(), undefined, "Never show a different range's measurements");
  setUrl(endpoint);
  await tick();
  assert.equal(pending[1].signal.aborted, true);
  reply(1, 99);
  await tick();
  assert.equal(poll.data(), 42);
  assert.equal(pending.length, 2, "Reopening a fresh panel uses the cached sample");
  refreshMonitor(samples, 7);
  await tick();
  assert.equal(poll.fetching(), true);
  pending[2].resolve(Response.json({ error: "offline" }, { status: 503 }));
  await tick(1050);
  pending[3].resolve(Response.json({ error: "still offline" }, { status: 503 }));
  await tick();
  assert.equal(poll.error()?.message, "still offline");
  assert.equal(poll.data(), 42, "A failed refresh retains the last good value");
  void poll.refetch();
  reply(4, 51);
  await tick();
  assert.equal(poll.data(), 51);
  assert.equal(poll.error(), undefined);
  page.hidden = true;
  setDelay(10);
  await tick(40);
  assert.equal(pending.length, 5);
  page.hidden = false;
  await tick(50);
  assert.equal(pending.length, 6, "Polling must not overlap in-flight requests");
} finally {
  dispose();
  Object.assign(globalThis, originals);
}
assert.ok(pending.at(-1)?.signal.aborted);
console.log("Monitor polling passed: caching, range isolation, cancellation, retries, visibility and manual refresh.");
