import { isMap, parseDocument } from "yaml";
import { validCron } from "./server/cron";

export type ProjectSettings = { cron: string; crawlCommand: string };
const keys = { cron: "cron", crawlCommand: "crawl_command" } as const;
export function projectDocument(source: string) {
  const doc = parseDocument(source);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) throw new Error("webuse.yaml must be a valid YAML mapping.");
  return doc;
}
export function projectSettings(source: string): ProjectSettings {
  const doc = projectDocument(source);
  const values = Object.fromEntries(Object.entries(keys).map(([key, field]) => {
    const value = doc.get(field) ?? "";
    if (typeof value !== "string") throw new Error(`webuse.yaml ${field} must be text.`);
    return [key, value.trim()];
  })) as ProjectSettings;
  if (values.cron && !validCron(values.cron)) throw new Error("Project cron must be a valid five-field cron expression (UTC).");
  if (values.crawlCommand.length > 16_000 || values.crawlCommand.includes("\0")) throw new Error("Crawl command must be text under 16,000 characters without null bytes.");
  return values;
}
export function patchProjectSettings(source: string, patch: Partial<ProjectSettings>) {
  const doc = projectDocument(source);
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(keys, key) || typeof value !== "string") throw new Error("Settings must contain only cron and crawlCommand strings.");
    doc.set(keys[key as keyof ProjectSettings], value.trim());
  }
  const output = doc.toString();
  projectSettings(output);
  return output;
}
