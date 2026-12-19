import { useI18n } from "../lib/i18n/context";
import { useTheme } from "./ThemeProvider";
import { themeColors } from "../lib/theme";
import { createEffect, createSignal, onSettled } from "solid-js";
import type { EChartsType } from "echarts/core";
import type { StatsSnapshot } from "../lib/stats-data";

export default function StatsChart(props: { buckets: StatsSnapshot["buckets"]; kind: "outcomes" | "records"; bucketMs: number }) {
  const { t, label } = useI18n();
  const { mode } = useTheme();
  let element!: HTMLDivElement;
  const [chart, setChart] = createSignal<EChartsType>();
  const [error, setError] = createSignal("");
  onSettled(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    let instance: EChartsType | undefined;
    void import("../lib/charts").then(ec => {
      if (disposed) return;
      instance = ec.init(element, undefined, { renderer: "canvas" });
      observer = new ResizeObserver(() => instance?.resize()); observer.observe(element);
      setChart(instance);
    }).catch(() => setError(t("Chart unavailable. The values are available in View chart data below.")));
    return () => { disposed = true; observer?.disconnect(); instance?.dispose(); };
  });
  createEffect(() => {
    mode();
    const kind = props.kind;
    const fields = kind === "outcomes" ? ["succeeded", "failed", "cancelled"] as const : ["records"] as const;
    return {
      instance: chart(), buckets: props.buckets, kind, bucketMs: props.bucketMs,
      names: fields.map(field => ({ field, name: field === "records" ? t("Processed") : label(field[0].toUpperCase() + field.slice(1)) })),
      description: (kind === "outcomes" ? t("Completed executions by outcome") : t("Items processed")) + ". " + t("Chart data uses UTC buckets. Exact values are available in View chart data below."),
    };
  }, ({ instance, buckets, kind, bucketMs, names, description }) => {
    if (!instance) return;
    const colors = themeColors(element);
    instance.setOption({
      useUTC: true, animation: false, backgroundColor: "transparent", aria: { enabled: true, label: { description } },
      color: kind === "outcomes" ? [colors.success, colors.destructive, colors.muted] : [colors.primary],
      textStyle: { color: colors.muted, fontFamily: "inherit" },
      tooltip: { backgroundColor: colors.card, borderColor: colors.border, textStyle: { color: colors.foreground }, trigger: "axis", renderMode: "richText", axisPointer: { type: "shadow" } },
      legend: { top: 0, textStyle: { color: colors.foreground } },
      grid: { left: 55, right: 15, top: 45, bottom: 45 },
      xAxis: { type: "time", min: buckets[0]?.at, max: buckets.at(-1)?.at, axisLine: { lineStyle: { color: colors.border } },
        axisLabel: { color: colors.muted, hideOverlap: true, formatter: (value: number) => new Date(value).toISOString().slice(bucketMs < 86400000 ? 11 : 5, bucketMs < 86400000 ? 16 : 10) } },
      yAxis: { type: "value", min: 0, minInterval: 1, axisLabel: { color: colors.muted }, splitLine: { lineStyle: { color: colors.secondary } } },
      series: names.map(({ field, name }) => ({ name, type: "bar", stack: "total", barMaxWidth: 28, data: buckets.map(bucket => [bucket.at, bucket[field]]) })),
    }, { notMerge: true });
  });
  return <div><div ref={element} class="h-64 w-full" role="img" aria-label={props.kind === "outcomes" ? t("Completed executions by outcome over time, UTC") : t("Items processed over time, UTC")} /><p role="status" class="text-sm text-warning">{error()}</p></div>;
}
