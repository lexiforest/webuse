---
title: "Monitoring Architecture"
description: "Execution dashboards, Prometheus metrics, logs, and stored crawl evidence."
---

Monitoring connects crawler execution evidence to the project and execution shown in
the dashboard. Each execution has a fixed monitoring dashboard with optional built-in
panels. Prometheus supplies execution metrics; SQLite supplies execution metadata
and bounded preview samples. Output files stay under `PROJECT/data/EXECUTION_ID/`. Execution logs live in rotating project-local text files.
The Stats overview also displays saved, unresolved monitor findings.

## Source Map

| File | Responsibility |
| --- | --- |
| `src/webuse/signals.py` | Sync/async event dispatch for crawl, request, parse, and pipeline lifecycle. |
| `src/webuse/metrics/adapter.py` | `Metrics` and `attach_metrics()` translate signals into metrics. |
| `src/webuse/metrics/client.py` | UDP emission of counters, gauges, timers, and sets in a StatsD-like format. |
| `src/webuse/metrics/execution.py` | Automatic CLI instrumentation for control-plane executions without storing count summaries. |
| `src/webuse/monitoring.py` | Configuration discovery and Prometheus HTTP transport through curl_cffi. |
| `ui/src/lib/server/monitoring.ts` | Execution-scoped queries, time bounds, and panel data. |
| `ui/src/routes/monitoring.tsx` | Fixed dashboard, panel preferences, and TanStack Query polling. |
| `ui/src/components/MetricChart.tsx` | Lazy-loaded ECharts time series, linked cursors, and interval selection. |
| `ui/src/lib/server/orchestrator.ts` | Crawler subprocess lifecycle and preview credentials. |
| `ui/src/lib/server/execution-logs.ts` | Size-based rotation, byte cursors, bounded tail and search reads. |
| `ui/src/routes/api/logs.ts` | Execution-scoped file log access for the UI. |
| `ui/src/routes/logs.tsx` | Log view, currently using polling. |
| `ui/src/lib/server/stats.ts` | SQL aggregates, time buckets, project summaries, and attention evidence. |
| `ui/src/routes/api/stats.ts` | Validated time, project, and sample filters for the Stats overview. |

## Stats overview

`/stats` provides 24-hour, 7-day, and 30-day views, with a project filter and an
optional **Include sample crawls** checkbox. Samples are excluded by default.
Filters are stored in the URL. The page refreshes every ten seconds while visible.
Issues that need attention appear immediately below the summary cards.

- Completed executions and outcome charts use finish time, including cancellations.
- Failure rate is `failed / (succeeded + failed)`; no eligible executions shows `—`.
- Processed-item estimates use Prometheus counter increases, including active runs; missing metrics show `—`.
- Average duration uses completed executions with known start and finish times.
- Running, queued, pausing, paused, latest execution, and next schedule show current
  state regardless of the selected time range. Project and sample filters still apply.

Charts use hourly UTC buckets for 24 hours and daily UTC buckets otherwise, filling
empty execution buckets with zeros and missing item measurements with `—`. The first and last buckets can be partial. Each chart has
an accessible data table. Project summaries link to executions and monitoring.

The attention list combines failures in the selected
period, unresolved findings checked in that period, and current schedule/inactivity
warnings. Possible stalls use the monitor's inactivity threshold and recorded log
or item activity; quiet output alone does not prove a crawler has stalled. The list
is capped at 50 issues and current execution details at 100, with truncation notices.
Totals are aggregated across all matching executions, independent of these limits.

```sh
curl 'http://127.0.0.1:2951/api/stats?range=7d&project_id=8&include_samples=0'
```

## Current Data Flow

```text
Crawler signals → metrics adapter → UDP receiver → Prometheus → dashboard
Crawler stdout/stderr → Node collector → PROJECT/.webuse/logs/EXECUTION_ID/*.log
                                            ↓
                                  seek/search API → UI / Agent
Crawler pipelines → PROJECT/data/EXECUTION_ID/* → streamed downloads
Crawler preview batches → bounded SQLite samples → UI / Agent
```

