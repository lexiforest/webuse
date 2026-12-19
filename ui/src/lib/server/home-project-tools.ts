import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { ThinkingLevel } from "../../../shared/lib/thinking";
import { projectNameError } from "../../../shared/lib/project-name";
import { appendHomeMessage, defaultHomeThreadId } from "./home-threads";
import { store } from "./store";
import { recordTelemetry } from "./telemetry";

const schema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  prompt: Type.String({ minLength: 1, maxLength: 32_000 }),
}, { additionalProperties: false });

export function createHomeProjectTools(requestMessageId: number, thinkingLevel: ThinkingLevel, threadId = defaultHomeThreadId) {
  let created: { projectId: number; sessionId: number; href: string } | undefined;
  return [defineTool({
    name: "create_project", label: "Create project",
    description: "Create a new crawler project when the user asks, and open its first coding conversation. Supply a short project name and a self-contained prompt preserving the user's crawler requirements and relevant context. The prompt is queued for the project's coding agent; do not claim the crawler is already implemented. The UI opens that conversation automatically. Creates at most one project per home turn; repeated calls return the same project. For changes to an existing project, link to its conversation instead.",
    parameters: schema,
    async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (!Check(schema, args) || !args.prompt.trim()) throw new Error("A project name and a non-empty crawler prompt under 32,000 characters are required.");
      const nameError = projectNameError(args.name);
      if (nameError) throw new Error(nameError);
      if (!created) {
        const project = store.createHarnessProject(args.prompt.trim(), thinkingLevel, args.name, "home");
        const session = store.getOrCreateSession(project.id)!;
        created = { projectId: project.id, sessionId: session.id, href: `/projects/${project.id}/threads/${session.id}` };
        // Persist the handoff before the model continues, including if it fails or is stopped.
        appendHomeMessage(threadId, "assistant", `Created **${project.name.replace(/[\\*_\[\]`]/g, "\\$&")}**. [Continue in its project conversation](${created.href}).`, { projectCreated: { requestMessageId, projectId: project.id, sessionId: session.id } });
        recordTelemetry("project_created", { workflow: "harness" });
      }
      return { content: [{ type: "text", text: JSON.stringify(created) }], details: {} };
    },
  })];
}
