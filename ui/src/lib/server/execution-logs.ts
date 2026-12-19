import { closeSync, constants, fsyncSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { managedLogs } from "../../../shared/lib/runtime-paths";

const blockBytes = 64 * 1024;
const scanBytes = 1024 * 1024;
const lineCharacters = 8000;
export type LogStream = "stdout" | "stderr";
export type LogOptions = { cursor?: string; direction?: "forward" | "backward"; limit?: number; query?: string; stream?: LogStream; start?: number; end?: number };
export type LogLine = { id: string; jobId: number; stream: LogStream; message: string; time: string; createdAt: number };
type Segment = { number: number; path: string; size: number; modified: number };

export function logDirectory(project: string, executionId: number, create = false) {
  if (!Number.isSafeInteger(executionId) || executionId < 1) throw new Error("Invalid execution ID.");
  let path = project;
  for (const part of ["", ...managedLogs.split("/"), String(executionId)]) {
    path = join(path, part);
    if (create && part) mkdirSync(path, { recursive: true });
    try {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Log directories must be real directories.");
    } catch (error) { if (create || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return path;
}

function segments(directory: string): Segment[] {
  let names: string[];
  try { names = readdirSync(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  return names.filter(name => /^\d{12}\.log$/.test(name)).sort().map(name => {
    const path = join(directory, name), stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Log segments must be regular files.");
    return { number: Number(name.slice(0, 12)), path, size: stat.size, modified: stat.mtimeMs };
  });
}

function setting(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  return value;
}

/** One writer per execution, owned by the orchestrator. No unbounded write queue. */
export class ExecutionLogWriter {
  private fd?: number;
  private size = 0;
  private number = 1;
  private retained: Segment[];
  private readonly maxBytes: number;
  private readonly maxFiles: number;

  constructor(private readonly directory: string, private readonly durable = false) {
    this.maxBytes = setting("WEBUSE_LOG_MAX_BYTES", 10 * 1024 * 1024, blockBytes, 1024 * 1024 * 1024);
    this.maxFiles = setting("WEBUSE_LOG_MAX_FILES", 5, 1, 1000);
    this.retained = segments(directory);
    this.number = this.retained.at(-1)?.number ?? 1;
    this.open();
  }

  private open() {
    const path = join(this.directory, `${String(this.number).padStart(12, "0")}.log`);
    const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    this.fd = fd;
    try {
      this.size = fstatSync(fd).size;
      // Recover a partial final write after a crash. Complete records are retained.
      if (this.size) {
        const tail = Buffer.alloc(Math.min(this.size, blockBytes));
        readSync(fd, tail, 0, tail.length, this.size - tail.length);
        const complete = tail.lastIndexOf(10) + 1;
        this.size -= tail.length - complete;
        ftruncateSync(fd, this.size);
      }
      if (!this.retained.some(segment => segment.number === this.number)) this.retained.push({ number: this.number, path, size: 0, modified: 0 });
      while (this.retained.length > this.maxFiles) unlinkSync(this.retained.shift()!.path);
    } catch (error) { this.close(); throw error; }
  }

  append(stream: LogStream, message: string, timestamp = Date.now()) {
    const prefix = `${new Date(timestamp).toISOString()} ${stream} `;
    // Bound physical lines, including callers other than the subprocess collector.
    const lines = new LogLines(line => {
      const bytes = Buffer.from(`${prefix}${line}\n`);
      if (this.size && this.size + bytes.length > this.maxBytes) {
        this.close(); this.number++; this.open();
      }
      if (this.fd === undefined) throw new Error("Log writer is closed.");
      let offset = 0;
      while (offset < bytes.length) {
        const written = writeSync(this.fd, bytes, offset, bytes.length - offset);
        if (!written) throw new Error("Could not write execution log.");
        offset += written; this.size += written;
      }
    });
    lines.write(message); lines.end();
    if (!message) lines.write("\n");
  }

  close() {
    if (this.fd === undefined) return;
    const fd = this.fd; this.fd = undefined;
    try { if (this.durable) fsyncSync(fd); } finally { closeSync(fd); }
  }
}

/** Split even newline-free output without accumulating an arbitrarily large line. */
export class LogLines {
  private pending = "";
  private continued = false;
  private decoder = new StringDecoder("utf8");
  constructor(private readonly emit: (line: string) => void) {}
  write(value: Buffer | string) {
    const text = typeof value === "string" ? value : this.decoder.write(value);
    for (let offset = 0; offset < text.length; offset += lineCharacters) {
      this.pending += text.slice(offset, offset + lineCharacters);
      while (this.pending.includes("\n") || this.pending.length >= lineCharacters) {
        const newline = this.pending.indexOf("\n");
        if (newline !== -1 && newline < lineCharacters) {
          if (newline || !this.continued) this.emit(this.pending.slice(0, newline).replace(/\r$/, ""));
          this.pending = this.pending.slice(newline + 1); this.continued = false;
          continue;
        }
        let end = lineCharacters;
        if (/[\uD800-\uDBFF]/.test(this.pending[end - 1])) end--;
        this.emit(this.pending.slice(0, end)); this.pending = this.pending.slice(end); this.continued = true;
      }
    }
  }
  end() { this.write(this.decoder.end()); if (this.pending) this.emit(this.pending); this.pending = ""; }
}

function parseCursor(value: string) {
  if (!/^\d+:\d+$/.test(value)) throw new Error("Invalid log cursor.");
  const [segment, offset] = value.split(":").map(Number);
  if (!Number.isSafeInteger(segment) || !Number.isSafeInteger(offset) || segment < 1) throw new Error("Invalid log cursor.");
  return { segment, offset };
}

/** Seek in bounded blocks; filtering never loads a whole file or counts every line. */
export function readLogs(directory: string, jobId: number, options: LogOptions = {}) {
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("Log limit must be between 1 and 500.");
  if ((options.query?.length ?? 0) > 200) throw new Error("Log search must be at most 200 characters.");
  if ([options.start, options.end].some(value => value !== undefined && !Number.isFinite(value))) throw new Error("Invalid log time range.");
  const backward = options.direction !== "forward";
  const files = segments(directory);
  const requested = options.cursor ? parseCursor(options.cursor) : undefined;
  const oldest = files[0], newest = files.at(-1);
  let endOffset = newest?.size ?? 0;
  const expired = !!requested && !!oldest && requested.segment < oldest.number;
  let position = requested ?? { segment: backward ? newest?.number ?? 1 : oldest?.number ?? 1, offset: backward ? newest?.size ?? 0 : 0 };
  if (expired) position = { segment: oldest.number, offset: 0 };
  const logs: LogLine[] = [];
  let scannedBytes = 0;
  let exhausted = false;
  const selected = (backward ? [...files].reverse() : files).filter(file => backward ? file.number <= position.segment : file.number >= position.segment);
  outer: for (const file of selected) {
    let offset = file.number === position.segment ? Math.min(position.offset, file.size) : backward ? file.size : 0;
    const fd = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      while (backward ? offset > 0 : offset < file.size) {
        if (scannedBytes + blockBytes > scanBytes || logs.length >= limit) break outer;
        const start = backward ? Math.max(0, offset - blockBytes) : offset;
        const length = Math.min(blockBytes, backward ? offset - start : file.size - start);
        const buffer = Buffer.alloc(length);
        const read = readSync(fd, buffer, 0, length, start);
        scannedBytes += read;
        if (!read) break;
        const bytes = buffer.subarray(0, read);
        // Ignore incomplete lines at block boundaries; revisit them in the next block.
        const first = backward && start > 0 ? bytes.indexOf(10) + 1 : 0;
        const last = bytes.lastIndexOf(10) + 1;
        if (backward && file === newest && offset === file.size) endOffset = start + last;
        if (last <= first) {
          if (!backward && start + read === file.size) { position = { segment: file.number, offset: start }; exhausted = true; break outer; }
          offset = backward ? start : start + read;
          position = { segment: file.number, offset };
          continue;
        }
        const records: { start: number; end: number }[] = [];
        for (let from = first; from < last;) {
          const end = bytes.indexOf(10, from) + 1;
          records.push({ start: from, end }); from = end;
        }
        for (const record of backward ? records.reverse() : records) {
          const line = bytes.toString("utf8", record.start, record.end - 1);
          offset = start + (backward ? record.start : record.end);
          position = { segment: file.number, offset };
          const match = /^(\S+) (stdout|stderr) ([\s\S]*)$/.exec(line);
          if (match) {
            const createdAt = Date.parse(match[1]), stream = match[2] as LogStream, message = match[3];
            if (Number.isFinite(createdAt) && (!options.stream || options.stream === stream)
              && (!options.query || message.includes(options.query))
              && (options.start === undefined || createdAt >= options.start) && (options.end === undefined || createdAt <= options.end)) {
              logs.push({ id: `${jobId}:${file.number}:${start + record.start}`, jobId, stream, message, createdAt, time: new Date(createdAt).toLocaleTimeString("en-GB") });
            }
          }
          if (logs.length >= limit) break outer;
        }
      }
      position = { segment: file.number, offset };
    } finally { closeSync(fd); }
  }
  const hasMore = !exhausted && (backward
    ? files.some(file => file.number < position.segment || file.number === position.segment && position.offset > 0)
    : files.some(file => file.number > position.segment || file.number === position.segment && position.offset < file.size));
  if (backward) logs.reverse();
  return { logs, cursor: `${position.segment}:${position.offset}`, hasMore, expired, retainedFrom: oldest?.number ?? null, endCursor: `${newest?.number ?? 1}:${endOffset}`, scannedBytes };
}

export function lastLogActivity(directory: string) { return segments(directory).at(-1)?.modified ?? 0; }
export function deleteLogs(directory: string) { for (const file of segments(directory)) unlinkSync(file.path); }
