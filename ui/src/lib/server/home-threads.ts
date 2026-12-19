import { sqlite } from "./db";
import type { ThinkingLevel } from "../../../shared/lib/thinking";

// Keep the original conversation as the destination for background monitoring.
export const defaultHomeThreadId = 1;
export type HomeThread = { id: number; title: string; thinkingLevel: ThinkingLevel; createdAt: number; updatedAt: number };
const columns = "id, title, json_extract(state, '$.thinkingLevel') AS thinkingLevel, created_at AS createdAt, updated_at AS updatedAt";

export function getHomeThread(id = defaultHomeThreadId) {
  return sqlite.prepare(`SELECT ${columns} FROM home_threads WHERE id = ?`).get(id) as HomeThread | undefined;
}

export function listHomeThreads(limit: number, offset: number) {
  return sqlite.prepare(`SELECT ${columns} FROM home_threads ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`).all(limit, offset) as HomeThread[];
}

export function countHomeThreads() {
  return Number(sqlite.prepare("SELECT COUNT(*) n FROM home_threads").get()!.n);
}

export function createHomeThread(thinkingLevel: ThinkingLevel = "medium") {
  const now = Date.now();
  const result = sqlite.prepare("INSERT INTO home_threads(title, state, created_at, updated_at) VALUES ('New conversation', ?, ?, ?)")
    .run(JSON.stringify({ entries: [], thinkingLevel }), now, now);
  return getHomeThread(Number(result.lastInsertRowid))!;
}

export function appendHomeMessage(threadId: number, role: "user" | "assistant", content: string, metadata = {}, pending = false) {
  const now = Date.now();
  const result = sqlite.prepare("INSERT INTO home_messages(thread_id, role, content, metadata, pending, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(threadId, role, content, JSON.stringify(metadata), Number(pending), now);
  const title = content.replace(/\s+/g, " ").trim().slice(0, 80);
  sqlite.prepare("UPDATE home_threads SET updated_at = ?, title = CASE WHEN title = 'New conversation' AND ? = 'user' THEN ? ELSE title END WHERE id = ?")
    .run(now, role, title, threadId);
  return Number(result.lastInsertRowid);
}
