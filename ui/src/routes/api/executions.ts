import type { APIEvent } from "@solidjs/start/server";
import { body, json, queryInt } from "~/lib/server/http";
import { cancelExecution, pauseExecution, resumeExecution, ensureOrchestrator } from "~/lib/server/orchestrator";
import { store } from "~/lib/server/store";
import { pageInfo, pageRequest } from "~/lib/pagination";

export function GET(event: APIEvent) {
  ensureOrchestrator(); const id = queryInt(event, "id");
  if (id) { const execution = store.getJob(id); return execution ? json({ execution }) : json({ error: "Execution not found." }, 404); }
  const query = new URL(event.request.url).searchParams, projectId = queryInt(event, "project_id");
  try {
    if (!query.has("page") && !query.has("page_size")) return json({ executions: store.listJobs(projectId) });
    const pagination = pageInfo(pageRequest(query), store.countJobs(projectId));
    return json({ executions: store.listJobs(projectId, pagination.pageSize, (pagination.page - 1) * pagination.pageSize), pagination });
  } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 400); }
}
export async function POST(event: APIEvent) {
  ensureOrchestrator(); const value = await body(event); const projectId = Number(value?.projectId);
  if (!Number.isInteger(projectId) || projectId < 1) return json({ error: "A valid projectId is required." }, 400);
  try {
    const execution = store.createJob(projectId); if (!execution) return json({ error: "Project not found." }, 404);
    ensureOrchestrator(); return json({ execution }, 201);
  } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 409); }
}
export function DELETE(event: APIEvent) {
  ensureOrchestrator(); const id = queryInt(event, "id"); if (!id) return json({ error: "A valid execution id is required." }, 400);
  return cancelExecution(id) ? json({ ok: true }) : json({ error: "Execution is not queued, running, or paused." }, 409);
}

export async function PATCH(event: APIEvent) {
  ensureOrchestrator(); const id = queryInt(event, "id");
  if (!id) return json({ error: "A valid execution id is required." }, 400);
  const value = await body(event);
  if (value?.action !== "pause" && value?.action !== "resume") return json({ error: "Action must be pause or resume." }, 400);
  try {
    const changed = value.action === "pause" ? await pauseExecution(id) : await resumeExecution(id);
    return changed ? json({ execution: store.getJob(id) }) : json({ error: "Execution cannot perform this action in its current state." }, 409);
  } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 409); }
}
