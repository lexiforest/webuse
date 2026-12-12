import { getSettings, saveSettings } from "../src/lib/server/global-config";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nextCronTime, validCron } from "../src/lib/server/cron";
import { ensureOrchestrator } from "../src/lib/server/orchestrator";
import { store } from "../src/lib/server/store";
import { sqlite, transaction } from "../src/lib/server/db";
import { diagnosticsFixture } from "./diagnostics-fixture";

assert.equal(validCron("0 * * * *"), true);
assert.equal(validCron("not a schedule"), false);
assert.equal(nextCronTime("0 * * * *", Date.UTC(2026, 8, 4, 0, 1)), Date.UTC(2026, 8, 4, 1, 0));

const project = store.createProject({
  name: "Smoke",
  cron: "0 * * * *",
  files: [{ path: "webuse.yaml", content: "spiders:\n  smoke:\n    start_urls:\n      - https://example.com\n" }],
});
assert.ok(project.nextExecutionAt);
saveSettings({ llm: { model: "local-test" } });
assert.equal((getSettings().llm as { model: string }).model, "local-test");
assert.throws(transaction(() => {
  sqlite.prepare("UPDATE projects SET project_name = 'rollback' WHERE id = ?").run(project.id);
  throw new Error("rollback test");
}), /rollback test/);
assert.deepEqual(store.getProject(project.id)!.files.map(file => file.path), [".gitignore", "webuse.yaml"]);
assert.equal(store.getProject(project.id)!.name, "Smoke");
assert.equal(sqlite.isTransaction, false);
const execution = store.createJob(project.id);
assert.ok(execution);
ensureOrchestrator();

const deadline = Date.now() + 5000;
let current = store.getJob(execution!.id);
while (current?.status === "queued" || current?.status === "running") {
  if (Date.now() > deadline) throw new Error("Crawler process did not finish before the smoke-test timeout.");
  await new Promise(resolve => setTimeout(resolve, 50));
  current = store.getJob(execution!.id);
}

assert.equal(current?.status, "failed");
assert.ok(current?.command.includes(`crawl ${project.workspacePath}`));
assert.doesNotMatch(current?.command ?? "", /crawl .*webuse\.(yaml|yml|toml)/);
assert.match(store.listLogs(execution!.id)[0].message as string, /webuse\.cli/);
if (process.platform !== "win32") {
  const directory = process.env.WEBUSE_TEST_DIR!;
  await mkdir(directory, { recursive: true });
  const liveRunner = join(directory, "live-runner");
  await writeFile(liveRunner, `#!${process.execPath}
const fs = require('node:fs');
const value = fs.readFileSync('live.txt', 'utf8');
if(process.argv.includes('-o')) throw new Error('Unexpected automatic output flag');
fs.writeFileSync(require('node:path').join(process.env.WEBUSE_DATA_DIR, 'live.jsonl'), JSON.stringify({ value }) + '\\n');
fs.writeFileSync('runtime.txt', 'written in workspace');
fs.writeFileSync(process.env.WEBUSE_DIAGNOSTICS_PATH, JSON.stringify(${JSON.stringify(diagnosticsFixture)}));
`, { mode: 0o755 });
  const originalPython = process.env.WEBUSE_PYTHON_COMMAND;
  process.env.WEBUSE_PYTHON_COMMAND = liveRunner;
  try {
    const live = store.createJob(project.id)!;
    writeFileSync(join(project.workspacePath, "live.txt"), "edited after enqueue");
    ensureOrchestrator();
    const timeout = Date.now() + 5000;
    while (["queued", "running"].includes(store.getJob(live.id)!.status)) {
      assert.ok(Date.now() < timeout, "Live-source execution did not finish");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(store.getJob(live.id)!.status, "succeeded");
    assert.deepEqual(store.getJob(live.id)!.metadata.diagnostics, diagnosticsFixture, "Diagnostics must survive successful completion without changing status");
    assert.deepEqual(JSON.parse(readFileSync(join(project.workspacePath, ".webuse", "executions", String(live.id), "diagnostics.json"), "utf8")), diagnosticsFixture);
    assert.equal(store.getProject(project.id)!.files.some(file => file.path.startsWith(".webuse/executions/")), false, "Runtime state is excluded from the code explorer");
    assert.equal(store.getJob(live.id)!.sampleCount, 0, "Output files must not be imported");
    assert.deepEqual(JSON.parse(readFileSync(join(project.workspacePath, "data", String(live.id), "live.jsonl"), "utf8")), { value: "edited after enqueue" });
    assert.equal(readFileSync(join(project.workspacePath, "runtime.txt"), "utf8"), "written in workspace");
    assert.equal(existsSync(join(directory, String(live.id), "project")), false);
  } finally { process.env.WEBUSE_PYTHON_COMMAND = originalPython; }
  const executable = join(directory, "graceful-runner");
  await writeFile(executable, `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.env.WEBUSE_DIAGNOSTICS_PATH, JSON.stringify(${JSON.stringify(diagnosticsFixture)}));\nprocess.on('SIGTERM', () => process.exit(0));\nconsole.log('ready');\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  process.env.WEBUSE_PYTHON_COMMAND = executable;
  const graceful = store.createJob(project.id)!;
  ensureOrchestrator();
  try {
    const timeout = Date.now() + 5000;
    while (!store.listLogs(graceful.id).some(log => log.message === "ready")) {
      assert.ok(Date.now() < timeout, "Test runner did not start");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    // A separately bundled route must see the job started by the Nitro plugin.
    const peerPath = "./orchestrator-peer.mjs";
    const peer = await import(peerPath);
    peer.ensureOrchestrator();
    assert.equal(store.getJob(graceful.id)?.status, "running");
    while (!store.getJob(graceful.id)?.metadata.diagnostics) {
      assert.ok(Date.now() < timeout, "Live diagnostics were not collected");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.deepEqual(store.getJob(graceful.id)?.metadata.diagnostics, diagnosticsFixture);
    assert.equal(peer.cancelExecution(graceful.id), true);
    while (store.getJob(graceful.id)?.status === "running") {
      assert.ok(Date.now() < timeout, "Test runner did not stop");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(store.getJob(graceful.id)?.status, "cancelled", "A graceful exit after Stop must not count as success");
    assert.deepEqual(store.getJob(graceful.id)?.metadata.diagnostics, diagnosticsFixture, "Cancellation must preserve captured evidence");
  } finally { process.env.WEBUSE_PYTHON_COMMAND = originalPython; }
}
