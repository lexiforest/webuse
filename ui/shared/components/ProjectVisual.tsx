import { useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";
import { useTheme } from "./ThemeProvider";
import { themeColors, type ThemeColors } from "../lib/theme";
import { Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from "solid-js";
import { Button } from "./ui/button";
import { FiMaximize, FiMinus, FiPlus } from "solid-icons/fi";
import type { PythonAnalysis } from "../lib/python-analysis";
import { projectGraph, type VisualGraph, type VisualNode, type VisualNodeKind } from "../lib/project-graph";

type ProjectFile = {
  path: string;
  content: string;
};

type ProjectVisualProps = {
  files: ProjectFile[];
};

const nodeIcons: Record<VisualNodeKind, string> = {
  start: "▶", follow: "↗", extract: "≡", item: "{}",
  database: "▤", pipeline: "⇢", route: "⑂", python: "›_", note: "!",
};

let mermaidRenderCounter = 0;
let mermaidPromise: Promise<typeof import("mermaid").default> | undefined;

function mermaidId(id: string) {
  return `n_${id.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

function htmlEscape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function quotedMermaid(value: string) {
  return JSON.stringify(
    value
      .split("<br/>")
      .map(part => htmlEscape(part))
      .join("<br/>")
      .replace(/\r?\n/g, "<br/>"),
  );
}

function nodeLabel(item: VisualNode) {
  const label = htmlEscape(item.label.replace(/\s+/g, " "));
  const detail = item.detail ? `<span class='workflow-node-detail'>${htmlEscape(item.detail.replace(/\s+/g, " "))}</span>` : "";
  const entries = item.seedUrls?.length ? item.seedUrls : item.items;
  const listTitle = item.seedUrls?.length ? "Seed URLs" : item.kind === "pipeline" ? "Source items" : "Items";
  const items = entries?.length
    ? `<span class='workflow-node-detail'>${listTitle}:</span><ul class='workflow-node-items'>${entries.map(name => `<li>${htmlEscape(name)}</li>`).join("")}</ul>`
    : "";
  return `<div class='workflow-card-label'><span class='workflow-node-icon'>${nodeIcons[item.kind]}</span><div class='workflow-node-copy'><span class='workflow-node-title'>${label}</span>${detail}${items}</div></div>`;
}

function edgeLabel(label: string | undefined) {
  if (!label) {
    return "---";
  }
  return `-- ${quotedMermaid(label)} ---`;
}

function mermaidDefinition(visual: VisualGraph, colors: ThemeColors) {
  const lines = ["flowchart LR"];

  for (const item of visual.nodes) {
    lines.push(
      `  ${mermaidId(item.id)}[${JSON.stringify(nodeLabel(item))}]`,
    );
  }

  for (const [index, edge] of visual.edges.entries()) {
    lines.push(`  ${mermaidId(edge.from)} ${edgeLabel(edge.label)} ${mermaidId(edge.to)}`);
    const destination = visual.nodes.find(node => node.id === edge.to);
    const color = edge.label === "follow" ? colors.primary
      : destination?.kind === "item" || destination?.kind === "pipeline" ? colors.success : undefined;
    if (color) lines.push(`  linkStyle ${index} stroke:${color}`);
  }

  return lines.join("\n");
}

async function loadMermaid() {
  mermaidPromise ??= import("mermaid").then(module => module.default);
  return mermaidPromise;
}

function configureMermaid(mermaid: typeof import("mermaid").default, colors: ThemeColors) {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    flowchart: {
      curve: "bumpX",
      htmlLabels: true,
      nodeSpacing: 36,
      rankSpacing: 80,
      padding: 0,
      wrappingWidth: 240,
      useMaxWidth: false,
    },
    themeVariables: {
      background: colors.background,
      fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      fontSize: "14px",
      lineColor: colors.border,
      primaryColor: colors.card,
      primaryBorderColor: colors.border,
      primaryTextColor: colors.foreground,
      edgeLabelBackground: colors.background,
    },
  });
}

function decorateGraph(svg: string, visual: VisualGraph) {
  // Mermaid's strict renderer returns sanitized SVG with HTML labels. Parse it
  // as HTML so entities and line breaks in labels keep their HTML semantics.
  const template = document.createElement("template");
  template.innerHTML = svg;
  const root = template.content.querySelector("svg")!;
  const [, , width, height] = root.getAttribute("viewBox")!.split(/\s+/).map(Number);
  type Point = { x: number; y: number };
  const ports = new Map<string, { from: Point; to: Point }>();
  for (const element of root.querySelectorAll("g.node")) {
    const item = visual.nodes.find(item => element.id.includes(`flowchart-${mermaidId(item.id)}-`));
    const rect = element.querySelector("rect");
    if (!item || !rect) continue;
    rect.setAttribute("rx", "6");
    const position = element.getAttribute("transform")?.match(/translate\(\s*([-\d.]+)[,\s]+([-\d.]+)\s*\)/);
    if (position) {
      const x = Number(position[1]), y = Number(position[2]);
      ports.set(item.id, { from: { x: x + Number(rect.getAttribute("width")) / 2, y }, to: { x: x - Number(rect.getAttribute("width")) / 2, y } });
    }
    const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
    title.textContent = item.docstring
      ? `${item.label}\n\n${item.docstring}`
      : [item.label, item.detail, ...(item.seedUrls ?? item.items ?? []).map(name => `• ${name}`)].filter(Boolean).join("\n");
    element.prepend(title);
    element.querySelector(".workflow-card-label")?.setAttribute("title", title.textContent);
    for (const side of ["from", "to"] as const) {
      if (!visual.edges.some(edge => edge[side] === item.id)) continue;
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("class", "workflow-port");
      dot.setAttribute("cx", String(Number(rect.getAttribute("x")) + (side === "from" ? Number(rect.getAttribute("width")) : 0)));
      dot.setAttribute("cy", String(Number(rect.getAttribute("y")) + Number(rect.getAttribute("height")) / 2));
      dot.setAttribute("r", "4.5");
      element.append(dot);
    }
  }
  // Keep Mermaid's routing waypoints, but attach links to the card's ports.
  // Its default rectangle intersection attaches branches to the top/bottom.
  for (const path of root.querySelectorAll("path.flowchart-link")) {
    const edge = visual.edges.find(edge => path.getAttribute("data-id")?.startsWith(`L_${mermaidId(edge.from)}_${mermaidId(edge.to)}_`));
    const encoded = path.getAttribute("data-points");
    if (!edge || !encoded) continue;
    const from = ports.get(edge.from)?.from, to = ports.get(edge.to)?.to;
    if (!from || !to) continue;
    const points: Point[] = JSON.parse(atob(encoded));
    points[0] = from;
    points[points.length - 1] = to;
    const segments = points.slice(1).map((point, index) => {
      const previous = points[index], middle = (previous.x + point.x) / 2;
      return `C${middle},${previous.y} ${middle},${point.y} ${point.x},${point.y}`;
    });
    path.setAttribute("d", `M${from.x},${from.y} ${segments.join(" ")}`);
  }
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  root.removeAttribute("style");
  return { svg: root.outerHTML, width, height };
}

export default function ProjectVisual(props: ProjectVisualProps) {
  const { client } = useWebuse();
  const { t } = useI18n();
  const { mode } = useTheme();
  const [mounted, setMounted] = createSignal(false);
  const [renderedSvg, setRenderedSvg] = createSignal("");
  const [renderError, setRenderError] = createSignal("");
  const [graphSize, setGraphSize] = createSignal({ width: 1, height: 1 });
  const [viewportSize, setViewportSize] = createSignal({ width: 1, height: 1 });
  const [manualZoom, setManualZoom] = createSignal<number | undefined>(1);
  const [dragging, setDragging] = createSignal(false);
  let viewport!: HTMLDivElement;
  let renderVersion = 0;
  let drag: { pointerId: number; x: number; y: number } | undefined;

  const startDrag = (event: PointerEvent) => {
    // Touch keeps native scrolling and pinch gestures.
    if (event.pointerType !== "mouse" || event.button !== 0 || !event.isPrimary) return;
    const bounds = viewport.getBoundingClientRect();
    if (event.clientX >= bounds.left + viewport.clientWidth || event.clientY >= bounds.top + viewport.clientHeight) return;
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    setDragging(true);
  };
  const moveDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    viewport.scrollBy(drag.x - event.clientX, drag.y - event.clientY);
    drag.x = event.clientX;
    drag.y = event.clientY;
  };
  const stopDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag = undefined;
    setDragging(false);
    if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
  };

  const [analysis, setAnalysis] = createSignal<PythonAnalysis>({});
  const [analysisError, setAnalysisError] = createSignal("");
  const [analyzing, setAnalyzing] = createSignal(false);
  createEffect(() => props.files.filter(file => file.path.endsWith(".py")), files => {
    const controller = new AbortController();
    setAnalysis({});
    setAnalysisError("");
    setAnalyzing(files.length > 0);
    const timer = setTimeout(async () => {
      if (!files.length) return;
      try {
        const response = await client.request("project-analysis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files }), signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Python analysis failed.");
        if (!controller.signal.aborted) setAnalysis(result.analysis);
      } catch (error) {
        if (!controller.signal.aborted) setAnalysisError(error instanceof Error ? error.message : "Python analysis failed.");
      } finally {
        if (!controller.signal.aborted) setAnalyzing(false);
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  });
  const visual = createMemo(() => {
    const result = projectGraph(props.files, analysis());
    if (analysisError()) result.notes.push(analysisError());
    return result;
  });

  const zoom = createMemo(() => manualZoom() ?? Math.min(1, Math.max(0.05,
    Math.min((viewportSize().width - 64) / graphSize().width, (viewportSize().height - 64) / graphSize().height))));
  const changeZoom = (delta: number) => setManualZoom(Math.max(0.2, Math.min(2, Math.round((zoom() + delta) * 100) / 100)));

  onSettled(() => {
    const observer = new ResizeObserver(() => setViewportSize({ width: viewport.clientWidth, height: viewport.clientHeight }));
    observer.observe(viewport);
    setMounted(true);
    return () => observer.disconnect();
  });
  onCleanup(() => { renderVersion++; });

  createEffect(() => {
    mode();
    return mounted() && !analyzing() ? { graph: visual() } : undefined;
  }, result => {
    if (!result) return;
    const data = result.graph;
    const colors = themeColors(viewport);
    const source = mermaidDefinition(data, colors);
    const renderId = `project-visual-${Date.now()}-${mermaidRenderCounter++}`;
    const currentRender = ++renderVersion;
    setRenderError("");

    void loadMermaid()
      .then(mermaid => {
        configureMermaid(mermaid, colors);
        return mermaid.render(renderId, source);
      })
      .then(result => {
        if (currentRender === renderVersion) {
          const decorated = decorateGraph(result.svg, data);
          setGraphSize({ width: decorated.width, height: decorated.height });
          setRenderedSvg(decorated.svg);
        }
      })
      .catch(error => {
        if (currentRender === renderVersion) {
          setRenderError(error instanceof Error ? error.message : "Unable to render workflow graph.");
        }
      });
  });

  return (
    <div class="project-visual">
      <div class="project-visual-canvas">
        <div class="project-visual-heading">
          <div>
            <h2>{t("Crawler workflow")}</h2>
            <Show when={analyzing()}><p role="status">{t("Analyzing Python source…")}</p></Show>
          </div>
          <Button type="button" variant="secondary" disabled title={t("LLM-generated workflow is not implemented yet")}>{t("LLM workflow · TODO")}</Button>
        </div>
        <div ref={viewport} class={["project-visual-viewport", { "is-dragging": dragging() }]} tabindex="0" role="region" aria-label={t("Crawler workflow canvas")}
          onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}>
          <Show when={!renderError()} fallback={<div class="project-visual-error" role="alert">{renderError()}</div>}>
            <Show when={renderedSvg()} fallback={<div class="project-visual-loading">{t("Rendering workflow...")}</div>}>
              <div class="project-visual-mermaid" role="img" aria-label={t("Project workflow graph")} style={{ width: `${graphSize().width * zoom()}px`, height: `${graphSize().height * zoom()}px` }} innerHTML={renderedSvg()} />
            </Show>
          </Show>
        </div>
        <div class="project-visual-controls" role="group" aria-label={t("Workflow zoom")}>
          <Button size="icon" variant="secondary" type="button" title={t("Fit workflow")} aria-label={t("Fit workflow")} onClick={() => { setManualZoom(undefined); viewport.scrollTo(0, 0); }}><FiMaximize /></Button>
          <Button size="icon" variant="secondary" type="button" title={t("Zoom out")} aria-label={t("Zoom out")} disabled={zoom() <= 0.2} onClick={() => changeZoom(-0.15)}><FiMinus /></Button>
          <output aria-live="polite">{Math.round(zoom() * 100)}%</output>
          <Button size="icon" variant="secondary" type="button" title={t("Zoom in")} aria-label={t("Zoom in")} disabled={zoom() >= 2} onClick={() => changeZoom(0.15)}><FiPlus /></Button>
        </div>
      </div>
    </div>
  );
}
