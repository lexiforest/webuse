import type { NitroApp } from "nitropack/types";
import { ensureOrchestrator, stopOrchestrator } from "../../src/lib/server/orchestrator";
import { stopAssistants } from "../../src/lib/server/assistant";
import { ensureMonitor, stopMonitor } from "../../src/lib/server/monitor";
import { stopWorkspaceWatches } from "../../src/lib/server/workspace-watch";
import { ensureMemoryLearning, stopMemoryLearning } from "../../src/lib/server/memory-learning";

export default function orchestratorPlugin(nitro: NitroApp) {
  ensureOrchestrator();
  ensureMonitor();
  ensureMemoryLearning();
  const stop = (signal: NodeJS.Signals) => { stopMemoryLearning(); stopAssistants(); stopWorkspaceWatches(); void stopMonitor(); void stopOrchestrator(signal); };
  const interrupt = () => stop("SIGINT");
  const terminate = () => stop("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  nitro.hooks.hook("close", async () => {
    stopMemoryLearning();
    stopAssistants();
    stopWorkspaceWatches();
    await Promise.all([stopMonitor(), stopOrchestrator()]);
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  });
}
