import { randomUUID } from "node:crypto";
import { acceptSamples } from "../src/lib/server/samples";
export function sample(jobId: number, item: Record<string, unknown>) {
  return acceptSamples(jobId, [{ id: randomUUID(), spider: "fixture", item }]);
}
