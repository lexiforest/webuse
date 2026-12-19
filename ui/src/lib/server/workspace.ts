import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import { runtime } from "./runtime";
import { workspaceNameError } from "../../../shared/lib/project-name";
import { managedLogs, runtimeRoot } from "../../../shared/lib/runtime-paths";
import { initializeProjectGit } from "./project-git";

export type ProjectFile = { path: string; content: string };
type Entry = { path: string; hash: string; mode: number; size: number };
export const workspaceRoot = resolve(process.env.WEBUSE_WORKSPACE_DIR || join(homedir(), "webuse-projects"));
const omittedNames = new Set([".git", ".venv", "venv", "node_modules", "__pycache__", ".pytest_cache", ".ruff_cache", ".mypy_cache", ".DS_Store"]);
const locks = runtime.workspaceLocks;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export class WorkspaceConflict extends Error {}
export function assertWorkspaceIdle(id: number) {
  if (locks.has(id)) throw new WorkspaceConflict("This project's workspace is busy. Wait for the assistant or import to finish.");
}
export function lockWorkspace(id: number) {
  assertWorkspaceIdle(id); locks.add(id);
  return () => locks.delete(id);
}
export function projectDirectory(workspacePath: string) {
  const error = workspaceNameError(workspacePath);
  if (error) throw new Error(error);
  return join(workspaceRoot, workspacePath);
}
export function workspaceDisplayPath(path: string) {
  const fromHome = relative(homedir(), path);
  if (!fromHome) return "~";
  if (isAbsolute(fromHome) || fromHome === ".." || fromHome.startsWith(`..${sep}`)) return path;
  return `~/${fromHome.split(sep).join("/")}`;
}
export function includedPath(path: string, includeRuntime = false) {
  return !path.split("/").some(part => omittedNames.has(part))
    && path !== "data" && !path.startsWith("data/")
    && !`${path}/`.includes("/.webuse/state/")
    && (includeRuntime || !runtimeRoot(path));
}
export function validFilePath(path: string, includeRuntime = false) {
  return !!path && !path.includes("\\") && !path.includes(":") && !path.includes("\0")
    && path.split("/").every(part => !!part && part !== "." && part !== "..") && includedPath(path, includeRuntime);
}
function safePath(root: string, path: string, includeRuntime = false) {
  if (!validFilePath(path, includeRuntime)) throw new Error(`Invalid or excluded project path: ${path}`);
  if (lstatSync(root).isSymbolicLink()) throw new Error("Workspace root must not be a symlink.");
  let target = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    target = join(target, part);
    try {
      const stat = lstatSync(target);
      if (stat.isSymbolicLink()) throw new Error(`Symlinks are not supported in project files: ${path}`);
      if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`File conflicts with a directory: ${path}`);
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return target;
}
function entries(root: string, include = includedPath): Entry[] {
  if (lstatSync(root).isSymbolicLink()) throw new Error("Workspace root must not be a symlink.");
  const result: Entry[] = [];
  let bytes = 0;
  function visit(relative: string) {
    for (const name of readdirSync(join(root, relative)).sort()) {
      const path = relative ? `${relative}/${name}` : name;
      if (!include(path)) continue;
      const full = safePath(root, path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) { visit(path); continue; }
      if (!stat.isFile()) throw new Error(`Unsupported project file: ${path}`);
      bytes += stat.size;
      if (bytes > 100_000_000 || result.length >= 10_000) throw new Error("Workspace editor supports up to 100 MB and 10,000 files, excluding environments, caches, and .git.");
      result.push({ path, hash: hash(readFileSync(full)), mode: stat.mode & 0o777, size: stat.size });
    }
  }
  visit("");
  return result;
}
function revisionOf(files: Entry[]) { return hash(JSON.stringify(files)); }
function textFile(root: string, entry: Entry): string | undefined {
  if (entry.size > 256_000) return undefined;
  const data = readFileSync(safePath(root, entry.path));
  if (data.includes(0)) return undefined;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { return undefined; }
}
export function readWorkspace(root: string) {
  const manifest = entries(root);
  const files: ProjectFile[] = [];
  const omitted: string[] = [];
  let bytes = 0;
  for (const entry of manifest) {
    const content = textFile(root, entry);
    if (content === undefined || bytes + entry.size > 2_000_000 || files.length >= 100) { omitted.push(entry.path); continue; }
    bytes += entry.size;
    files.push({ path: entry.path, content });
  }
  return { files, omitted, revision: revisionOf(manifest) };
}

