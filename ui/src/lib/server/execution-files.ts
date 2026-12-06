import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, opendirSync, realpathSync } from "node:fs";
import { createReadStream } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";

export function executionDataDirectory(project: string, id: number, create = false) {
  const root = resolve(project);
  const directory = join(root, "data", String(id));
  if (create) {
    for (const path of [root, join(root, "data"), directory]) {
      try { if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) throw new Error("Unsafe data directory."); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; mkdirSync(path); }
    }
  }
  for (const path of [root, join(root, "data"), directory]) {
    try { if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) throw new Error("Unsafe data directory."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return directory; throw error; }
  }
  return directory;
}

export function listExecutionFiles(root: string) {
  const files: { path: string; size: number; modifiedAt: number }[] = [];
  let truncated = false, entries = 0;
  function visit(directory: string, depth: number) {
    if (depth > 16) { truncated = true; return; }
    const handle = opendirSync(directory);
    try { for (let entry; (entry = handle.readSync());) {
      if (files.length >= 1000 || ++entries > 10000) { truncated = true; return; }
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(path, depth + 1);
      else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
        const stat = lstatSync(path);
        if (!stat.isSymbolicLink()) files.push({ path: relative(root, path).split(sep).join("/"), size: stat.size, modifiedAt: stat.mtimeMs });
      }
    } } finally { handle.closeSync(); }
  }
  try { visit(root, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), truncated };
}

export function downloadExecutionFile(root: string, name: string, signal?: AbortSignal) {
  if (!name || name.includes("\\") || name.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid file path.");
  const path = resolve(root, name);
  if (!path.startsWith(resolve(root) + sep)) throw new Error("Invalid file path.");
  for (let parent = dirname(path); parent !== dirname(root); parent = dirname(parent)) {
    if (lstatSync(parent).isSymbolicLink()) throw new Error("Symlinked data paths are not downloadable.");
    if (parent === root) break;
  }
  if (!realpathSync(dirname(path)).startsWith(realpathSync(root) + sep) && realpathSync(dirname(path)) !== realpathSync(root)) throw new Error("File is outside the execution directory.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("Not a regular file.");
    const headers = { "content-type": "application/octet-stream", "content-length": String(stat.size), "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name.split("/").at(-1)!).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`)}`, "cache-control": "no-store" };
    if (!stat.size) { closeSync(fd); return new Response(null, { headers }); }
    // Snapshot the length: an actively growing file must not change Content-Length.
    const stream = createReadStream(path, { fd, autoClose: true, start: 0, end: stat.size - 1, highWaterMark: 64 * 1024, signal });
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { headers });
  } catch (error) { closeSync(fd); throw error; }
}
