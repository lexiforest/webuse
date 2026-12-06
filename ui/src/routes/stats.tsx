import { useSearchParams } from "@solidjs/router";
import { For, Show, batch, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import type { PageRequest } from "~/lib/pagination";
import StatsChart from "~/components/StatsChart";
import TableView from "~/components/TableView";
import { loadStats, statsRanges, type StatsRange, type StatsSnapshot } from "~/lib/stats-data";

const count = (value: number) => value.toLocaleString();
const rate = (value: number | null) => value === null ? "—" : `${(value * 100).toFixed(1)}%`;
const date = (value: number) => new Date(value).toLocaleString();
function duration(value: number | null) {
  if (value === null) return "—";
  const seconds = Math.round(value / 1000);
  return seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${(seconds / 3600).toFixed(1)}h`;
}

export default function Stats() {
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
      { title: "Active executions", value: snapshot ? count(snapshot.activity.running + snapshot.activity.pausing) : "—", detail: "Running or pausing now" },
      { title: "Completed executions", value: snapshot ? count(snapshot.summary.completed) : "—", detail: snapshot ? `${count(snapshot.summary.succeeded)} succeeded · ${count(snapshot.summary.failed)} failed · ${count(snapshot.summary.cancelled)} cancelled` : "Selected period" },
      { title: "Failure rate", value: snapshot ? rate(snapshot.summary.failureRate) : "—", detail: snapshot?.summary.failureRate === null ? "No succeeded or failed executions in this period" : "Failed ÷ (succeeded + failed); cancellations excluded" },
      { title: "Records collected", value: snapshot ? count(snapshot.summary.records) : "—", detail: "Saved during the selected period, including partial output" },
    ];
  };

  return <>
    <div class="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div><h1 class="text-3xl font-bold text-sky-400">Stats</h1><p class="mt-1 text-sm text-gray-400">Crawler reliability, output, and work that needs attention</p></div>
    </div>
    <form class="mb-5 flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void refresh(); }}>
      <label class="text-sm text-gray-400">Time range<select class="mt-1 block rounded border border-gray-700 bg-gray-900 px-3 py-2 text-white" value={range()} onChange={event => setParams({ range: event.currentTarget.value })}><For each={Object.entries(statsRanges)}>{([value, title]) => <option value={value} selected={value === range()}>{title}</option>}</For></select></label>
      <label class="min-w-40 max-w-xs text-sm text-gray-400">Project<select class="mt-1 block w-full rounded border border-gray-700 bg-gray-900 px-3 py-2 text-white" value={projectId() ?? ""} onChange={event => setParams({ project_id: event.currentTarget.value || undefined })}><option value="" selected={projectId() === undefined}>All projects</option><For each={projectOptions()}>{project => <option value={project.id} selected={project.id === projectId()}>{project.name}</option>}</For></select></label>
      <label class="flex items-center gap-2 py-2 text-sm text-gray-300"><input type="checkbox" checked={includeSamples()} onChange={event => setParams({ include_samples: event.currentTarget.checked ? "1" : undefined })} />Include sample crawls</label>
      <button type="submit" disabled={loading()} class="rounded border border-gray-700 px-3 py-2 text-sm text-sky-300 disabled:opacity-50">{loading() ? "Refreshing…" : "Refresh"}</button>
    </form>
    <p class="mb-3 text-xs text-gray-500"><Show when={data()}>{snapshot => <>Updated {date(snapshot().generatedAt)} · </>}</Show>Refreshes every 10 seconds</p>
    <Show when={error()}><p role="alert" class="mb-4 rounded border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300">{error()} {data() ? "Showing the last successful snapshot." : ""}</p></Show>
    <section class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-busy={loading()}>
      <For each={cards()}>{card => <div class="rounded-lg border border-gray-700 bg-gray-900 p-4"><p class="text-sm text-gray-400">{card.title}</p><p class="mt-2 text-3xl font-semibold text-white">{card.value}</p><p class="mt-2 text-xs text-gray-500">{card.detail}</p></div>}</For>
    </section>
    <Show when={data()} fallback={<Show when={loading()}><p role="status" class="mt-6 text-sm text-gray-400">Loading crawler statistics…</p></Show>}>
      {snapshot => <>
        <section class="mt-5 rounded-lg border border-gray-700 bg-gray-900 p-4">
          <div class="flex flex-wrap items-center justify-between gap-3"><h2 class="text-lg font-semibold text-white">Current activity</h2><a class="text-sm text-sky-400" href={projectId() ? `/executions?project_id=${projectId()}` : "/executions"}>All executions →</a></div>
          <p class="mt-1 text-xs text-gray-500">Current state, independent of the time range. Project and sample filters still apply.</p>
          <div class="my-3 flex flex-wrap gap-3"><For each={Object.entries(snapshot().activity)}>{([status, total]) => <span class="rounded bg-gray-800 px-3 py-1.5 text-sm capitalize text-gray-300">{status} <strong class="ml-1 text-white">{count(total)}</strong></span>}</For></div>
          <details><summary class="cursor-pointer text-sm text-sky-400">View current executions ({count(Object.values(snapshot().activity).reduce((sum, value) => sum + value, 0))})</summary>
            <TableView items={snapshot().activeExecutions} pagination={snapshot().activePagination} loading={loading()} onPageChange={page => setActivePage(value => ({ ...value, page }))} onPageSizeChange={pageSize => setActivePage({ page: 1, pageSize })} columns={["Execution", "Project", "Status", "Queued / started"]} emptyText="No queued, running, pausing, or paused executions." renderRow={job => <tr><td><a class="text-sky-400" href={`/executions/${job.id}/monitor`}>#{job.id}</a>{job.sample && <span class="ml-2 text-xs text-gray-500">Sample</span>}</td><td>{job.project}</td><td>{job.status}</td><td>{date(job.since)}</td></tr>} />
          </details>
        </section>
        <section class="mt-5 grid gap-4 xl:grid-cols-2">
          <For each={["outcomes", "records"] as const}>{kind => <div class="min-w-0 rounded-lg border border-gray-700 bg-gray-900 p-4">
            <h2 class="text-lg font-semibold text-white">{kind === "outcomes" ? "Executions by outcome" : "Records collected over time"}</h2>
            <p class="mt-1 text-xs text-gray-500">{kind === "outcomes" ? "Counted when executions finish." : "Counted when records are saved, even if their execution later fails."} {snapshot().bucketMs === 3600000 ? "Hourly" : "Daily"} buckets in UTC; edge buckets may be partial.</p>
            <StatsChart kind={kind} buckets={snapshot().buckets} bucketMs={snapshot().bucketMs} />
            <Show when={kind === "outcomes" ? !snapshot().summary.completed : !snapshot().summary.records}><p class="text-sm text-gray-500">{kind === "outcomes" ? "No completed executions in this period." : "No records saved in this period."}</p></Show>
            <details class="mt-2 text-xs text-gray-400"><summary class="cursor-pointer text-sky-400">View chart data</summary><div class="mt-2 overflow-auto"><table class="data-table"><thead><tr><th>Bucket start (UTC)</th>{kind === "outcomes" ? <><th>Succeeded</th><th>Failed</th><th>Cancelled</th></> : <th>Records</th>}</tr></thead><tbody><For each={snapshot().buckets}>{bucket => <tr><td>{new Date(bucket.at).toISOString().slice(0, 16).replace("T", " ")}</td>{kind === "outcomes" ? <><td>{count(bucket.succeeded)}</td><td>{count(bucket.failed)}</td><td>{count(bucket.cancelled)}</td></> : <td>{count(bucket.records)}</td>}</tr>}</For></tbody></table></div></details>
          </div>}</For>
        </section>
        <section class="mt-5 rounded-lg border border-gray-700 bg-gray-900 p-4">
          <h2 class="text-lg font-semibold text-white">Projects</h2><p class="mt-1 mb-3 text-xs text-gray-500">Totals and average duration cover the selected period. Latest execution and next schedule show current state. Failure rates exclude cancellations.</p>
          <TableView items={snapshot().projects} pagination={snapshot().projectsPagination} loading={loading()} onPageChange={page => setProjectsPage(value => ({ ...value, page }))} onPageSizeChange={pageSize => setProjectsPage({ page: 1, pageSize })} itemLabel="projects" columns={["Project", "Latest execution", "Completed", "Failures", "Records", "Avg. duration", "Next scheduled run"]} emptyText="No projects match these filters." renderRow={project => <tr>
            <td><a href={`/executions?project_id=${project.id}`} class="font-medium text-sky-400">{project.name}</a></td>
            <td><Show when={project.latest} fallback={<span class="text-gray-500">No executions</span>}>{job => <><a href={`/executions/${job().id}/monitor`} class={job().status === "failed" ? "text-red-300" : "text-sky-300"}>#{job().id} · {job().status}</a>{job().sample && <span class="ml-2 text-xs text-gray-500">Sample</span>}<div class="mt-1 text-xs text-gray-500">{date(job().at)}</div></>}</Show></td>
            <td>{count(project.completed)}</td><td>{rate(project.failureRate)}<div class="text-xs text-gray-500">{count(project.failed)} failed</div></td><td>{count(project.records)}</td><td title="Mean elapsed time of completed executions with known start and finish times">{duration(project.avgDurationMs)}</td>
            <td>{project.scheduleError ? <span class="text-amber-300">Configuration error</span> : project.nextRunAt === null ? <span class="text-gray-500">Not scheduled</span> : date(project.nextRunAt)}</td>
          </tr>} />
        </section>
        <section class="mt-5 rounded-lg border border-gray-700 bg-gray-900 p-4">
          <h2 class="text-lg font-semibold text-white">Needs attention</h2><p class="mt-1 mb-3 text-xs text-gray-500">Failures, empty output, and unresolved monitor findings from this period, plus current schedule and inactivity warnings. A quiet run is not necessarily stalled.</p>
          <div class="space-y-3"><For each={snapshot().attention} fallback={<p class="py-4 text-sm text-gray-400">No recorded issues match these filters. Successful runs still need data validation.</p>}>{item => <a class="block rounded border border-gray-800 bg-gray-950/40 p-3 hover:border-gray-600" href={item.href}>
            <div class="flex flex-wrap items-center justify-between gap-2"><span class={item.kind === "failed" ? "font-medium text-red-300" : "font-medium text-amber-200"}>{item.title}</span><span class="text-xs text-gray-500">{date(item.at)}</span></div>
            <p class="mt-1 text-sm text-gray-400">{item.project}{item.executionId ? ` · #${item.executionId}` : ""}{item.sample ? " · Sample" : ""}</p><p class="mt-2 whitespace-pre-wrap break-words text-sm text-gray-300">{item.detail}</p>
          </a>}</For></div><Show when={snapshot().moreAttention}><p class="mt-3 text-xs text-gray-500">Showing up to 50 issues. Narrow the project or time filter to see more.</p></Show>
        </section>
      </>}
    </Show>
  </>;
}
