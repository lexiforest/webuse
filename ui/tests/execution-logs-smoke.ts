import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecutionLogWriter, LogLines, logDirectory, readLogs } from "../src/lib/server/execution-logs";
import { store } from "../src/lib/server/store";
import { readWorkspace } from "../src/lib/server/workspace";

const root = mkdtempSync(join(tmpdir(), "webuse-log-test-"));
const env = { ...process.env };
const opened: ExecutionLogWriter[] = [];
const writer = (id: number) => {
  const result = new ExecutionLogWriter(logDirectory(root, id, true));
  opened.push(result); return result;
};
const read = (id: number, options: Parameters<typeof readLogs>[2] = {}) => readLogs(logDirectory(root, id), id, options);
try {
  process.env.WEBUSE_LOG_MAX_BYTES = String(64 * 1024);
  process.env.WEBUSE_LOG_MAX_FILES = "100";
  const first = writer(1);
  const messages = Array.from({ length: 220 }, (_, i) => `${i}: café 中文 😀 ${"x".repeat(997)}`);
  for (const [index, message] of messages.entries()) first.append(index % 2 ? "stderr" : "stdout", message, 1700000000000 + index);
  assert.ok(readdirSync(logDirectory(root, 1)).length > 1);
  for (const name of readdirSync(logDirectory(root, 1))) assert.ok(statSync(join(logDirectory(root, 1), name)).size <= 64 * 1024);
  for (const direction of ["forward", "backward"] as const) {
    let cursor: string | undefined;
    let result: string[] = [];
    const ids = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const page = read(1, { direction, limit: 17, cursor });
      for (const log of page.logs) { assert.ok(!ids.has(log.id)); ids.add(log.id); }
      const batch = page.logs.map(log => log.message);
      result = direction === "forward" ? [...result, ...batch] : [...batch, ...result];
      if (!page.hasMore) break;
      assert.notEqual(page.cursor, cursor); cursor = page.cursor;
    }
    assert.deepEqual(result, messages, `Pagination across segments (${direction})`);
  }
  assert.deepEqual(read(1, { limit: 3 }).logs.map(log => log.message), messages.slice(-3));
  assert.deepEqual(read(1, { query: "café", stream: "stderr", start: 1700000000005, end: 1700000000009 }).logs.map(log => log.message), [messages[5], messages[7], messages[9]]);
  const live = read(1).endCursor;
  first.append("stdout", "new output");
  assert.deepEqual(read(1, { direction: "forward", cursor: live }).logs.map(log => log.message), ["new output"]);
  first.close();
  const lastPath = join(logDirectory(root, 1), readdirSync(logDirectory(root, 1)).sort().at(-1)!);
  const completeCursor = read(1).endCursor;
  appendFileSync(lastPath, "partial crashed write");
  assert.equal(read(1).endCursor, completeCursor, "Following must resume before an incomplete record");
  const reopened = writer(1);
  reopened.append("stderr", "after restart"); reopened.close();
  assert.ok(!readFileSync(lastPath, "utf8").includes("partial crashed write"));
  assert.equal(read(1).logs.at(-1)!.message, "after restart");
  assert.deepEqual(read(1, { direction: "forward", cursor: completeCursor }).logs.map(log => log.message), ["after restart"]);
  const controls = writer(5);
  controls.append("stdout", "progress\rupdated\u2028text"); controls.close();
  assert.equal(read(5).logs[0].message, "progress\rupdated\u2028text");

  process.env.WEBUSE_LOG_MAX_FILES = "3";
  const rotating = writer(2);
  rotating.append("stdout", "before rotation");
  const oldCursor = read(2).endCursor;
  for (let i = 0; i < 300; i++) rotating.append("stderr", `${i}: ${"y".repeat(2000)}`);
  assert.equal(readdirSync(logDirectory(root, 2)).length, 3);
  assert.ok(read(2).retainedFrom! > 1);
  const expired = read(2, { direction: "forward", cursor: oldCursor });
  assert.equal(expired.expired, true); assert.ok(expired.logs.length);
  assert.equal(read(2, { cursor: oldCursor }).hasMore, false);
  assert.throws(() => read(2, { cursor: "../etc/passwd" }));
  assert.throws(() => read(2, { limit: NaN }));
  assert.throws(() => read(2, { query: "x".repeat(201) }));

  process.env.WEBUSE_LOG_MAX_FILES = "100";
  const huge = writer(3);
  const text = "😀中文é".repeat(300000);
  const emitted: string[] = [];
  const lines = new LogLines(line => { assert.ok(line.length <= 8000); emitted.push(line); huge.append("stdout", line); });
  const encoded = Buffer.from(text);
  for (let i = 0; i < encoded.length; i += 8191) lines.write(encoded.subarray(i, i + 8191));
  lines.end(); huge.close();
  assert.equal(emitted.join(""), text);
  const search = read(3, { query: "absent" });
  assert.ok(search.scannedBytes <= 1024 * 1024); assert.equal(search.hasMore, true);
  let cursor = search.cursor;
  for (let i = 0; i < 20; i++) {
    const page = read(3, { query: "absent", cursor });
    assert.ok(page.scannedBytes <= 1024 * 1024);
    if (!page.hasMore) break;
    assert.notEqual(page.cursor, cursor); cursor = page.cursor;
    assert.ok(i < 19, "Bounded searches must eventually finish");
  }
  const fragments: string[] = [];
  const split = new LogLines(line => fragments.push(line));
  split.write(Buffer.from("a".repeat(8000))); split.write(Buffer.from("\n\nhello\r\nlast")); split.end();
  assert.deepEqual(fragments, ["a".repeat(8000), "", "hello", "last"]);

  if (process.platform !== "win32") {
    symlinkSync(root, join(root, ".webuse", "logs", "4"));
    assert.throws(() => logDirectory(root, 4, true), /real directories/);
  }
  const project = store.createProject({ name: `Log storage ${process.pid}`, files: [{ path: "crawler.py", content: "print('hello')" }] });
  try {
    const before = readWorkspace(project.workspacePath);
    const job = store.createJob(project.id)!;
    store.appendLog(job.id, "stdout", "stored on disk"); store.closeLog(job.id);
    assert.equal(store.readLogs(job.id).logs[0].message, "stored on disk");
    assert.ok(store.lastLogActivity(job.id) > 0);
    const after = readWorkspace(project.workspacePath);
    assert.equal(after.revision, before.revision);
    assert.deepEqual(after.files, before.files);
    assert.ok(readFileSync(join(project.workspacePath, ".webuse", "logs", String(job.id), "000000000001.log"), "utf8").includes("stdout stored on disk"));
  } finally { store.deleteProject(project.id); }
  console.log("Execution logs passed: rotation, retention, bidirectional cursors, tail, search budgets, UTF-8, huge lines, recovery, and workspace isolation.");
} finally {
  for (const value of opened) value.close();
  for (const key of ["WEBUSE_LOG_MAX_BYTES", "WEBUSE_LOG_MAX_FILES"]) {
    if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
  }
  rmSync(root, { recursive: true, force: true });
}
