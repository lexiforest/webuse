import type { APIEvent } from "@solidjs/start/server";
import { body, json, projectFiles } from "~/lib/server/http";
import { analyzePython } from "~/lib/server/python-analysis";

export async function POST(event: APIEvent) {
  const value = await body(event);
  if (!Array.isArray(value?.files)) return json({ error: "Project files are required." }, 400);
  const files = projectFiles(value.files);
  if (!files || files.length > 500 || files.reduce((size, file) => size + file.content.length, 0) > 2_000_000) {
    return json({ error: "Project files are invalid or too large to analyze." }, 400);
  }
  try { return json({ analysis: await analyzePython(files.filter(file => file.path.endsWith(".py")), event.request.signal) }); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Analysis failed." }, 503); }
}