Engines and spider pipeline helpers emit through `SignalBus`. Attaching `Metrics`
converts these events into metrics and sends them through `webuse.metrics` to a
configured receiver. The control plane enables this instrumentation automatically
when launching `webuse crawl`. Prometheus must scrape a StatsD exporter to populate
time-series panels.
See [Signals](../../references/signals/) for setup, event payloads, and metric names.

The Node control plane collects logs and bounded previews. Dashboard views and
Webuse Agent inspect the same execution and query Prometheus for counters.
The agent's streamed tool activity is separate from crawler log streaming.

### Output files and previews

Default JSONL pipelines use `data/{execution_id}/items.jsonl`; generated spiders
use their name as the filename. The CLI assigns one ID per invocation, or uses
`WEBUSE_EXECUTION_ID` from the orchestrator. Resume keeps the same directory.
Explicit destinations still apply. The orchestrator never adds `-o` or imports files.

The crawler sends at most ten samples per batch after waits of 1, 2, 4, 8, then
16 seconds repeatedly, plus a final flush. Delivery is best effort and never blocks
crawl success. The UI retains at most 100 items / 1 MiB per execution, with a
64 KiB per-item limit. Retries use stable sample IDs to prevent duplicates.

`POST /api/execution-samples?execution_id=42` requires the execution's bearer token
and `{ "samples": [{ "id": "unique-id", "spider": "books", "item": { "title": "Book" } }] }`.
Custom commands receive `WEBUSE_PREVIEW_URL` and `WEBUSE_PREVIEW_TOKEN`.
`GET /api/data?execution_id=42` returns previews only. `GET /api/data-files?execution_id=42`
lists files; adding `path=books.jsonl` streams that original file. A growing file's
download ends at its size when the download began. Symlink paths are excluded.

At startup, legacy database records are exported to
`data/<execution_id>/.webuse-migration/records.jsonl`. Legacy output files and
stored metric summaries are archived there too. Files are synced and verified
before dropping `data_items`, removing old metadata, and compacting the database.
Interrupted exports can retry; conflicting files stop migration without dropping
records. Historical metrics are archived, not fabricated in Prometheus. No legacy
record API or file-import path remains.

### Local log reads

`GET /api/logs` requires `execution_id`. It accepts `direction=backward` (default,
starting at the tail) or `forward`, a `cursor`, `limit` (1–500), optional literal
text `q`, `stream`, and `start`/`end` timestamps in Unix milliseconds. The response
contains chronological `logs`, a continuation `cursor`, `hasMore`, `expired`,
`retainedFrom`, `endCursor` for following new output, and `scannedBytes`.
An empty filtered page can still have `hasMore: true`; continue with its cursor.
Cursors identify a segment and byte offset, so rotation never renumbers them.

```bash
curl 'http://127.0.0.1:2951/api/logs?execution_id=42&limit=100&q=timeout'
```

Reads scan at most 1 MiB per request in 64 KiB blocks. Writers make bounded
synchronous appends, applying backpressure to subprocess pipes without an
in-memory write queue. A write failure fails the execution and records
`metadata.logError`; logs are flushed to the OS before completion, without a
per-line `fsync` guarantee against power loss. Reopening a writer truncates an
incomplete final record. Paused executions append to the same log sequence.
See [Dashboard](../../user-guide/dashboard/) for rotation limits and retention.

Startup migrates legacy SQLite logs before workers start. It stages each
execution's database history followed by any existing file logs, applying the
configured retention limit. Files are synced and verified before the `logs`
table and its indexes are dropped in a transaction. Per-execution receipts make
interrupted migrations retryable without duplicating output. Other tables remain
unchanged; SQLite can reuse the freed pages without requiring a full `VACUUM`.

## Compose metrics storage

`ops/compose.yaml` includes Prometheus and a StatsD exporter, adapted from ustats.
Instrumented crawlers in the Compose network send metrics to `statsd-exporter:8125`.
Host crawlers use `127.0.0.1:8125`. Prometheus scrapes the exporter every five seconds
and stores data in a named volume. Open `http://127.0.0.1:9090` to query it.
The global Stats page combines execution statuses with Prometheus item estimates. Open **Executions → Monitor**
for charts scoped to one execution.

