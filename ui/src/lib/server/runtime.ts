import type { ExecutionLogWriter } from "./execution-logs";
import type { spawn } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import type { AssistantEvent, ToolActivity } from "./assistant";
import type { WorkspaceWatchCache } from "./workspace-watch";
import type { QuestionAnswer } from "../assistant-question";

export type TurnEvent = AssistantEvent | { type: "result" | "messages"; [key: string]: unknown };
export type AssistantTurn = {
  sessionId: number;
  text: string;
  thinking: string;
  tools: ToolActivity[];
  status: string;
  listeners: Set<(event: TurnEvent) => void>;
};

type RuntimeState = {
  database?: DatabaseSync;
  previewTokens: Map<number, string>;
  logWriters: Map<number, ExecutionLogWriter>;
  projectSchedules: Map<number, { cron: string; nextRunAt: number }>;
  homeAssistant?: { controller: AbortController; turn: AssistantTurn };
  memory?: {
    generation: number;
    controller?: AbortController;
    timer?: ReturnType<typeof setInterval>;
    retryAt?: number;
    failed: boolean;
  };
  monitor: {
    stopping: boolean; cursor: number; sweepAt: number;
    timer?: ReturnType<typeof setInterval>; controller?: AbortController; task?: Promise<void>;
    notify?: (projectId: number) => void;
  };
  assistants: Map<number, AbortController>;
  assistantQuestions: Map<string, { sessionId: number; resolve: (answer: QuestionAnswer) => void }>;
  assistantTurns: Map<number, AssistantTurn>;
  workspaceLocks: Set<number>;
  workspaceWatches?: WorkspaceWatchCache;
  orchestrator: {
    active: Map<number, ReturnType<typeof spawn>>;
    running: Map<number, Promise<void>>;
    cancelling: Set<number>;
    pausing: Set<number>;
    stopping: boolean;
    shutdown?: Promise<void>;
    terminations: WeakMap<ReturnType<typeof spawn>, Promise<void>>;
    timer?: ReturnType<typeof setInterval>;
    ticking: boolean;
  };
};

// Vinxi loads Nitro plugins and SSR routes as separate module graphs.
const shared = globalThis as typeof globalThis & { __webuseRuntime?: RuntimeState };
export const runtime: RuntimeState = shared.__webuseRuntime ??= {
  previewTokens: new Map(),
  logWriters: new Map(),
  projectSchedules: new Map(),
  monitor: { stopping: false, cursor: 0, sweepAt: 0 },
  assistants: new Map(),
  assistantQuestions: new Map(),
  assistantTurns: new Map(),
  workspaceLocks: new Set(),
  orchestrator: {
    active: new Map(),
    running: new Map(),
    cancelling: new Set(),
    pausing: new Set(),
    stopping: false,
    terminations: new WeakMap(),
    ticking: false
  }
};
// Preserve active turns across development module reloads as well as module graphs.
runtime.assistantTurns ??= new Map();
runtime.assistantQuestions ??= new Map();
runtime.monitor ??= { stopping: false, cursor: 0, sweepAt: 0 };

runtime.orchestrator.pausing ??= new Set();

runtime.projectSchedules ??= new Map();

runtime.logWriters ??= new Map();

runtime.previewTokens ??= new Map();