// List runtime files on demand without hashing their contents into code revisions.
export function workspaceRuntimePaths(root: string) {
  const logPaths: string[] = [], runtimePaths: string[] = [], emptyFolders: string[] = [];
  function visit(directory: string) {
    const full = join(root, directory);
    try {
      if (!lstatSync(full, { throwIfNoEntry: false })?.isDirectory()) return;
      let empty = true;
      for (const entry of readdirSync(full, { withFileTypes: true })) {
        const path = `${directory}/${entry.name}`;
        if ((!entry.isDirectory() && !entry.isFile()) || !validFilePath(path, true)) continue;
        empty = false;
        if (entry.isDirectory()) visit(path);
        else {
          const group = runtimeRoot(path);
          if ((group === managedLogs || group === "logs") && !path.includes("/.sqlite-migration")) logPaths.push(path);
          else if (group) runtimePaths.push(path);
        }
      }
      if (empty && directory !== "logs") emptyFolders.push(directory);
    } catch (error) {
      // Rotation or deletion can remove a directory during enumeration.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  visit(".webuse");
  visit("logs");
  return { logPaths: logPaths.sort(), runtimePaths: runtimePaths.sort(), emptyFolders: emptyFolders.sort() };
}

export function readWorkspaceFile(root: string, path: string, offset = 0) {
  const target = safePath(root, path, true);
  if (!lstatSync(target).isFile()) throw new Error("Select a regular file.");
  const descriptor = openSync(target, "r");
  try {
    const { size } = fstatSync(descriptor);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > size) throw new Error("Invalid file offset.");
    const data = Buffer.alloc(Math.min(256_000, size - offset));
    let end = readSync(descriptor, data, 0, data.length, offset);
    if (!end && offset < size) throw new WorkspaceConflict("File changed while reading. Reload files.");
    // Keep UTF-8 characters intact between pages, including four-byte characters.
    if (offset + end < size && end) {
      let start = end - 1;
      while (start > 0 && (data[start] & 0xc0) === 0x80) start--;
      const lead = data[start];
      const width = lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
      if (start + width > end) end = start;
    }
    let content: string;
    try {
      if (data.includes(0)) throw new Error("Binary data");
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data.subarray(0, end));
    } catch {
      return { content: "", binary: true, size, nextOffset: null };
    }
    return { content, binary: false, size, nextOffset: offset + end < size ? offset + end : null };
  } finally { closeSync(descriptor); }
}
export function checkRevision(root: string, expected: string | undefined) {
  if (!expected || revisionOf(entries(root)) !== expected) throw new WorkspaceConflict("Workspace changed on disk. Reload files and review your edits before saving again.");
}
export function writeWorkspace(root: string, files: ProjectFile[], expected: string) {
  runtime.workspaceWatches?.invalidate(root);
  checkRevision(root, expected);
  const current = readWorkspace(root);
  if (current.revision !== expected) throw new WorkspaceConflict("Workspace changed during save. Reload before trying again.");
  const editable = new Set(current.files.map(file => file.path));
  const seen = new Set<string>();
  let bytes = 0;
  for (const file of files) {
    safePath(root, file.path);
    if (seen.has(file.path)) throw new Error(`Duplicate project path: ${file.path}`);
    if (current.omitted.includes(file.path)) throw new Error(`Edit this file with a local editor: ${file.path}`);
    seen.add(file.path);
    bytes += Buffer.byteLength(file.content);
    if (Buffer.byteLength(file.content) > 256_000 || bytes > 2_000_000 || files.length > 100) throw new Error("Editor supports 100 text files, 256 KB per file and 2 MB total. Use a local editor for larger files.");
  }
  for (const path of seen) {
    if ([...seen].some(other => other.startsWith(`${path}/`))) throw new Error(`File conflicts with a directory: ${path}`);
    const full = safePath(root, path);
    if (existsSync(full) && lstatSync(full).isDirectory()) throw new Error(`Path is a directory: ${path}`);
  }
  // Preserve binary/large files and excluded directories absent from the editor view.
  for (const file of files) {
    if (current.files.find(previous => previous.path === file.path)?.content === file.content) continue;
    const target = safePath(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    const temporary = join(dirname(target), `.webuse-write-${randomUUID()}`);
    try {
      writeFileSync(temporary, file.content, { mode: existsSync(target) ? lstatSync(target).mode & 0o777 : 0o644 });
      if (existsSync(target)) chmodSync(temporary, lstatSync(target).mode & 0o777);
      renameSync(temporary, target);
    } finally { rmSync(temporary, { force: true }); }
  }
  for (const path of editable) if (!seen.has(path)) rmSync(safePath(root, path));
  return readWorkspace(root);
}
export function initializeWorkspace(name: string, files: ProjectFile[]) {
  const root = projectDirectory(name);
  mkdirSync(dirname(root), { recursive: true });
  try { mkdirSync(root); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new WorkspaceConflict("A project folder with this name already exists. Choose another name.");
    throw error;
  }
  try {
    writeWorkspace(root, files, readWorkspace(root).revision);
    initializeProjectGit(root);
  }
  catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
  return root;
}
function conversionPathIncluded(path: string) {
  const parts = path.split("/");
  return includedPath(path) && !parts.some(part => [".scrapy", ".webuse"].includes(part))
    && !parts.some(part => /^\.env(?:\.|$)/.test(part) && ![".env.example", ".env.sample", ".env.template"].includes(part));
}

export function inspectConversionSource(value: string) {
  const expanded = value === "~" ? homedir() : value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;
  if (!isAbsolute(expanded) || value.includes("\0") || value.length > 4096) throw new Error("Enter an absolute source directory, or a path beginning with ~/.");
  const selected = resolve(expanded);
  const stat = lstatSync(selected);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Choose a project directory, not a file or symlink.");
  const directory = realpathSync(selected);
  const excluded: string[] = [];
  const manifest = entries(directory, path => {
    const included = conversionPathIncluded(path);
    if (!included) excluded.push(path);
    return included;
  });
  if (!manifest.some(file => file.path.endsWith(".py"))) throw new Error("No Python source files were found in this directory.");
  return { directory, manifest, excluded, revision: revisionOf(manifest) };
}

function canonicalDestination(path: string): string {
  return existsSync(path) ? realpathSync(path) : join(canonicalDestination(dirname(path)), basename(path));
}

export function conversionDestination(name: string, sourceDirectory: string) {
  const root = projectDirectory(name);
  const relation = relative(sourceDirectory, canonicalDestination(root));
  if (!relation || (!isAbsolute(relation) && relation !== ".." && !relation.startsWith(`..${sep}`))) throw new Error("Choose a destination outside the source project.");
  if (existsSync(root)) throw new WorkspaceConflict("A project folder with this name already exists. Choose another name.");
  return root;
}

export function initializeConversionWorkspace(name: string, source: { directory: string; revision: string }) {
  const snapshot = inspectConversionSource(source.directory);
  if (snapshot.revision !== source.revision) throw new WorkspaceConflict("Source files changed. Review the conversion again before copying.");
  const root = conversionDestination(name, snapshot.directory);
  mkdirSync(dirname(root), { recursive: true });
  try { mkdirSync(root); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new WorkspaceConflict("A project folder with this name already exists. Choose another name.");
    throw error;
  }
  try {
    for (const entry of snapshot.manifest) {
      const data = readFileSync(safePath(snapshot.directory, entry.path));
      if (hash(data) !== entry.hash) throw new WorkspaceConflict("Source files changed. Review the conversion again before copying.");
      const target = safePath(root, entry.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data, { flag: "wx", mode: entry.mode });
      chmodSync(target, entry.mode);
    }
    initializeProjectGit(root);
  } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
  return root;
}

export async function cloneWorkspace(id: number, url: string, root: string) {
  const release = lockWorkspace(id);
  try {
    await new Promise<void>((resolvePromise, reject) => {
      const child = spawn("git", ["clone", "--", url, root], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "ignore", "pipe"] });
      let error = "";
      child.stderr.on("data", data => { error = (error + String(data)).slice(-4000); });
      const timeout = setTimeout(() => child.kill("SIGKILL"), 120_000);
      child.once("error", cause => { clearTimeout(timeout); reject(cause); });
      child.once("close", code => { clearTimeout(timeout); code === 0 ? resolvePromise() : reject(new Error(error || "Git clone failed.")); });
    });
  } finally { release(); }
}
