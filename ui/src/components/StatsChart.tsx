import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { EChartsType } from "echarts/core";
import type { StatsSnapshot } from "~/lib/stats-data";

export default function StatsChart(props: { buckets: StatsSnapshot["buckets"]; kind: "outcomes" | "records"; bucketMs: number }) {
  let element!: HTMLDivElement;
  const [chart, setChart] = createSignal<EChartsType>();
  const [error, setError] = createSignal("");
  onMount(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    let instance: EChartsType | undefined;
    void import("~/lib/charts").then(ec => {
      if (disposed) return;
      instance = ec.init(element, undefined, { renderer: "canvas" });
      observer = new ResizeObserver(() => instance?.resize()); observer.observe(element);
      setChart(instance);
    }).catch(() => setError("Chart unavailable. The values are available in View chart data below."));
    onCleanup(() => { disposed = true; observer?.disconnect(); instance?.dispose(); });
  });
  createEffect(() => {
    const buckets = props.buckets;
    const fields = props.kind === "outcomes" ? ["succeeded", "failed", "cancelled"] as const : ["records"] as const;
    chart()?.setOption({
      useUTC: true, animation: false, backgroundColor: "transparent", aria: { enabled: true, label: { description: `${props.kind === "outcomes" ? "Completed executions by outcome" : "Items processed"}, in ${props.bucketMs === 3600000 ? "hourly" : "daily"} UTC buckets. Exact values are available in View chart data below.` } },
      color: props.kind === "outcomes" ? ["#34d399", "#fb7185", "#94a3b8"] : ["#38bdf8"],
      textStyle: { color: "#9ca3af", fontFamily: "inherit" },
      tooltip: { trigger: "axis", renderMode: "richText", axisPointer: { type: "shadow" } },
      legend: { top: 0, textStyle: { color: "#cbd5e1" } },
      grid: { left: 55, right: 15, top: 45, bottom: 45 },
      xAxis: { type: "time", min: buckets[0]?.at, max: buckets.at(-1)?.at, axisLine: { lineStyle: { color: "#374151" } },
        axisLabel: { hideOverlap: true, formatter: (value: number) => new Date(value).toISOString().slice(props.bucketMs < 86400000 ? 11 : 5, props.bucketMs < 86400000 ? 16 : 10) } },
      yAxis: { type: "value", min: 0, minInterval: 1, splitLine: { lineStyle: { color: "#1f2937" } } },
      series: fields.map(field => ({ name: field === "records" ? "Processed" : field[0].toUpperCase() + field.slice(1), type: "bar", stack: "total", barMaxWidth: 28, data: buckets.map(bucket => [bucket.at, bucket[field]]) })),
    }, { notMerge: true });
  });
  return <div><div ref={element} class="h-64 w-full" role="img" aria-label={props.kind === "outcomes" ? "Completed executions by outcome over time, UTC" : "Items processed over time, UTC"} /><p role="status" class="text-sm text-amber-300">{error()}</p></div>;
}
