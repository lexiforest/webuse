import type { APIEvent } from "@solidjs/start/server";
import { createHash } from "node:crypto";
import { body, json, projectFiles, projectInput, queryInt } from "~/lib/server/http";
import { ensureOrchestrator } from "~/lib/server/orchestrator";
import { isThinkingLevel } from "~/lib/thinking";
import { store } from "~/lib/server/store";
import { WorkspaceConflict } from "~/lib/server/workspace";
import { recordTelemetry } from "~/lib/server/telemetry";
import { pageInfo, pageRequest } from "~/lib/pagination";

function failure(error: unknown) { return json({ error: error instanceof Error ? error.message : String(error) }, error instanceof WorkspaceConflict ? 409 : 400); }

export function GET(event: APIEvent) {
  ensureOrchestrator(); const id = queryInt(event, "id");
  try {
    const query = new URL(event.request.url).searchParams;
    if (!id) {
      if (!query.has("page") && !query.has("page_size")) return json({ projects: store.listProjects() });
      const pagination = pageInfo(pageRequest(query), store.countProjects());
      return json({ projects: store.listProjects(pagination.pageSize, (pagination.page - 1) * pagination.pageSize), pagination });
    }
    const editor = query.get("watch") === "1";
    const force = query.get("force") === "1";
    const project = store.getProject(id, editor ? { force } : undefined);
    if (!project) return json({ error: "Project not found." }, 404);
    if (!editor) return json({ project });
    // Include metadata so settings edits and project renames refresh too.
    const { files, omitted, ...metadata } = project;
    const version = createHash("sha256").update(JSON.stringify(metadata)).digest("hex");
    return !force && query.get("since") === version ? json({ unchanged: true, version }) : json({ project, version });
  } catch (error) { return failure(error); }
}
export async function POST(event: APIEvent) {
  ensureOrchestrator();
  const value = await body(event);
  if (value && "prompt" in value) {
    const prompt = typeof value.prompt === "string" ? value.prompt.trim() : "";
    if (!prompt || prompt.length > 32_000) return json({ error: "A prompt is required and must be under 32,000 characters." }, 400);
    const thinkingLevel = value.thinkingLevel === undefined ? "medium" : value.thinkingLevel;
    if (!isThinkingLevel(thinkingLevel)) return json({ error: "Thinking level must be off, low, medium, or high." }, 400);
    if (value.name !== undefined && (typeof value.name !== "string" || value.name.length > 120)) return json({ error: "Project name must be text under 120 characters." }, 400);
    try {
      const project = store.createHarnessProject(prompt, thinkingLevel, value.name as string | undefined);
      recordTelemetry("project_created", { workflow: "harness" });
      return json({ project, session: store.getOrCreateSession(project.id) }, 201);
    }
    catch (error) { return failure(error); }
  }
  const result = projectInput(value);
  if (!result.input) return json({ error: result.error }, 400);
  try {
    const project = store.createProject(result.input);
    recordTelemetry("project_created", { workflow: result.input.crawlCommand ? "custom_command" : "ui" });
    return json({ project, session: store.getOrCreateSession(project.id) }, 201);
  } catch (error) { return failure(error); }
}
export async function PUT(event: APIEvent) {
  ensureOrchestrator(); const id = queryInt(event, "id");
  if (!id) return json({ error: "A valid project id is required." }, 400);
  const result = projectInput(await body(event)); if (!result.input) return json({ error: result.error }, 400);
  try { const project = store.updateProject(id, result.input); return project ? json({ project }) : json({ error: "Project not found." }, 404); } catch (error) { return failure(error); }
}
export async function PATCH(event: APIEvent) {
  const id = queryInt(event, "id"), value = await body(event);
  if (!id || typeof value?.revision !== "string") return json({ error: "Project id and workspace revision are required." }, 400);
  try {
    const files = projectFiles(value.files);
    if (!files || !Array.isArray(value.files)) return json({ error: "Project files are invalid." }, 400);
    const project = store.saveWorkspace(id, files, value.revision);
    return project ? json({ project }) : json({ error: "Project not found." }, 404);
  } catch (error) { return failure(error); }
}
export function DELETE(event: APIEvent) {
  ensureOrchestrator(); const id = queryInt(event, "id"); if (!id) return json({ error: "A valid project id is required." }, 400);
  try { store.deleteProject(id); return json({ ok: true }); } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 409); }
}
