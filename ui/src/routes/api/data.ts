import type { APIEvent } from "@solidjs/start/server";
import { json, queryInt } from "~/lib/server/http";
import { ensureOrchestrator } from "~/lib/server/orchestrator";
import { store } from "~/lib/server/store";
import { pageInfo, pageRequest } from "~/lib/pagination";
export function GET(event: APIEvent) {
  ensureOrchestrator();
  const executionId = queryInt(event, "execution_id");
  if (new URL(event.request.url).searchParams.get("format") === "jsonl") {
    if (!executionId || !store.getJob(executionId)) return json({ error: "Execution not found." }, 404);
    const items = store.listDataItems(executionId);
    return new Response(items.map(row => JSON.stringify(row.item) + "\n").join(""), {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": `attachment; filename="execution-${executionId}.jsonl"`,
        "cache-control": "no-store",
      },
    });
  }
  try {
    const pagination = pageInfo(pageRequest(new URL(event.request.url).searchParams, "", 20), store.countDataItems(executionId));
    return json({ dataItems: store.listDataItems(executionId, pagination.pageSize, (pagination.page - 1) * pagination.pageSize), pagination });
  } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 400); }
}
