import { useI18n } from "../lib/i18n/context";
import { useTheme } from "./ThemeProvider";
import { themeColors } from "../lib/theme";
import { createEffect, createSignal, onSettled } from "solid-js";
import type { EChartsType } from "echarts/core";
import type { MetricSeries } from "../lib/monitoring";
import { metricColor, metricLabel, metricUnit, metricValue } from "../lib/metric-display";

export default function MetricChart(props: { series: MetricSeries[]; group: string; onRange: (start: number, end: number) => void }) {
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
      instance.group = props.group;
      ec.connect(props.group);
      instance.on("datazoom", (event: unknown) => {
        const data = event as { start?: number; end?: number; batch?: { start?: number; end?: number }[] };
        const zoom = data.batch?.[0] || data;
        const times = props.series.flatMap(series => series.values.map(([time]) => time));
        const first = times.reduce((a, b) => Math.min(a, b), Infinity); const last = times.reduce((a, b) => Math.max(a, b), -Infinity);
        if (last > first && zoom.start !== undefined && zoom.end !== undefined) {
          props.onRange((first + (last - first) * zoom.start / 100) / 1000, (first + (last - first) * zoom.end / 100) / 1000);
        }
      });
      observer = new ResizeObserver(() => instance?.resize());
      observer.observe(element);
      setChart(instance);
    }).catch(() => setError(t("Unable to load the chart. Reload to retry.")));
    return () => { disposed = true; observer?.disconnect(); instance?.dispose(); };
  });
  createEffect(() => {
    mode();
    const series = props.series;
    return { instance: chart(), series, names: series.map(item => label(metricLabel(item.name))) };
  }, ({ instance, series, names }) => {
    if (!instance) return;
    const colors = themeColors(element);
    const zoom = (instance.getOption()?.dataZoom as { start?: number; end?: number }[] | undefined)?.[0];
    instance.setOption({
      animation: false, backgroundColor: "transparent", aria: { enabled: true },
      textStyle: { color: colors.muted, fontFamily: "inherit" },
      tooltip: { backgroundColor: colors.card, borderColor: colors.border, textStyle: { color: colors.foreground }, trigger: "axis", renderMode: "richText", axisPointer: { type: "line" }, valueFormatter: (value: number) => `${metricValue(value, series[0]?.unit || "")} ${metricUnit(series[0]?.unit || "")}` },
      legend: { type: "scroll", textStyle: { color: colors.foreground }, top: 0 },
      grid: { left: 60, right: 15, top: 50, bottom: 65 },
      xAxis: { type: "time", axisLabel: { color: colors.muted }, axisLine: { lineStyle: { color: colors.border } } },
      yAxis: { type: "value", min: 0, name: metricUnit(series[0]?.unit || ""), axisLabel: { color: colors.muted, formatter: (value: number) => metricValue(value, series[0]?.unit || "") }, splitLine: { lineStyle: { color: colors.secondary } } },
      dataZoom: [{ type: "slider", bottom: 5, height: 20, start: zoom?.start ?? 0, end: zoom?.end ?? 100, borderColor: colors.border, backgroundColor: colors.card, fillerColor: colors.selection, dataBackground: { lineStyle: { color: colors.muted }, areaStyle: { color: colors.secondary } }, selectedDataBackground: { lineStyle: { color: colors.primary }, areaStyle: { color: colors.selection } }, handleStyle: { color: colors.primary, borderColor: colors.border }, moveHandleStyle: { color: colors.muted }, brushSelect: false, realtime: false, textStyle: { color: colors.muted } }],
      series: series.map((item, i) => ({ name: names[i], type: "line", showSymbol: false, connectNulls: false, itemStyle: { color: metricColor(item.name, colors) }, data: item.values })),
    }, { notMerge: true, silent: true });
  });
  return <div><div ref={element} class="h-64 w-full" role="img" aria-label={t("Time series: {{names}}", { names: props.series.map(item => label(metricLabel(item.name))).join(", ") })} /><span class="text-sm text-destructive">{error()}</span></div>;
}
