import { lstatSync, watch } from "node:fs";
import { resolve } from "node:path";
import { includedPath, readWorkspace, workspaceRuntimePaths } from "./workspace";
import { runtime } from "./runtime";

const reconcileMs = 60_000;
const idleMs = 120_000;
type Watcher = { close(): void; on(event: "error", listener: (error: Error) => void): unknown };
const watchRoot = (root: string, changed: (event: string, filename: string | null) => void): Watcher =>
  watch(root, { recursive: true, persistent: false }, changed);
type Entry = {
  identity: string;
  snapshot?: ReturnType<typeof readWorkspace> & ReturnType<typeof workspaceRuntimePaths>;
  watcher?: Watcher;
  expires?: ReturnType<typeof setTimeout>;
  scannedAt: number;
  retryAt: number;
  changedAt?: number;
  quietUntil: number;
};

/** A short-lived editor cache. Authoritative reads and save checks bypass it. */
export class WorkspaceWatchCache {
  private entries = new Map<string, Entry>();
  constructor(private readonly io: {
    read?: typeof readWorkspace;
    watch?: typeof watchRoot;
    now?: () => number;
  } = {}) {}

  read(root: string, force = false) {
    root = resolve(root);
    const now = (this.io.now ?? Date.now)();
    let identity: string;
    try {
      const stat = lstatSync(root);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Workspace must be a directory, not a symlink.");
      identity = `${stat.dev}:${stat.ino}`;
    } catch (error) { this.close(root); throw error; }
    let entry = this.entries.get(root);
    // A replaced directory can leave fs.watch attached to the old inode.
    if (entry && entry.identity !== identity) { this.close(root); entry = undefined; }
    if (!entry) {
      entry = { identity, scannedAt: 0, retryAt: 0, quietUntil: 0 };
      this.entries.set(root, entry);
    }
    const state = entry;
    clearTimeout(state.expires);
    state.expires = setTimeout(() => this.close(root), idleMs);
    state.expires.unref();
    if (!state.watcher && now >= state.retryAt) {
      state.retryAt = now + reconcileMs;
      state.snapshot = undefined;
      try {
        const watcher = (this.io.watch ?? watchRoot)(root, (event, filename) => {
          // Runtime files only affect the tree when added, renamed or removed.
          if (filename && !includedPath(filename.replaceAll("\\", "/"), event === "rename")) return;
          const changed = (this.io.now ?? Date.now)();
          state.changedAt ??= changed;
          // Coalesce bursts, but do not postpone updates indefinitely for busy crawlers.
          state.quietUntil = Math.min(changed + 200, state.changedAt + 1000);
        });
        state.watcher = watcher;
        watcher.on("error", () => {
          if (state.watcher !== watcher) return;
          state.watcher = undefined;
          state.snapshot = undefined;
          state.retryAt = (this.io.now ?? Date.now)() + reconcileMs;
          watcher.close();
        });
      } catch { /* Unsupported filesystems fall back to scanning on each poll. */ }
    }
    if (force || !state.snapshot || !state.watcher || now - state.scannedAt >= reconcileMs
      || (state.changedAt !== undefined && now >= state.quietUntil)) {
      try {
        state.snapshot = { ...(this.io.read ?? readWorkspace)(root), ...workspaceRuntimePaths(root) };
        state.scannedAt = now;
        state.changedAt = undefined;
      } catch (error) { this.close(root); throw error; }
    }
    return state.snapshot!;
  }

  invalidate(root: string) {
    const entry = this.entries.get(resolve(root));
    if (entry) entry.snapshot = undefined;
  }

  close(root?: string) {
    if (root === undefined) {
      for (const path of this.entries.keys()) this.close(path);
      return;
    }
    root = resolve(root);
    const entry = this.entries.get(root);
    if (!entry) return;
    this.entries.delete(root);
    clearTimeout(entry.expires);
    entry.watcher?.close();
  }
}

// The shared runtime survives development reloads, including the old scanner's methods.
if (process.env.NODE_ENV === "development" && runtime.workspaceWatches) {
  runtime.workspaceWatches.close();
  runtime.workspaceWatches = undefined;
}

export function watchedWorkspace(root: string, force = false) {
  if (runtime.orchestrator.stopping) return { ...readWorkspace(root), ...workspaceRuntimePaths(root) };
  return (runtime.workspaceWatches ??= new WorkspaceWatchCache()).read(root, force);
}

export function stopWorkspaceWatches() { runtime.workspaceWatches?.close(); }