For a host-based development server or `webuse serve`, start just the metrics services:

```sh
docker compose -f ops/compose.yaml up -d prometheus statsd-exporter
```

Set `monitoring.prometheus_url: http://127.0.0.1:9090` in `~/.webuse/config.yaml`, or save
the URL in **Settings → Monitoring**. The full Compose stack already supplies
`WEBUSE_PROMETHEUS_URL=http://prometheus:9090` and `WEBUSE_STATSD_HOST=statsd-exporter`.

## Connection and preferences

`WEBUSE_PROMETHEUS_URL` overrides `monitoring.prometheus_url` in
`~/.webuse/config.yaml`. **Settings → Monitoring** edits that file directly.
**Test saved connection** checks the effective connection.
Endpoints use HTTP(S); embedded credentials are not supported.

The browser requests Webuse's `/api/monitoring` endpoint. Node scopes queries and
invokes the Python curl_cffi transport; the browser never connects to Prometheus.
Queries have timeouts, bounded series counts, and resolution chosen from the selected
duration. Each series includes `webuse_instance` (a UUID stored in the database),
`project_id`, `execution_id`, `spider`, and `sample`, preventing collisions between databases
that share one Prometheus instance. No URLs or item contents become metric labels.

The execution summary shows whole-execution requests, processed items, request errors,
and elapsed time above the throughput, HTTP health, and extraction charts. Data
quality and recent logs expand on demand. A single setup banner replaces charts
when metrics are not configured; missing measurements remain distinct from zero.

The **Panels** menu saves enabled panel IDs in the project registry's `panel_layout`
column in SQLite. Ordering is fixed; hidden and collapsed panels stop polling.
**Restore defaults** enables the summary, throughput, HTTP health, extraction/pipelines,
data quality, and recent logs. Resources, crawler LLM usage, and insights are optional.
Refresh pauses in background browser tabs and stops after a finished execution's final
collection window. Selecting a chart interval filters charts and logs; summary totals
and data quality still cover the whole execution.

## Evidence and limitations

- **Progress:** request, item, queue, and in-flight counts come only from Prometheus.
  Missing scrapes or expired history remain unavailable; there is no SQLite fallback.
- **Throughput, HTTP, extraction:** rates, status codes, latency percentiles,
  item outcomes, and mean parse/pipeline durations. Counters map to `_total`;
  timers map to histograms in seconds.
- **Data quality:** field completeness and exact duplicate counts in the first 100
  preview items. These samples are capped and are not representative of full output.
  The Data view lists original output files for streaming download.
- **Errors/logs:** up to 100 retained log lines in the selected interval, scanning
  at most 1 MiB from the tail. Use the Logs view to continue searching older
  batches when the panel reports incomplete results. stderr
  alone does not identify an error. Use Logs for the full output.
- **Resources:** crawler-process CPU usage, peak RSS, and downloaded bytes. CPU/RSS
  use Python's `resource` module where available and exclude descendant processes.
  Peak RSS is a high-water mark, not current memory usage.
- **LLM usage:** explicitly unavailable until crawler model calls are instrumented.
  Tokens used in agent conversations are not attributed to crawler executions.
- **Insights:** simple rules based on saved execution evidence; no automatic model calls.

Old executions, uninstrumented custom commands, expired history, and intervals with
too few scrapes show unavailable telemetry rather than invented zeros. Custom commands
that invoke `webuse crawl` inherit instrumentation. Other runtimes need their own
metric adapter. `WEBUSE_METRICS_ENABLED=0` disables automatic instrumentation;
`WEBUSE_STATSD_HOST` and `WEBUSE_STATSD_PORT` select the UDP receiver (defaults:
`127.0.0.1:8125`). Receiver failure does not fail a crawl.

The exporter expires inactive series after one hour to bound its active series set;
Prometheus retains previously scraped history according to its own retention setting.
Counts may be unavailable after abrupt termination or missed scrapes. UDP metrics are
best-effort operational evidence, not an accounting ledger.
