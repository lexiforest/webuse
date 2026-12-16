import { parse } from "yaml";
import type { PythonAnalysis } from "./python-analysis";
import { visualSpiders } from "./project-config";

export type VisualNodeKind = "start" | "follow" | "extract" | "item" | "database" | "pipeline" | "route" | "python" | "note";
export type VisualNode = { id: string; label: string; detail?: string; docstring?: string; items?: string[]; seedUrls?: string[]; kind: VisualNodeKind };
export type VisualGraph = {
  nodes: VisualNode[];
  edges: { from: string; to: string; label?: string }[];
  notes: string[];
};
type ProjectFile = { path: string; content: string };
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null ? [] : [value];
const text = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value) : "";
const strings = (value: unknown) => list(value).map(text).filter(Boolean);

function displaySeedUrl(url: string) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/** A source diagram, never an execution trace. No project code is evaluated. */
export function projectGraph(files: ProjectFile[], analysis: PythonAnalysis = {}): VisualGraph {
  const graph: VisualGraph = { nodes: [], edges: [], notes: [] };
  const project = files.find(file => /^webuse\.ya?ml$/.test(file.path));
  let spiders: ReturnType<typeof visualSpiders>["spiders"];
  if (project) {
    try {
      const resolved = visualSpiders(record(parse(project.content)), files, analysis);
      spiders = resolved.spiders;
      graph.notes.push(...resolved.notes);
    } catch (error) {
      graph.notes.push(`${project.path}: ${error instanceof Error ? error.message : "Invalid YAML"}`);
      spiders = [];
    }
  } else {
    spiders = files.filter(file => file.path.startsWith("spiders/") && file.path.endsWith(".py") && !file.path.endsWith("/__init__.py"))
      .flatMap(python => (analysis[python.path]?.classes ?? []).map(parsed => ({ name: parsed.name, config: {}, python, analysis: parsed })));
  }

  spiders.forEach((spider, index) => {
    const { config, python } = spider;
    // Numeric namespaces keep similarly named spiders/pages from colliding in Mermaid.
    const prefix = `spider${index}`;
    const add = (key: string, label: string, detail: string, kind: VisualNodeKind, docstring?: string | null, items?: string[]) => {
      const id = `${prefix}-${key}`;
      if (!graph.nodes.some(node => node.id === id)) graph.nodes.push({ id, label, detail, kind, docstring: docstring || undefined, items });
      return id;
    };
    const edge = (from: string, to: string, label?: string) => graph.edges.push({ from, to, label });
    const pages = record(config.pages);
    const pageIds = new Map<string, string>();
    const pageNode = (name: string) => {
      let id = pageIds.get(name);
      if (!id) {
        const page = record(pages[name]);
        const patterns = strings(page.url_patterns).join(", ");
        const excluded = strings(page.exclude_patterns).join(", ");
        id = add(`page${pageIds.size}`, `Page: ${name}`, [patterns && `URL: ${patterns}`, excluded && `exclude: ${excluded}`].filter(Boolean).join("; ") || spider.name, "route");
        pageIds.set(name, id);
      }
      return id;
    };
    Object.keys(pages).forEach(pageNode);
    if (spider.source) graph.notes.push(`${spider.name}: configuration from ${spider.source}.`);
    for (const key of ["allowed_domains", "max_depth", "max_requests"]) {
      if (config[key] !== undefined) graph.notes.push(`${spider.name}.${key}: ${strings(config[key]).join(", ")}`);
    }

    const startUrls = spider.analysis?.startUrls.length ? spider.analysis.startUrls : strings(config.start_urls);
    const start = `${prefix}-start`;
    graph.nodes.push({ id: start, label: `Start: ${spider.name}`, kind: "start", seedUrls: startUrls.map(displaySeedUrl), detail: startUrls.length ? undefined : "Spider.start()" });
    const pageEntries = Object.entries(pages);
    const handlers = spider.analysis?.handlers ?? [];
    const pythonHandler = !pageEntries.length && !handlers.length && python ? add("handler", "Python handler", python.path, "python") : undefined;
    if (python) graph.notes.push(`${spider.name}: ${spider.analysis ? "AST shows possible source paths; conditions, helper functions and runtime overrides are not evaluated" : "Python analysis unavailable"} (${python.path}).`);
    if (pythonHandler) edge(start, pythonHandler);
    if (!pageEntries.length && !pythonHandler && !handlers.length) {
      edge(start, add("unconfigured", "No page rules", "Configure extraction in the spider YAML", "note"));
    }
    // Show possible entry pages, without trying to run Python URL regexes in JS.
    pageEntries.filter(([name, value]) => name === "default" || name === "*" || strings(record(value).url_patterns).length > 0)
      .forEach(([name]) => edge(start, pageNode(name)));

    const itemFlows = new Map<string, { name: string; model?: string; sources: Set<string> }>();
    const addItemFlow = (source: string, name: string, model?: string) => {
      const key = model || name;
      const flow = itemFlows.get(key) ?? { name: model?.split(".").at(-1) || name, model, sources: new Set<string>() };
      flow.sources.add(source);
      itemFlows.set(key, flow);
    };
    Object.entries(pages).forEach(([name, rawPage], pageIndex) => {
      const page = record(rawPage);
      const source = pageNode(name);
      list(page.follow).forEach(rawRule => {
        const rule = typeof rawRule === "string" ? { css: rawRule } : record(rawRule);
        const selector = rule.css ? `css: ${text(rule.css)}` : rule.llm ? `llm: ${text(rule.llm)}` : "follow rule";
        graph.notes.push(`${spider.name}.${name}: follow ${selector}${rule.page_type ? ` → ${text(rule.page_type)}` : "; destination determined by URL rules"}.`);
        if (rule.page_type) edge(source, pageNode(text(rule.page_type)), "follow");
      });
      Object.entries(record(page.extract)).forEach(([itemName, rawSpec], itemIndex) => {
        const spec = record(rawSpec);
        const llm = text(spec.llm_extract);
        graph.notes.push(`${spider.name}.${name}.${itemName}: ${llm ? `LLM extract: ${llm}` : `extract from ${text(spec.item_css) || "document"}`}.`);
        const fields = Object.keys(record(spec.fields));
        const schema = record(spec.schema);
        const schemaFields = Object.keys(record(schema.properties));
        const item = add(`item${pageIndex}-${itemIndex}`, `Item: ${itemName}`, (fields.length ? fields : schemaFields.length ? schemaFields : Object.keys(schema)).join(", ") || "configured schema", "item");
        edge(source, item, llm ? "LLM extract" : "extract");
        addItemFlow(item, itemName, typeof spec.item_model === "string" ? spec.item_model : undefined);
      });
    });

    // One card per handler, with its outputs inside. No helper/call plumbing cards.
    const handlerIds = new Map(handlers.map((handler, i) => [handler.name,
      add(`handler${i}`, handler.name, handler.items.length ? "" : "Page handler", "python", handler.docstring, handler.items)
    ]));
    const routeHandler = (page: string) => handlerIds.get(spider.analysis?.routes[page] ?? (page === "default" ? "parse" : `parse_${page}`));
    if (handlerIds.has("parse") && !pageEntries.length) edge(start, handlerIds.get("parse")!);
    for (const [page, id] of pageIds) {
      const destination = routeHandler(page);
      if (destination) edge(id, destination);
    }
    handlers.forEach((handler, handlerIndex) => {
      const id = handlerIds.get(handler.name)!;
      handler.calls.forEach((name, callIndex) => {
        const destination = handlerIds.get(name);
        if (destination) edge(id, destination);
        else if (name.startsWith("parse") || Object.values(spider.analysis?.routes ?? {}).includes(name)) {
          edge(id, add(`unresolved${handlerIndex}-${callIndex}`, name, "Unresolved implementation", "note"));
        } else graph.notes.push(`${spider.name}.${handler.name}: helper ${name} is not expanded.`);
      });
      handler.unresolved?.forEach((label, i) => {
        edge(id, add(`dynamic${handlerIndex}-${i}`, label, "Unresolved implementation", "note"));
      });
      handler.requests.forEach(page => {
        const destination = routeHandler(page) ?? pageNode(page);
        if (destination === id) graph.notes.push(`${spider.name}.${handler.name}: requests more ${page} pages (pagination).`);
        else edge(id, destination, "follow");
      });
      handler.items.forEach(item => addItemFlow(id, item, handler.itemTypes?.[item]));
    });
    if (pythonHandler) {
      const items = add("pythonItems", "Items", "Defined by Python", "item");
      edge(pythonHandler, items);
      addItemFlow(items, "Unknown item");
    }
    list(config.pipelines).forEach((rawPipeline, i) => {
      const pipeline = record(rawPipeline);
      const label = text(pipeline.class) || text(pipeline.type) || text(rawPipeline) || "custom";
      const selection = pipeline.items === undefined ? undefined : strings(pipeline.items);
      const matching = [...itemFlows.values()].filter(flow => !selection || !flow.model || selection.some(name => name === flow.model || name === flow.model!.split(".").at(-1)));
      const unknown = matching.some(flow => !flow.model);
      const items = [...new Set(matching.flatMap(flow => selection && !flow.model ? selection : [flow.name]))].sort();
      const detail = [text(pipeline.path),
        selection && (unknown || !itemFlows.size) ? "Matching sources determined at runtime" :
        selection && !matching.length ? "No matching source items" :
        !items.length ? "Source items: determined at runtime" : "",
      ].filter(Boolean).join(" · ");
      const id = add(`pipeline${i}`, `Pipeline: ${label}`, detail, "pipeline", undefined, items.length ? items : !itemFlows.size ? selection ?? [] : []);
      matching.forEach(flow => {
        flow.sources.forEach(from => edge(from, id, "items"));
        // Unselected items bypass this stage. Unknown models may take either path.
        if (!selection || flow.model) flow.sources.clear();
        flow.sources.add(id);
      });
    });
  });
  if (!graph.nodes.length) graph.nodes.push({ id: "empty", label: "No workflow detected", detail: "Check registered spider files", kind: "note" });
  graph.edges = graph.edges.filter((edge, i, all) => all.findIndex(other => other.from === edge.from && other.to === edge.to && other.label === edge.label) === i);
  return graph;
}
