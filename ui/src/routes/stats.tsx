import { useI18n } from "~/lib/i18n/context";
import { Button } from "~/components/ui/button";
import { useSearchParams } from "@solidjs/router";
import { For, Show, batch, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import type { PageRequest } from "~/lib/pagination";
import StatsChart from "~/components/StatsChart";
import TableView from "~/components/TableView";
import { loadStats, statsRanges, type StatsRange, type StatsSnapshot } from "~/lib/stats-data";

const rate = (value: number | null) => value === null ? "—" : `${(value * 100).toFixed(1)}%`;
function duration(value: number | null) {
  if (value === null) return "—";
  const seconds = Math.round(value / 1000);
  return seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${(seconds / 3600).toFixed(1)}h`;
}

export default function Stats() {
  const { t, label, locale } = useI18n();
  const count = (value: number | null) => value === null ? "—" : value.toLocaleString(locale());
  const date = (value: number) => new Date(value).toLocaleString(locale());
  const [params, setParams] = useSearchParams();
  const range = () => Object.hasOwn(statsRanges, String(params.range)) ? String(params.range) as StatsRange : "7d";
  const projectId = () => Number(params.project_id) || undefined;
  const includeSamples = () => params.include_samples === "1";
  const [data, setData] = createSignal<StatsSnapshot>();
  const [projectOptions, setProjectOptions] = createSignal<StatsSnapshot["projectOptions"]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal("");
  const [activePage, setActivePage] = createSignal<PageRequest>({ page: 1, pageSize: 10 });
  const [projectsPage, setProjectsPage] = createSignal<PageRequest>({ page: 1, pageSize: 10 });
  let controller: AbortController | undefined;
  let generation = 0;
  const refresh = async (reset = false, replace = false) => {
    if (!reset && !replace && controller) return;
    controller?.abort();
    const current = new AbortController(); controller = current;
    const request = ++generation;
    if (reset) setData(undefined);
    setLoading(true); setError("");
    try {
      const next = await loadStats({ range: range(), projectId: projectId(), includeSamples: includeSamples(), activePage: activePage(), projectsPage: projectsPage() }, fetch, current.signal);
      if (request !== generation || current.signal.aborted) return;
      setData(next); setProjectOptions(next.projectOptions);
    } catch { if (request === generation && !current.signal.aborted) setError("Could not refresh stats. Retry or change the filters."); }
    finally { if (request === generation && !current.signal.aborted) { controller = undefined; setLoading(false); } }
  };
  onMount(() => {
    createEffect(on([range, projectId, includeSamples], () => {
      batch(() => {
        setActivePage(value => ({ ...value, page: 1 }));
        setProjectsPage(value => ({ ...value, page: 1 }));
        setData(undefined);
      });
    }));
    createEffect(on([activePage, projectsPage], () => void refresh(false, true)));
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 10000);
    onCleanup(() => { window.clearInterval(timer); generation++; controller?.abort(); });
  });
  const cards = () => {
    const snapshot = data();
    return [
      { title: t("Active executions"), color: "text-primary", value: snapshot ? count(snapshot.activity.running + snapshot.activity.pausing) : "—", detail: t("Running or pausing now") },
      { title: t("Completed executions"), color: "text-foreground", value: snapshot ? count(snapshot.summary.completed) : "—", detail: snapshot ? t("{{succeeded}} succeeded · {{failed}} failed · {{cancelled}} cancelled", { succeeded: count(snapshot.summary.succeeded), failed: count(snapshot.summary.failed), cancelled: count(snapshot.summary.cancelled) }) : t("Selected period") },
      { title: t("Failure rate"), color: snapshot?.summary.failed ? "text-destructive" : "text-foreground", value: snapshot ? rate(snapshot.summary.failureRate) : "—", detail: snapshot?.summary.failureRate === null ? t("No succeeded or failed executions in this period") : t("Failed ÷ (succeeded + failed); cancellations excluded") },
      { title: t("Items processed"), color: "text-success", value: snapshot ? count(snapshot.summary.records) : "—", detail: t("Estimated from Prometheus during the selected period") },
    ];
  };

  return <>
    <header class="mb-6 border-b border-border pb-5">
      <div><h1 class="text-2xl font-semibold text-foreground">{t("Stats")}</h1><p class="mt-1 text-sm text-muted-foreground">{t("Crawler reliability, output, and work that needs attention")}</p></div>
      <form class="mt-5 mb-4 flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void refresh(); }}>
        <label class="text-sm text-muted-foreground">{t("Time range")}<select class="mt-1 block rounded border border-input bg-background px-3 py-2 text-foreground" value={range()} onChange={event => setParams({ range: event.currentTarget.value })}><For each={Object.entries(statsRanges)}>{([value, title]) => <option value={value} selected={value === range()}>{label(title)}</option>}</For></select></label>
        <label class="min-w-40 max-w-xs text-sm text-muted-foreground">{t("Project")}<select class="mt-1 block w-full rounded border border-input bg-background px-3 py-2 text-foreground" value={projectId() ?? ""} onChange={event => setParams({ project_id: event.currentTarget.value || undefined })}><option value="" selected={projectId() === undefined}>{t("All projects")}</option><For each={projectOptions()}>{project => <option value={project.id} selected={project.id === projectId()}>{project.name}</option>}</For></select></label>
        <label class="flex items-center gap-2 py-2 text-sm text-foreground"><input type="checkbox" checked={includeSamples()} onChange={event => setParams({ include_samples: event.currentTarget.checked ? "1" : undefined })} />{t("Include sample crawls")}</label>
        <Button variant="secondary" type="submit" disabled={loading()}>{loading() ? t("Refreshing…") : t("Refresh")}</Button>
      </form>
      <p class="text-xs text-muted-foreground"><Show when={data()}>{snapshot => <>{t("Updated")} {date(snapshot().generatedAt)} · </>}</Show>{t("Refreshes every 10 seconds")}</p>
    </header>
    <Show when={error()}><p role="alert" class="mb-4 rounded border border-warning/30 bg-warning/10 p-3 text-sm text-warning">{error()} {data() ? t("Showing the last successful snapshot.") : ""}</p></Show>
    <section class="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-busy={loading()}>
      <For each={cards()}>{card => <div class="min-w-0 rounded-xl border border-border bg-background/60 p-4 sm:p-5"><p class="text-xs text-muted-foreground sm:text-sm">{card.title}</p><p class={`mt-3 break-words text-2xl font-semibold tabular-nums sm:text-3xl ${card.color}`}>{card.value}</p><p class="mt-2 text-xs text-muted-foreground">{card.detail}</p></div>}</For>
    </section>
    <Show when={data()} fallback={<Show when={loading()}><p role="status" class="mt-6 text-sm text-muted-foreground">{t("Loading crawler statistics…")}</p></Show>}>
      {snapshot => <>
        <Show when={snapshot().metricsMessage}><p role="status" class="mt-3 text-xs text-muted-foreground">{snapshot().metricsMessage}</p></Show>
        <section class="mt-5 rounded-xl border border-border bg-background/40 p-4 sm:p-5">
          <div class="flex flex-wrap items-center gap-2"><h2 class="font-semibold text-foreground">{t("Needs attention")}</h2><span class={`rounded-full px-2 py-0.5 text-xs font-medium ${snapshot().attention.length ? "bg-warning/10 text-warning" : "bg-success/10 text-success"}`}>{snapshot().attention.length ? t("{{count}} issues", { count: `${snapshot().attention.length}${snapshot().moreAttention ? "+" : ""}` }) : t("No recorded issues")}</span></div><p class="mt-1 mb-3 text-xs text-muted-foreground">{t("Failures and unresolved monitor findings from this period, plus current schedule and inactivity warnings. A quiet run is not necessarily stalled.")}</p>
          <div class="max-h-80 space-y-3 overflow-y-auto"><For each={snapshot().attention} fallback={<p class="py-4 text-sm text-muted-foreground">{t("No recorded issues match these filters. Successful runs still need data validation.")}</p>}>{item => <a class="block rounded-lg border border-border bg-background/40 p-3 hover:border-input" href={item.href}>
            <div class="flex flex-wrap items-center justify-between gap-2"><span class={item.kind === "failed" ? "font-medium text-destructive" : "font-medium text-warning"}>{item.title}</span><span class="text-xs text-muted-foreground">{date(item.at)}</span></div>
            <p class="mt-1 text-sm text-muted-foreground">{item.project}{item.executionId ? ` · #${item.executionId}` : ""}{item.sample ? ` · ${t("Sample")}` : ""}</p><p class="mt-2 whitespace-pre-wrap break-words text-sm text-foreground">{item.detail}</p>
          </a>}</For></div><Show when={snapshot().moreAttention}><p class="mt-3 text-xs text-muted-foreground">{t("Showing up to 50 issues. Narrow the project or time filter to see more.")}</p></Show>
        </section>
        <section class="mt-5 rounded-xl border border-border bg-background/40 p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-3"><h2 class="font-semibold text-foreground">{t("Current activity")}</h2><a class="text-sm text-primary" href={projectId() ? `/executions?project_id=${projectId()}` : "/executions"}>{t("All executions →")}</a></div>
          <p class="mt-1 text-xs text-muted-foreground">{t("Current state, independent of the time range. Project and sample filters still apply.")}</p>
          <div class="my-3 flex flex-wrap gap-3"><For each={Object.entries(snapshot().activity)}>{([status, total]) => <span class="rounded-full border border-border bg-background/60 px-3 py-1.5 text-xs capitalize text-foreground">{label(status)} <strong class="ml-1 text-foreground">{count(total)}</strong></span>}</For></div>
          <details><summary class="cursor-pointer text-sm text-primary">{t("View current executions (")}{count(Object.values(snapshot().activity).reduce((sum, value) => sum + value, 0))})</summary>
            <TableView items={snapshot().activeExecutions} pagination={snapshot().activePagination} loading={loading()} onPageChange={page => setActivePage(value => ({ ...value, page }))} onPageSizeChange={pageSize => setActivePage({ page: 1, pageSize })} columns={[t("Execution"), t("Project"), t("Status"), t("Queued / started")]} emptyText={t("No queued, running, pausing, or paused executions.")} renderRow={job => <tr><td><a class="text-primary" href={`/executions/${job.id}/monitor`}>#{job.id}</a>{job.sample && <span class="ml-2 text-xs text-muted-foreground">{t("Sample")}</span>}</td><td>{job.project}</td><td>{label(job.status)}</td><td>{date(job.since)}</td></tr>} />
          </details>
        </section>
        <section class="mt-5 grid gap-4 xl:grid-cols-2">
          <For each={["outcomes", "records"] as const}>{kind => <div class="min-w-0 rounded-xl border border-border bg-background/40 p-4 sm:p-5">
            <h2 class="font-semibold text-foreground">{kind === "outcomes" ? t("Executions by outcome") : t("Items processed over time")}</h2>
            <p class="mt-1 text-xs text-muted-foreground">{kind === "outcomes" ? t("Counted when executions finish.") : t("Counted when items are processed; estimated from Prometheus.")} {snapshot().bucketMs === 3600000 ? t("Hourly buckets in UTC; edge buckets may be partial.") : t("Daily buckets in UTC; edge buckets may be partial.")}</p>
            <StatsChart kind={kind} buckets={snapshot().buckets} bucketMs={snapshot().bucketMs} />
            <Show when={kind === "outcomes" ? !snapshot().summary.completed : snapshot().summary.records === 0}><p class="text-sm text-muted-foreground">{kind === "outcomes" ? t("No completed executions in this period.") : t("No processed items measured in this period.")}</p></Show>
            <details class="mt-2 text-xs text-muted-foreground"><summary class="cursor-pointer text-primary">{t("View chart data")}</summary><div class="mt-2 overflow-auto"><table class="data-table"><thead><tr><th>{t("Bucket start (UTC)")}</th>{kind === "outcomes" ? <><th>{t("Succeeded")}</th><th>{t("Failed")}</th><th>{t("Cancelled")}</th></> : <th>{t("Processed")}</th>}</tr></thead><tbody><For each={snapshot().buckets}>{bucket => <tr><td>{new Date(bucket.at).toISOString().slice(0, 16).replace("T", " ")}</td>{kind === "outcomes" ? <><td>{count(bucket.succeeded)}</td><td>{count(bucket.failed)}</td><td>{count(bucket.cancelled)}</td></> : <td>{count(bucket.records)}</td>}</tr>}</For></tbody></table></div></details>
          </div>}</For>
        </section>
        <section class="mt-5 rounded-xl border border-border bg-background/40 p-4 sm:p-5">
          <h2 class="font-semibold text-foreground">{t("Projects")}</h2><p class="mt-1 mb-3 text-xs text-muted-foreground">{t("Totals and average duration cover the selected period. Latest execution and next schedule show current state. Failure rates exclude cancellations.")}</p>
          <TableView items={snapshot().projects} pagination={snapshot().projectsPagination} loading={loading()} onPageChange={page => setProjectsPage(value => ({ ...value, page }))} onPageSizeChange={pageSize => setProjectsPage({ page: 1, pageSize })} itemLabel="projects" columns={[t("Project"), t("Latest execution"), t("Completed"), t("Failures"), t("Processed"), t("Avg. duration"), t("Next scheduled run")]} emptyText={t("No projects match these filters.")} renderRow={project => <tr>
            <td><a href={`/executions?project_id=${project.id}`} class="font-medium text-primary">{project.name}</a></td>
            <td><Show when={project.latest} fallback={<span class="text-muted-foreground">{t("No executions")}</span>}>{job => <><a href={`/executions/${job().id}/monitor`} class={job().status === "failed" ? "text-destructive" : "text-primary"}>#{job().id} · {label(job().status)}</a>{job().sample && <span class="ml-2 text-xs text-muted-foreground">{t("Sample")}</span>}<div class="mt-1 text-xs text-muted-foreground">{date(job().at)}</div></>}</Show></td>
            <td>{count(project.completed)}</td><td>{rate(project.failureRate)}<div class="text-xs text-muted-foreground">{count(project.failed)} {t("failed")}</div></td><td>{count(project.records)}</td><td title={t("Mean elapsed time of completed executions with known start and finish times")}>{duration(project.avgDurationMs)}</td>
            <td>{project.scheduleError ? <span class="text-warning">{t("Configuration error")}</span> : project.nextRunAt === null ? <span class="text-muted-foreground">{t("Not scheduled")}</span> : date(project.nextRunAt)}</td>
          </tr>} />
        </section>
      </>}
    </Show>
  </>;
}
