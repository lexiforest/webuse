import { ensureOrchestrator, stopOrchestrator } from "../src/lib/server/orchestrator";
import { stopAssistants } from "../src/lib/server/assistant";
import { ensureMonitor, stopMonitor } from "../src/lib/server/monitor";
import { stopWorkspaceWatches } from "../src/lib/server/workspace-watch";
import { ensureMemoryLearning, stopMemoryLearning } from "../src/lib/server/memory-learning";

export function startServices() {
  ensureOrchestrator();
  ensureMonitor();
  ensureMemoryLearning();
}

export async function stopServices(signal: NodeJS.Signals = "SIGTERM") {
  stopMemoryLearning();
  stopAssistants();
  stopWorkspaceWatches();
  await Promise.all([stopMonitor(), stopOrchestrator(signal)]);
}
