const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function metricLabel(name: string) {
  return name.replace(/^Responses · status=(\d+)$/, "HTTP $1");
}

export function metricColor(name: string) {
  const status = name.match(/(?:status=|HTTP )(\d{3})/)?.[1];
  if (status) return Number(status) >= 500 ? "#fb7185" : Number(status) >= 400 ? "#fb923c" : Number(status) >= 300 ? "#a78bfa" : "#34d399";
  if (/error|fail/i.test(name)) return "#fb7185";
  if (/drop/i.test(name)) return "#fbbf24";
  if (/processed|succeed/i.test(name)) return "#34d399";
  if (/p95|pipeline.*duration/i.test(name)) return "#fb923c";
  if (/latency|duration|rss/i.test(name)) return "#a78bfa";
  return "#38bdf8";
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
