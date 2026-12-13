import type { APIEvent } from "@solidjs/start/server";
import { body, json } from "~/lib/server/http";
import { conversionPrompt } from "~/lib/scrapy-conversion";
import { projectFolderName } from "~/lib/project-name";
import { store } from "~/lib/server/store";
import { conversionDestination, inspectConversionSource, workspaceDisplayPath, WorkspaceConflict } from "~/lib/server/workspace";

export async function POST(event: APIEvent) {
  const value = await body(event);
  if (!value || typeof value.sourceDirectory !== "string" || typeof value.name !== "string") return json({ error: "Source directory and project name are required." }, 400);
  if (value.action !== "preview" && value.action !== "convert") return json({ error: "Action must be preview or convert." }, 400);
  if (value.action === "convert" && (typeof value.revision !== "string" || (value.behavior !== "preserve" && value.behavior !== "adapt"))) return json({ error: "Review the source and choose whether behavior must be preserved or may be adapted." }, 400);
  try {
    const name = value.name.trim();
    const snapshot = inspectConversionSource(value.sourceDirectory.trim());
    const destination = conversionDestination(projectFolderName(name), snapshot.directory);
    if (value.action === "preview") return json({
      sourceDirectory: snapshot.directory, destination: workspaceDisplayPath(destination), revision: snapshot.revision,
      fileCount: snapshot.manifest.length, bytes: snapshot.manifest.reduce((total, file) => total + file.size, 0),
      files: snapshot.manifest.map(file => file.path), excluded: snapshot.excluded,
      hasScrapyConfig: snapshot.manifest.some(file => file.path === "scrapy.cfg"),
    });
    const project = store.createProject({ name, files: [] }, { directory: snapshot.directory, revision: value.revision as string });
    const session = store.getOrCreateSession(project.id)!;
    const prompt = conversionPrompt(value.behavior as "preserve" | "adapt");
    store.appendMessage(session.id, "user", prompt, { pending: true, origin: "conversion" });
    return json({ project, session }, 201);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, error instanceof WorkspaceConflict ? 409 : 400);
  }
}
