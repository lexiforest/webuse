import type { APIEvent } from "@solidjs/start/server";
import { json, queryInt } from "~/lib/server/http";
import { store } from "~/lib/server/store";
import { executionDataDirectory, listExecutionFiles, downloadExecutionFile } from "~/lib/server/execution-files";

export function GET(event: APIEvent) {
  const id = queryInt(event, "execution_id"), job = id ? store.getJob(id) : undefined;
  if (!job) return json({ error: "Execution not found." }, 404);
  try {
    const project = store.getProject(job.projectId)!;
    const root = executionDataDirectory(project.workspacePath, job.id);
    const path = new URL(event.request.url).searchParams.get("path");
    if (path !== null) return downloadExecutionFile(root, path, event.request.signal);
    return json({ ...listExecutionFiles(root), growing: ["running", "pausing"].includes(job.status) });
  } catch (error) { return json({ error: (error as Error).message }, (error as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 400); }
}
