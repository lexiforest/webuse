import type { APIEvent } from "@solidjs/start/server";
import { json, queryInt } from "~/lib/server/http";
import { store } from "~/lib/server/store";
import { readWorkspaceFile } from "~/lib/server/workspace";

export function GET(event: APIEvent) {
  const id = queryInt(event, "id");
  const query = new URL(event.request.url).searchParams;
  if (!id || !query.get("path")) return json({ error: "Project and file path are required." }, 400);
  try {
    const project = store.getProject(id);
    if (!project) return json({ error: "Project not found." }, 404);
    if (query.get("revision") !== project.revision) return json({ error: "File changed on disk. Reload files to view the current version." }, 409);
    return json(readWorkspaceFile(project.workspacePath, query.get("path")!, Number(query.get("offset") ?? 0)));
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Could not read file." }, 400);
  }
}
