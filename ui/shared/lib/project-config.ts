import { parse } from "yaml";
import type { PythonAnalysis, PythonClass } from "./python-analysis";

type File = { path: string; content: string };
type VisualSpider = { name: string; config: Record<string, unknown>; source?: string; python?: File; analysis?: PythonClass };
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function visualSpiders(project: Record<string, unknown>, files: File[], analysis: PythonAnalysis = {}) {
  const spiders: VisualSpider[] = [];
  const notes: string[] = [];
  const lookup = (path: string) => files.find(file => file.path === path.replace(/^\.\//, ""));
  for (const [name, entry] of Object.entries(record(project.spiders))) {
    const config = record(entry);
    const target = typeof entry === "string" ? entry : config.config || config.path || config.module;
    if (!target) { spiders.push({ name, config }); continue; }
    if (typeof target !== "string") continue;
    const [modulePath, className] = target.split(":");
    let path = modulePath;
    let source = lookup(path);
    let python: File | undefined;
    let parsedClass: PythonClass | undefined;
    if (!source && !/\.(py|ya?ml)$/.test(path)) {
      path = path.split(":")[0].replace(/\./g, "/") + ".py";
      source = lookup(path);
    }
    if (path.endsWith(".py") && source) {
      python = source;
      const parsed = analysis[source.path];
      if (parsed?.error) notes.push(`${name}: ${parsed.error}`);
      const candidates = parsed?.classes ?? [];
      parsedClass = className ? candidates.find(value => value.name === className) : candidates.length === 1 ? candidates[0] : undefined;
      if (candidates.length > 1 && !className) notes.push(`${name}: multiple spider classes; register module:Class to select one.`);
      const reference = parsedClass?.configPath;
      if (!reference) { spiders.push({ name, config: {}, python, analysis: parsedClass }); continue; }
      path = reference;
      source = lookup(path);
    }
    if (!source) {
      notes.push(`${name}: ${path} is not available in the editor.`);
      if (python) spiders.push({ name, config: {}, python, analysis: parsedClass });
      continue;
    }
    if (!/\.ya?ml$/.test(path)) { notes.push(`${name}: ${path} cannot be visualized as YAML.`); continue; }
    try { spiders.push({ name, config: record(parse(source.content)), source: path, python, analysis: parsedClass }); }
    catch {
      notes.push(`${name}: invalid YAML in ${path}.`);
      if (python) spiders.push({ name, config: {}, python, analysis: parsedClass });
    }
  }
  return { spiders, notes };
}
