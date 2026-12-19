import type { ThemeColors } from "./theme";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function metricLabel(name: string) {
  return name.replace(/^Responses · status=(\d+)$/, "HTTP $1");
}

export function metricColor(name: string, colors: ThemeColors) {
  const status = name.match(/(?:status=|HTTP )(\d{3})/)?.[1];
  if (status) return Number(status) >= 500 ? colors.destructive : Number(status) >= 400 ? colors.warning : Number(status) >= 300 ? colors.info : colors.success;
  if (/error|fail/i.test(name)) return colors.destructive;
  if (/drop/i.test(name)) return colors.warning;
  if (/processed|succeed/i.test(name)) return colors.success;
  if (/p95|pipeline.*duration/i.test(name)) return colors.warning;
  if (/latency|duration|rss/i.test(name)) return colors.info;
  return colors.primary;
}

export function metricUnit(unit: string) {
  return ({ s: "ms", bytes: "MiB", "bytes/s": "KiB/s", "/s": "per second" } as Record<string, string>)[unit] ?? unit;
}

export function metricValue(value: number | null, unit: string) {
  if (value === null || !Number.isFinite(value)) return "—";
  const scaled = unit === "s" ? value * 1000 : unit === "bytes" ? value / 1048576 : unit === "bytes/s" ? value / 1024 : value;
  if (scaled !== 0 && Math.abs(scaled) < 0.01) return scaled.toLocaleString(undefined, { maximumSignificantDigits: 2 });
  return number.format(scaled);
}
