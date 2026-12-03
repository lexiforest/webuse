import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { createWebuseTools } from "../src/lib/server/assistant-tools";
import { store } from "../src/lib/server/store";

const root = mkdtempSync(join(tmpdir(), "webuse-browser-tool-"));
const originalPython = process.env.WEBUSE_PYTHON_COMMAND;
const originalPath = process.env.PYTHONPATH;
try {
  // Execute the real helper with a fake brimp backend; no browser or network in CI.
  mkdirSync(join(root, "webuse"));
  writeFileSync(join(root, "webuse/__init__.py"), "");
  copyFileSync(resolve("../src/webuse/_browser.py"), join(root, "webuse/_browser.py"));
  writeFileSync(join(root, "brimp.py"), `
from pathlib import Path
import time
class Timeout(Exception): pass
class Session:
    def __init__(self, **kwargs):
        assert kwargs == {"engine": "webkit", "timeout": 20}
    def __enter__(self): return self
    def __exit__(self, *args): Path("closed.txt").write_text("closed")
    def get(self, url):
        Path("started.txt").write_text(url)
        if "/slow" in url:
            time.sleep(60)
            Path("late.txt").write_text("unexpected")
        return Page(url)
class Page:
    def __init__(self, url): self.url = url; self.status_code = 403 if "/blocked" in url else 200
    def current_url(self): return self.url + "#rendered"
    def wait_for_selector(self, selector, **kwargs):
        assert kwargs == {"state": "attached", "timeout": 5}
        if selector == "#missing": raise Timeout("not found")
    def wait_for_network_idle(self, **kwargs): assert kwargs == {"quiet": 0.5, "timeout": 5}
    def html(self): return "<main>" + "漢😀" * 10000 + "</main>"
    def evaluate(self, source): return "Rendered title"
`);
  process.env.WEBUSE_PYTHON_COMMAND = process.platform === "win32" ? "python" : "python3";
  process.env.PYTHONPATH = root;
  const project = store.createProject({ name: "Browser fetch smoke", target: "", files: [] });
  const tool = createWebuseTools(project.id, project.workspacePath).find(tool => tool.name === "browser_fetch")!;
  const invoke = (args: { url: string; waitForSelector?: string }, signal?: AbortSignal) => tool.execute("browser", args as never, signal, undefined, {} as never);
  await assert.rejects(invoke({ url: "file:///etc/passwd" }), /Only HTTP/);
  assert.equal(existsSync(join(project.workspacePath, "started.txt")), false);
  const response = await invoke({ url: "https://example.com/blocked", waitForSelector: "#missing" });
  const raw = (response.content[0] as { text: string }).text;
  const result = JSON.parse(raw);
  assert.ok(raw.length <= 24_000);
  assert.equal(result.engine, "webkit");
  assert.equal(result.status, 403);
  assert.equal(result.response_url, "https://example.com/blocked");
  assert.equal(result.url, "https://example.com/blocked#rendered");
  assert.equal(result.title, "Rendered title");
  assert.equal(result.truncated, true);
  assert.equal(result.wait.completed, false);
  assert.match(result.warning, /selector/);
  assert.equal(readFileSync(join(project.workspacePath, "closed.txt"), "utf8"), "closed");

  // Quotes/newlines in selectors remain data in the generated Python invocation.
  await invoke({ url: "https://example.com", waitForSelector: "[data-name=\"it's a test\"]\n" });
  const controller = new AbortController();
  rmSync(join(project.workspacePath, "started.txt"));
  const pending = assert.rejects(invoke({ url: "https://example.com/slow" }, controller.signal), /stopped|failed/);
  const deadline = Date.now() + 5000;
  while (!existsSync(join(project.workspacePath, "started.txt"))) {
    assert.ok(Date.now() < deadline, "Browser subprocess did not start");
    await delay(20);
  }
  controller.abort();
  await pending;
  assert.equal(existsSync(join(project.workspacePath, "late.txt")), false);

  if (process.platform !== "win32") {
    const originalKill = process.kill;
    const originalTimeout = globalThis.setTimeout;
    // Exercise the actual timeout callback, without waiting for its 60s budget.
    globalThis.setTimeout = ((callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => originalTimeout(callback, ms === 60_000 ? 50 : ms, ...args)) as typeof setTimeout;
    try {
      for (const denyDirect of [false, true]) {
        let pid: number | undefined;
        let directSignal = false;
        process.kill = ((target: number, signal?: NodeJS.Signals | number) => {
          pid = Math.abs(target);
          if (target < 0 || denyDirect) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
          directSignal = true;
          return originalKill(target, signal);
        }) as typeof process.kill;
        try {
          await assert.rejects(invoke({ url: "https://example.com/slow" }), denyDirect ? /process-group and direct signals failed.*EPERM.*may still be running/ : /stopped|failed/);
          assert.ok(pid, "Timeout must attempt to stop its subprocess");
          if (!denyDirect) assert.ok(directSignal, "Group EPERM must fall back to the owned child");
          // Flush unhandled rejections: an uncaught rejection would kill this test process.
          await delay(10);
        } finally {
          process.kill = originalKill;
          if (pid) {
            try { originalKill(-pid, "SIGKILL"); }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
          }
        }
      }
    } finally {
      process.kill = originalKill;
      globalThis.setTimeout = originalTimeout;
    }
  }
  writeFileSync(join(root, "brimp.py"), "raise ImportError('brimp unavailable')\n");
  await assert.rejects(invoke({ url: "https://example.com" }), /configured Python environment/);
  console.log("Browser fetch passed: configured Python subprocess, WebKit selection, rendered output, HTTP errors, readiness warnings, bounded JSON, cleanup, cancellation, timeout EPERM fallback/failure, input quoting, and missing dependency errors.");
} finally {
  if (originalPython === undefined) delete process.env.WEBUSE_PYTHON_COMMAND;
  else process.env.WEBUSE_PYTHON_COMMAND = originalPython;
  if (originalPath === undefined) delete process.env.PYTHONPATH;
  else process.env.PYTHONPATH = originalPath;
  rmSync(root, { recursive: true, force: true });
}
