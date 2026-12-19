import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { APIEvent } from "../src/lib/server/http";
import { POST } from "../src/routes/api/project-conversion";
import { store } from "../src/lib/server/store";
import { workspaceRoot, inspectConversionSource } from "../src/lib/server/workspace";
import { createWebuseTools, installSkill, migrationSkillPath } from "../src/lib/server/assistant-tools";
import { conversionPrompt } from "../shared/lib/scrapy-conversion";

const source = mkdtempSync(join(tmpdir(), "webuse-scrapy-source-"));
const event = (value: unknown) => ({ request: new Request("http://localhost/api/project-conversion", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) }) }) as APIEvent;
const request = (value: unknown) => POST(event(value));
const name = "Converted Scrapy";
function write(path: string, value: string | Buffer) {
  const full = join(source, path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, value);
}
try {
  write("scrapy.cfg", "[settings]\ndefault = books.settings\n");
  write("books/settings.py", "raise RuntimeError('Import must not execute project code')\n");
  write("books/spiders/books.py", "import scrapy\nclass Books(scrapy.Spider):\n    name = 'books'\n");
  write("requirements.txt", "Scrapy\n");
  write("fixtures/response.bin", Buffer.from([0, 255, 13, 10]));
  write("state/helpers.py", "# A source package named state is not runtime data.\n");
  write(".env", "SECRET=must-not-copy\n");
  write(".env.example", "SECRET=\n");
  for (const directory of [".git", ".venv", "node_modules", "__pycache__", ".scrapy", ".webuse"]) write(`${directory}/ignored`, "runtime");
  for (let i = 0; i < 105; i++) write(`helpers/helper-${i}.py`, "# preserve source outside the editor limit\n");
  if (process.platform !== "win32") chmodSync(join(source, "books/spiders/books.py"), 0o755);
  const initialCount = store.listProjects().length;
  const previewResponse = await request({ action: "preview", sourceDirectory: source, name });
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.hasScrapyConfig, true);
  assert.equal(preview.fileCount, 112);
  assert.ok(preview.excluded.includes(".env"));
  assert.ok(preview.files.includes("fixtures/response.bin"));
  assert.equal(store.listProjects().length, initialCount, "Preview does not create a project");
  assert.equal(existsSync(join(workspaceRoot, "converted_scrapy")), false);

  for (const behavior of [undefined, "unknown", ["preserve"], null]) {
    assert.equal((await request({ action: "convert", sourceDirectory: source, name, revision: preview.revision, behavior })).status, 400);
  }
  write("books/new.py", "# changed after review\n");
  const stale = await request({ action: "convert", sourceDirectory: source, name, revision: preview.revision, behavior: "preserve" });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed/);
  assert.equal(store.listProjects().length, initialCount);
  assert.equal(existsSync(join(workspaceRoot, "converted_scrapy")), false);
  rmSync(join(source, "books/new.py"));

  const createdResponse = await request({ action: "convert", sourceDirectory: source, name, revision: preview.revision, behavior: "preserve" });
  assert.equal(createdResponse.status, 201, await createdResponse.clone().text());
  const { project, session } = await createdResponse.json();
  assert.equal(project.name, name);
  assert.equal(project.workspacePath, join(workspaceRoot, "converted_scrapy"));
  assert.equal(preview.destination, project.workspaceDisplayPath);
  assert.equal(project.crawlCommand, "");
  assert.equal(project.cron, "");
  assert.deepEqual(readFileSync(join(project.workspacePath, "fixtures/response.bin")), Buffer.from([0, 255, 13, 10]));
  assert.ok(existsSync(join(project.workspacePath, "helpers/helper-104.py")));
  assert.ok(existsSync(join(project.workspacePath, "state/helpers.py")));
  assert.ok(project.omitted.includes("fixtures/response.bin"));
  assert.equal(existsSync(join(project.workspacePath, ".env")), false);
  assert.equal(readFileSync(join(project.workspacePath, ".env.example"), "utf8"), "SECRET=\n");
  assert.equal(existsSync(join(project.workspacePath, ".git/HEAD")), true, "Converted projects get a fresh repository");
  assert.equal(existsSync(join(project.workspacePath, ".git/ignored")), false, "Source Git metadata is not copied");
  assert.equal(inspectConversionSource(source).revision, preview.revision, "Copy leaves the original source unchanged");
  if (process.platform !== "win32") assert.equal(lstatSync(join(project.workspacePath, "books/spiders/books.py")).mode & 0o777, 0o755);
  const messages = store.listMessages(session.id);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content, conversionPrompt("preserve"));
  assert.equal(messages[0].metadata.pending, true, "Harness can claim the prepared request through its existing conversation flow");
  assert.equal(store.listJobs(project.id).length, 0, "Preparing conversion never starts a crawl");
  assert.equal(store.claimPendingMessage(session.id, messages[0].id), conversionPrompt("preserve"));
  assert.equal(store.claimPendingMessage(session.id, messages[0].id), undefined, "The prepared request starts only once");

  assert.equal((await request({ action: "convert", sourceDirectory: source, name, revision: preview.revision, behavior: "adapt" })).status, 409);
  assert.equal(readFileSync(join(project.workspacePath, "books/settings.py"), "utf8"), "raise RuntimeError('Import must not execute project code')\n");
  const adapted = await (await request({ action: "convert", sourceDirectory: source, name: "Adapted Scrapy", revision: preview.revision, behavior: "adapt" })).json();
  assert.equal(store.listMessages(adapted.session.id)[0].content, conversionPrompt("adapt"));
  store.claimPendingMessage(adapted.session.id, store.listMessages(adapted.session.id)[0].id);

  assert.equal((await request({ action: "preview", sourceDirectory: source, name: "!!!" })).status, 400);
  assert.equal((await request({ action: "preview", sourceDirectory: "relative/path", name: "Bad source" })).status, 400);
  assert.equal((await request({ action: "preview", sourceDirectory: join(source, "scrapy.cfg"), name: "File source" })).status, 400);
  assert.equal((await request({ action: "preview", sourceDirectory: workspaceRoot, name: "Nested conversion" })).status, 400);
  if (process.platform !== "win32") {
    symlinkSync(join(source, "books/spiders/books.py"), join(source, "linked.py"));
    assert.equal((await request({ action: "preview", sourceDirectory: source, name: "Symlink source" })).status, 400);
    rmSync(join(source, "linked.py"));
  }
  installSkill();
  assert.equal(readFileSync(migrationSkillPath, "utf8"), readFileSync(resolve("skills/webuse-scrapy-migration/SKILL.md"), "utf8"));
  const tool = createWebuseTools(project.id, project.workspacePath).find(tool => tool.name === "workspace_info")!;
  const result = await tool.execute("test", {}, undefined, undefined, {} as never);
  assert.equal(JSON.parse((result.content[0] as { text: string }).text).skills.scrapyMigration, migrationSkillPath);
} finally { rmSync(source, { recursive: true, force: true }); }
console.log("Scrapy conversion passed: preview, source isolation, binary/large project copies, exclusions, stale-source rollback, destination checks, behavior selection, single-use conversation handoff, and bundled skill discovery.");
