import { sqlite, transaction } from "./db";

export const sampleLimits = { count: 100, bytes: 1024 * 1024, itemBytes: 64 * 1024, batch: 10 };
export type PreviewSample = { id: string; spider: string; item: Record<string, unknown> };

export const acceptSamples = transaction((jobId: number, samples: PreviewSample[]) => {
  const current = sqlite.prepare("SELECT COUNT(*) count, COALESCE(SUM(length(CAST(item AS BLOB))), 0) bytes FROM execution_samples WHERE execution_id = ?").get(jobId)!;
  let count = Number(current.count), bytes = Number(current.bytes), accepted = 0;
  for (const sample of samples) {
    const item = JSON.stringify(sample.item), size = Buffer.byteLength(item);
    if (size > sampleLimits.itemBytes || count >= sampleLimits.count || bytes + size > sampleLimits.bytes) continue;
    const result = sqlite.prepare("INSERT OR IGNORE INTO execution_samples(execution_id,sample_id,spider,item,created_at) VALUES(?,?,?,?,?)").run(jobId, sample.id, sample.spider, item, Date.now());
    if (result.changes) { count++; bytes += size; accepted++; }
  }
  return { accepted, full: count >= sampleLimits.count || bytes >= sampleLimits.bytes };
});
