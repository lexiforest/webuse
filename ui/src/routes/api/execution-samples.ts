import type { APIEvent } from "@solidjs/start/server";
import { timingSafeEqual } from "node:crypto";
import { json, queryInt } from "~/lib/server/http";
import { runtime } from "~/lib/server/runtime";
import { acceptSamples, sampleLimits, type PreviewSample } from "~/lib/server/samples";

export async function POST(event: APIEvent) {
  const id = queryInt(event, "execution_id");
  const token = id ? runtime.previewTokens.get(id) : undefined;
  const supplied = event.request.headers.get("authorization") || "";
  const expected = `Bearer ${token}`;
  if (!token || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return json({ error: "Invalid execution token." }, 401);
  const reader = event.request.body?.getReader();
  if (!reader) return json({ error: "A sample batch is required." }, 400);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > sampleLimits.bytes) { await reader.cancel(); return json({ error: "Sample batch too large." }, 413); }
      chunks.push(value);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!Array.isArray(body.samples) || body.samples.length > sampleLimits.batch || body.samples.some((s: PreviewSample) => !s || typeof s.id !== "string" || !/^[\w-]{1,64}$/.test(s.id) || typeof s.spider !== "string" || s.spider.length > 200 || !s.item || typeof s.item !== "object" || Array.isArray(s.item))) return json({ error: "Invalid sample batch." }, 400);
    return json(acceptSamples(id!, body.samples));
  } catch { return json({ error: "Invalid sample batch." }, 400); }
  finally { reader.releaseLock(); }
}
