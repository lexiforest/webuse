import type { APIEvent } from "@solidjs/start/server";
import { json, queryInt } from "~/lib/server/http";
import { store } from "~/lib/server/store";
import { pageInfo, pageRequest } from "~/lib/pagination";
import { sampleLimits } from "~/lib/server/samples";

export function GET(event: APIEvent) {
  const executionId = queryInt(event, "execution_id");
  if (!executionId || !store.getJob(executionId)) return json({ error: "Execution not found." }, 404);
  const query = new URL(event.request.url).searchParams;
  if (query.has("format")) return json({ error: "Download original files from the Files section." }, 400);
  try {
    const pagination = pageInfo(pageRequest(query, "", 20), store.countSamples(executionId));
    return json({ samples: store.listSamples(executionId, pagination.pageSize, (pagination.page - 1) * pagination.pageSize), pagination, limits: sampleLimits });
  } catch (error) { return json({ error: (error as Error).message }, 400); }
}
