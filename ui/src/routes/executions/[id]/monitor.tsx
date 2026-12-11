import { useI18n } from "~/lib/i18n/context";
import { A, useParams } from "@solidjs/router";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { For, Show, Suspense, createEffect, createMemo, createSignal, on, onMount } from "solid-js";
import { Button, buttonVariants } from "~/components/ui/button";
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "~/components/ui/select";
import ValidationBadge from "~/components/ValidationBadge";
import MetricChart from "~/components/MetricChart";
import { panels, defaultPanels, type PanelData, type PanelId, type MonitoringConnection } from "~/lib/monitoring";

type Execution = { id: number; projectId: number; project: string; status: string; duration: string; startedAt: string; startedAtMs: number; finishedAtMs: number | null; sampleCount: number; metadata: Record<string, unknown> };
type Overview = { execution: Execution; enabledPanels: PanelId[]; connection: MonitoringConnection };
function TimeSelect(props: { label: string; value: number; options: { value: number; label: string }[]; onChange: (value: number) => void }) {
  return <Select class="flex items-center gap-2" options={props.options} value={props.options.find(option => option.value === props.value)} optionValue="value" optionTextValue="label" onChange={option => option && props.onChange(option.value)} itemComponent={item => <SelectItem item={item.item}>{item.item.rawValue.label}</SelectItem>}>
    <SelectLabel class="text-xs text-muted-foreground">{props.label}</SelectLabel><SelectTrigger class="w-40"><SelectValue<{ label: string }>>{state => state.selectedOption().label}</SelectValue></SelectTrigger><SelectContent />
  </Select>;
}
async function read<T>(url: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(url, { signal, ...(body === undefined ? {} : { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (!response.ok) { const data = await response.json(); throw new Error(data.error || "Monitoring request failed."); }
  return response.json();
}

type PanelProps = { id: PanelId; execution: number; range: string; refresh: number; onRange: (start: number, end: number) => void; running: boolean; embedded?: boolean };
function panelQuery(props: { id: PanelId; execution: number; range: string; refresh: number; enabled?: boolean }) {
  return useQuery(() => ({
    queryKey: ["monitoring-panel", props.execution, props.id, props.range],
    queryFn: ({ signal }) => read<PanelData>(`/api/monitoring?execution_id=${props.execution}&panel=${props.id}${props.range}`, signal),
    enabled: props.enabled !== false,
    refetchInterval: () => props.refresh || false,
    placeholderData: (previous, query) => query?.queryKey[1] === props.execution && query?.queryKey[3] === props.range ? previous : undefined,
  }));
}

function ExecutionSummary(props: { execution: Execution; enabled: boolean; refresh: number }) {
  const { t, locale } = useI18n();
  const query = panelQuery({ get execution() { return props.execution.id; }, id: "progress", range: "", get refresh() { return props.refresh; }, get enabled() { return props.enabled; } });
  const value = (label: string) => query.data?.stats?.find(stat => stat.label === label)?.value ?? null;
  const cards = () => [
    { label: t("Requests completed"), value: value("Requests completed"), color: "text-primary" },
    { label: t("Items processed"), value: value("Items processed"), color: "text-success" },
    { label: t("Request errors"), value: value("Request errors"), color: Number(value("Request errors")) > 0 ? "text-destructive" : "text-foreground" },
    { label: t("Elapsed time"), value: props.execution.duration, color: "text-foreground" },
  ];
  return <section class="mb-6" aria-label={t("Execution summary")}>
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><h2 class="font-medium uppercase tracking-wider">{t("Execution totals")}</h2><span>{t("Whole execution · independent of chart range")}</span></div>
    <div class="grid grid-cols-2 gap-3 xl:grid-cols-4"><For each={cards()}>{card => <div class="min-w-0 rounded-xl border border-border bg-background/60 p-4 sm:p-5">
      <p class="text-xs text-muted-foreground sm:text-sm">{card.label}</p><p class={`mt-3 break-words text-2xl font-semibold tabular-nums sm:text-3xl ${card.color}`} title={card.value === null ? t("No recorded telemetry") : undefined}>{card.value === null ? "—" : typeof card.value === "number" ? card.value.toLocaleString(locale()) : card.value}</p>
    </div>}</For></div>
    <Show when={props.enabled}><div class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
      <Show when={value("Queued") !== null}><span>{t("Queued")} <strong class="ml-1 font-medium text-foreground">{value("Queued")?.toLocaleString(locale())}</strong></span></Show>
      <Show when={value("In flight") !== null}><span>{t("In flight")} <strong class="ml-1 font-medium text-foreground">{value("In flight")?.toLocaleString(locale())}</strong></span></Show>
      <Show when={value("Last activity")}><span>{t("Last activity")} {new Date(String(value("Last activity"))).toLocaleString(locale())}</span></Show>
      <Show when={value("Requests completed") === null}><span>{t("— means telemetry is unavailable.")}</span></Show>
      <Show when={query.isError || query.data?.warnings?.length}><span role="status" class="text-warning">{query.isError ? "Could not refresh totals." : query.data?.warnings?.join(" ")} <Button variant="secondary" onClick={() => void query.refetch()}>{t("Retry")}</Button></span></Show>
    </div></Show>
  </section>;
}

function Panel(props: PanelProps) {
  const { t, label, locale } = useI18n();
  const query = panelQuery(props);
  const groups = createMemo(() => [...new Set(query.data?.series.map(series => series.unit) || [])]);
  const observations = () => query.data?.series.flatMap(series => series.values.map(([, value]) => value)).filter(value => value !== null) || [];
  const chartPanel = () => ["throughput", "http", "extraction", "resources"].includes(props.id);
  return <section class={props.embedded ? "min-w-0 px-4 pb-4" : "min-w-0 rounded-xl border border-border bg-background/40 p-4 sm:p-5"} aria-label={label(panels.find(panel => panel.id === props.id)?.title ?? "")}>
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2"><Show when={!props.embedded}><h2 class="font-semibold text-foreground">{label(panels.find(panel => panel.id === props.id)?.title ?? "")}</h2></Show><span class="text-xs text-muted-foreground">{query.isFetching ? t("Updating…") : query.data ? t("Updated {{time}}", { time: new Date(query.dataUpdatedAt).toLocaleTimeString(locale()) }) : ""}</span></div>
    <Show when={query.isError}><p role="alert" class="mb-3 text-sm text-warning">{query.error?.message} <Button variant="secondary" onClick={() => void query.refetch()}>{t("Retry")}</Button></p></Show>
    <Suspense fallback={<p class="py-8 text-sm text-muted-foreground">{t("Loading panel…")}</p>}>
      <Show when={query.data}>{data => <>
        <Show when={data().stats?.length}><div class="mb-4 grid grid-cols-2 gap-4"><For each={data().stats}>{stat => <div><div class="text-xs text-muted-foreground">{label(stat.label)}</div><div class="mt-1 text-lg text-foreground">{stat.value === null ? "—" : typeof stat.value === "number" ? stat.value.toLocaleString(locale()) : stat.value}</div></div>}</For></div></Show>
        <Show when={!chartPanel() || observations().length} fallback={<div class="flex min-h-52 flex-col items-center justify-center rounded-lg border border-dashed border-border px-6 text-center"><p class="text-sm font-medium text-foreground">{data().warnings?.length ? t("Metrics unavailable") : props.running && !props.range ? t("Waiting for telemetry") : t("No telemetry in this interval")}</p><p class="mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">{props.running && !props.range ? t("Charts will appear when measurements arrive. Preview samples and output files are available in Data.") : t("Try a wider time range. This execution may not have recorded metrics, or its history may have expired.")}</p></div>}>
          <For each={groups()}>{unit => <MetricChart group={`execution-${props.execution}`} series={data().series.filter(series => series.unit === unit)} onRange={props.onRange} />}</For>
          <Show when={chartPanel() && observations().length && observations().every(value => value === 0)}><p class="mt-2 text-xs text-muted-foreground">{t("No activity in this interval. Recorded values are zero.")}</p></Show>
        </Show>
        <Show when={data().rows?.length}><div class="max-h-96 overflow-auto"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-background text-muted-foreground"><tr><For each={data().columns}>{column => <th class="p-2 font-medium">{label(column)}</th>}</For></tr></thead><tbody><For each={data().rows}>{row => <tr class="border-t border-border"><For each={row}>{cell => <td class="max-w-lg break-words p-2 align-top whitespace-pre-wrap">{cell ?? t("Unavailable")}</td>}</For></tr>}</For></tbody></table></div></Show>
        <Show when={!chartPanel() && data().message}><p class="mt-3 break-words text-xs text-muted-foreground">{data().message}</p></Show>
        <For each={data().warnings}>{warning => <p class="mt-2 text-xs text-warning">{warning}</p>}</For>
      </>}</Show>
    </Suspense>
  </section>;
}

function ExpandablePanel(props: PanelProps) {
  const { t, label } = useI18n();
  const [open, setOpen] = createSignal(false);
  return <details class="rounded-xl border border-border bg-background/40" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary class="cursor-pointer px-4 py-4 text-sm font-medium text-foreground">{label(panels.find(panel => panel.id === props.id)?.title ?? "")}<span class="ml-3 text-xs font-normal text-muted-foreground">{open() ? t("Click to collapse") : t("Click to inspect")}</span></summary>
    <Show when={open()}><Panel {...props} embedded /></Show>
  </details>;
}

export default function Monitoring() {
  const { t, label, locale } = useI18n();
  const params = useParams();
  const id = () => Number(params.id);
  const [ready, setReady] = createSignal(false);
  const [refresh, setRefresh] = createSignal(15000);
  const [period, setPeriod] = createSignal(0);
  const [selection, setSelection] = createSignal<[number, number]>();
  createEffect(on(id, () => setSelection(undefined)));
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");
  const client = useQueryClient();
  const overview = useQuery(() => ({ queryKey: ["monitoring", id()], queryFn: ({ signal }) => read<Overview>(`/api/monitoring?execution_id=${id()}`, signal), enabled: ready() && Number.isSafeInteger(id()) && id() > 0, refetchInterval: query => query.state.data?.execution.finishedAtMs && Date.now() > query.state.data.execution.finishedAtMs + 15000 ? false : refresh() || false }));
  const running = () => ["running", "pausing"].includes(overview.data?.execution.status || "");
  const panelRefresh = () => overview.data?.execution.finishedAtMs && Date.now() > overview.data.execution.finishedAtMs + 15000 ? 0 : refresh();
  const charts = () => panels.filter(panel => ["throughput", "http", "extraction", "resources"].includes(panel.id) && overview.data?.enabledPanels.includes(panel.id));
  const details = () => panels.filter(panel => ["quality", "errors", "insights", "llm"].includes(panel.id) && overview.data?.enabledPanels.includes(panel.id));
  onMount(() => setReady(true));
  const range = createMemo(() => {
    const job = overview.data?.execution;
    if (!job) return "";
    const chosen = selection();
    if (chosen) return `&start=${chosen[0]}&end=${chosen[1]}`;
    if (!period()) return "";
    const end = Math.min(Date.now(), job.finishedAtMs ? job.finishedAtMs + 10000 : Infinity) / 1000;
    return `&start=${Math.max(job.startedAtMs / 1000, end - period())}&end=${end}`;
  });
  const savePanels = async (enabledPanels: PanelId[]) => {
    const data = overview.data;
    if (!data) return;
    setSaving(true); setError("");
    try {
      await read(`/api/monitoring-panels?project_id=${data.execution.projectId}`, undefined, { enabledPanels });
      client.setQueryData(["monitoring", id()], { ...data, enabledPanels });
      await client.invalidateQueries({ queryKey: ["monitoring"] });
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setSaving(false); }
  };
  const selectRange = (start: number, end: number) => { if (end > start) setSelection([start, end]); };
  const selectClass = "rounded border border-border bg-background px-2 py-1.5 text-sm text-foreground";
  return <>
    <Show when={Number.isSafeInteger(id()) && id() > 0} fallback={<p>{t("Select an execution from")} <A href="/executions" class="text-primary">{t("Executions")}</A>.</p>}>
      <Show when={overview.isError}><p class="text-destructive">{overview.error?.message} <Button variant="secondary" onClick={() => void overview.refetch()}>{t("Retry")}</Button></p></Show>
      <Suspense fallback={<p class="text-muted-foreground">{t("Loading execution…")}</p>}>
        <Show when={overview.data}>{data => <>
          <header class="mb-6 border-b border-border pb-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0"><div class="mb-2 text-xs text-muted-foreground">{t("Execution #")}{data().execution.id} <span class="mx-2 text-muted-foreground">/</span> {t("Metrics")}</div><h1 class="break-words text-2xl font-semibold text-foreground">{data().execution.project}</h1>
                <div class="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span class={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium ${data().execution.status === "failed" ? "border-destructive/20 bg-destructive/10 text-destructive" : data().execution.status === "succeeded" ? "border-success/20 bg-success/10 text-success" : "border-primary/20 bg-primary/10 text-primary"}`}><span class={`h-1.5 w-1.5 rounded-full bg-current ${running() ? "motion-safe:animate-pulse" : ""}`} />{running() ? t("Live · {{status}}", { status: label(data().execution.status) }) : data().execution.finishedAtMs ? t("Finished · {{status}}", { status: label(data().execution.status) }) : label(data().execution.status)}</span><span>{data().execution.metadata.scheduled ? t("Scheduled") : data().execution.metadata.assistantSample ? t("Harness validation") : t("Manual")}</span><ValidationBadge metadata={data().execution.metadata} /><A href={`/executions/${id()}/logs`} class="text-primary hover:text-primary-hover hover:underline">{t("Logs")}</A><A href={`/executions/${id()}/data`} class="text-primary hover:text-primary-hover hover:underline">{t("Data")}</A></div>
                <p class="mt-2 text-xs text-muted-foreground">{t("Started")} {new Date(data().execution.startedAtMs).toLocaleString(locale())}{data().execution.metadata.reason ? ` · ${String(data().execution.metadata.reason)}` : ""}</p>
              </div>
            </div>
            <div class="mt-5 flex flex-wrap items-center gap-3">
              <TimeSelect label={t("Range")} value={period()} options={[{ value: 0, label: t("Full execution") }, { value: 300, label: t("Last 5 minutes") }, { value: 900, label: t("Last 15 minutes") }, { value: 3600, label: t("Last hour") }]} onChange={value => { setPeriod(value); setSelection(undefined); }} />
              <Show when={!data().execution.finishedAtMs}><TimeSelect label={t("Refresh")} value={refresh()} options={[{ value: 0, label: t("Off") }, { value: 5000, label: t("5 seconds") }, { value: 15000, label: t("15 seconds") }, { value: 30000, label: t("30 seconds") }]} onChange={setRefresh} /></Show>
              <Button variant="secondary" onClick={() => { void client.invalidateQueries({ queryKey: ["monitoring", id()] }); void client.invalidateQueries({ queryKey: ["monitoring-panel", id()] }); }}>{t("Refresh now")}</Button>
              <details class="relative"><summary class={buttonVariants({ variant: "secondary" })}>{t("Panels")}</summary><div class="absolute right-0 z-20 mt-2 w-60 rounded-lg border border-border bg-background p-3 shadow-xl"><For each={panels}>{panel => <label class="flex cursor-pointer items-center gap-2 py-2 text-sm"><input type="checkbox" checked={data().enabledPanels.includes(panel.id)} disabled={saving()} onChange={event => void savePanels(event.currentTarget.checked ? panels.filter(item => item.id === panel.id || data().enabledPanels.includes(item.id)).map(item => item.id) : data().enabledPanels.filter(id => id !== panel.id))} />{label(panel.title)}</label>}</For><Button variant="secondary" disabled={saving()} onClick={() => void savePanels(defaultPanels)}>{t("Restore defaults")}</Button><p class="mt-2 text-xs text-muted-foreground">{t("Saved for this project.")}</p></div></details>
              <Show when={selection()}><Button variant="secondary" onClick={() => setSelection(undefined)}>{t("Reset zoom")}</Button><span class="text-xs text-muted-foreground">{new Date(selection()![0] * 1000).toLocaleTimeString(locale())} – {new Date(selection()![1] * 1000).toLocaleTimeString(locale())}</span></Show>
            </div>
            <p class="mt-4 break-words text-xs text-muted-foreground">Prometheus: <span class="break-all">{data().connection.prometheusUrl || t("Not configured")}</span> <A href="/settings#monitoring" class="ml-2 text-primary hover:text-primary-hover hover:underline">{t("Settings")}</A></p>
            <Show when={error()}><p class="mt-3 text-sm text-destructive">{error()}</p></Show>
          </header>
          <Show when={!data().connection.prometheusUrl}><div role="status" class="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-4"><div><p class="text-sm font-medium text-foreground">{data().connection.error ? t("Metrics configuration needs attention") : t("Set up metrics to see live charts")}</p><p class="mt-1 text-xs text-muted-foreground">{data().connection.error || t("Connect Prometheus for throughput, HTTP health, and extraction charts. Preview samples, output files, and logs are available without it.")}</p></div><Button as={A} href="/settings#monitoring" variant="secondary">{t("Configure metrics")}</Button></div></Show>
          <Show when={data().enabledPanels.includes("progress")}><Suspense fallback={<p class="mb-6 text-sm text-muted-foreground">{t("Loading execution totals…")}</p>}><ExecutionSummary execution={data().execution} enabled refresh={panelRefresh()} /></Suspense></Show>
          <Show when={data().connection.prometheusUrl && charts().length}>
            <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 class="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("Performance")}</h2><p class="text-xs text-muted-foreground">{t("Drag a chart slider to filter charts and logs. Gaps indicate missing measurements.")}</p></div>
            <div class="grid items-start gap-4 xl:grid-cols-2"><For each={charts()}>{panel => <Suspense fallback={<section class="rounded-xl border border-border p-5 text-sm text-muted-foreground">{t("Loading")} {label(panel.title)}…</section>}><Panel id={panel.id} execution={id()} range={range()} refresh={panelRefresh()} onRange={selectRange} running={running()} /></Suspense>}</For></div>
          </Show>
          <Show when={details().length}><div class="mt-6 space-y-3"><h2 class="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("Inspect execution")}</h2><For each={details()}>{panel => <ExpandablePanel id={panel.id} execution={id()} range={range()} refresh={panelRefresh()} onRange={selectRange} running={running()} />}</For></div></Show>
          <Show when={!data().enabledPanels.length}><p class="text-sm text-muted-foreground">{t("All panels are hidden. Enable panels from the Panels menu.")}</p></Show>
        </>}</Show>
      </Suspense>
    </Show>
  </>;
}
