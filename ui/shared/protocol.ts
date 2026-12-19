import type { AssistantQuestion } from "./lib/assistant-question";

export const protocolVersion = 1;

export type WebuseCapabilities = Readonly<{
  localFiles: boolean;
  modelConfiguration: boolean;
  browser: boolean;
  checkpoints: boolean;
}>;

const endpoints = [
  "assistant-answer", "assistant-completions", "assistant-project", "assistant-threads",
  "data", "data-files", "executions", "home-assistant", "home-threads", "logs",
  "models", "monitoring", "monitoring-panels", "project-analysis", "project-conversion",
  "project-explorer", "project-file", "projects", "stats",
] as const;
type Endpoint = typeof endpoints[number];
export type ApiPath = Endpoint | `${Endpoint}?${string}`;

export type WebuseClient = {
  readonly protocolVersion: typeof protocolVersion;
  readonly capabilities: WebuseCapabilities;
  request: (path: ApiPath, init?: RequestInit) => Promise<Response>;
  stream: (path: "assistant-project", init: RequestInit & { method: "POST"; signal: AbortSignal }) => Promise<Response>;
  downloadUrl: (executionId: string, path: string) => string;
};

export function basePath(path: string) {
  if (!/^(?:\/[\w-]+)*\/?$/.test(path)) throw new Error("Expected a root-relative Webuse base path.");
  return path.replace(/\/$/, "");
}

export function workspacePaths(base: string) {
  const prefix = basePath(base);
  const href = (path: string) => {
    if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) throw new Error("Invalid workspace link.");
    const url = new URL(prefix + path, "https://webuse.invalid");
    if (!url.pathname.startsWith(prefix + "/")) throw new Error("Link outside workspace.");
    return url.pathname + url.search + url.hash;
  };
  const relative = (path: string) => path === prefix ? "/" : path.startsWith(prefix + "/") ? path.slice(prefix.length) : undefined;
  return { href, relative };
}

// Hosts supply the transport, including session credentials and CSRF handling.
// Keep response bodies intact for NDJSON, cancellation, and non-2xx responses.
export function createHttpClient(apiBase: string, capabilities: WebuseCapabilities,
  send: (url: string, init?: RequestInit) => Promise<Response>): WebuseClient {
  const prefix = basePath(apiBase);
  const request: WebuseClient["request"] = (path, init) => {
    const endpoint = path.split("?", 1)[0];
    if (!endpoints.some(name => name === endpoint)) throw new Error("Unknown Webuse endpoint.");
    return send(`${prefix}/${path}`, init);
  };
  return {
    protocolVersion, capabilities, request, stream: request,
    downloadUrl: (execution_id, path) => `${prefix}/data-files?${new URLSearchParams({ execution_id, path })}`,
  };
}

export type HarnessMessage = {
  role: "user" | "assistant";
  content: string;
  metadata?: {
    question?: AssistantQuestion;
    thinking?: string;
    queued?: boolean;
    cancelled?: boolean;
    changedFiles?: string[];
    toolResults?: ToolActivity[];
    titleError?: string;
    error?: string;
  };
};

export type ToolActivity = { id: string; name: string; status: "running" | "succeeded" | "failed"; preview?: string };

export type AssistantEvent =
  | { type: "text"; text: string; replace?: boolean }
  | { type: "thinking" | "status"; text: string }
  | { type: "tool"; tool: ToolActivity }
  | { type: "messages"; messages: HarnessMessage[] }
  | { type: "error"; error: string }
  | { type: "result"; session?: { id: number }; sessionTitle?: string; messages?: HarnessMessage[];
      files?: { path: string; content: string }[]; selectedPath?: string; revision?: string; omitted?: string[]; error?: string };

export async function* assistantEvents(response: Response): AsyncGenerator<AssistantEvent> {
  if (!response.body) throw new Error("Assistant stream is unavailable.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (buffer + value).split("\n");
      buffer = lines.pop()!;
      for (const line of lines) if (line.trim()) yield JSON.parse(line);
    }
    if (buffer.trim()) yield JSON.parse(buffer);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
