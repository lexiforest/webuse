---
title: "Dashboard"
description: "Run a crawler, inspect its results, and set up a recurring schedule."
---

This tutorial takes you through running a saved crawler, checking its logs and
records, and scheduling its next executions. Start with a project you have created and
tested using [Webuse Agent](../webuse-agent/), [code](../build-with-code/), or
[Scrapy conversion](../convert-scrapy).

For an overview across projects, open **Stats**. Choose 24 hours, 7 days, or 30 days
and optionally filter by project. Sample crawls are excluded unless you enable
**Include sample crawls**. The page shows execution outcomes, records collected,
current activity, project summaries, and issues that link to logs or monitoring.
Failure rate excludes cancelled runs; current activity is independent of the time range.

Paginated views offer **10, 20, 50, or 100 per page** and a **Page** input with
**Go**. Changing the page size or filter returns to page 1. Projects, executions,
previews, and Stats tables load the requested page from the server. Original-file
downloads include the bytes present when the download starts.

## 1. Open Your Project

Start the local service:

```bash
webuse serve
```

The browser opens at `http://127.0.0.1:2951/` by default.

Click **Projects** in the sidebar to find your crawler.
The individual sidebar entries reopen each project's agent conversation. If you have just changed
its code, open **Files**, review the files, and click **Save files** before
running it. Manual and scheduled executions use the current files on disk.

Expand `.webuse/` in **Files** to inspect execution checkpoints, diagnostics,
metrics, logs, crawl state, and saved selectors. Runtime files are read-only.
Use **Refresh** to reload a text preview. For binary files such as SQLite
databases, the explorer shows the file size. You can still edit your own
files, such as `.webuse/notes.md`.

![The Book catalog row shows its daily schedule and the Run, Executions, and Edit actions.](/screenshots/agent/06-run-and-schedule.png)

### Create a dashboard workspace

Projects created with Webuse Agent or [converted from Scrapy](../convert-scrapy)
already have a workspace. For a crawler you built outside the dashboard:

1. Click **+** beside **Projects**, enter a project name such as `Book Catalog`,
   and click **Create project**.
2. Find the workspace path beside the project tabs. For this example, the
   default path is `~/webuse-projects/book_catalog`.
3. Copy your source and dependency manifests there. Merge your spider
   registrations and settings into the generated `webuse.yaml`. Install the
   dependencies in the workspace and configure credentials separately.

Creating the project registers it with the dashboard. Copying a directory
under `~/webuse-projects` alone does not register it. The dashboard runs the
workspace copy, so make subsequent edits there.

Webuse initializes Git unless the workspace is inside an existing repository.
It adds ignore rules for secrets, environments, caches, crawl data, state, and
logs. It leaves staging and commits to you.

## 2. Run the Crawler

For request counts, item totals, and charts, [set up Prometheus](../prometheus)
before starting the crawl. Logs and saved records work without it.

Open your project's **Run** tab, then click **Run** to queue the saved project
files. The tab shows that project's execution history with **Monitor**, **Logs**,
and **Data** links. Save pending file changes first. Opening the tab does not
start a crawl.

You can also click **Run** beside your crawler on the **Projects** page. This
opens the **Executions** page. Both execution lists update automatically.

Follow its **Status**:

| Status | What it means |
| --- | --- |
| `queued` | Waiting for an available execution slot. |
| `running` | The crawler is executing. |
| `succeeded` | The crawl finished successfully and its records are available. |
| `failed` | The execution failed; open its logs to investigate. |
| `cancelled` | The execution was cancelled or interrupted. |

To stop a queued or running job, click **Cancel** on its row. To see only this
project's execution history, return to **Projects** and click **Executions** beside it.

![Executions page showing completed runs with Monitor, Logs, and Data actions.](/screenshots/agent/09-executions.png)

## 3. Check the Logs and Records

Execution views use `/executions/ID/monitor`, `/executions/ID/logs`, and
`/executions/ID/data`, accessible from **Executions**.

Click **Monitor** on an execution's row to open its monitoring dashboard. The header
shows the status, trigger, and start time. Use **Panels**
to enable or disable built-in panels for this project, or **Restore defaults** to
reset the selection. Panel order is fixed.

The dashboard includes progress, throughput, HTTP health, extraction/pipeline outcomes,
data quality, and logs. Resources and insights are optional. Crawler LLM usage is
marked unavailable until that instrumentation exists; agent usage is separate.

![Monitor shows 2 completed requests, 40 items processed, no request errors, and 5 seconds elapsed.](/screenshots/agent/11-monitoring.png)

Use the shared time range and refresh controls, or drag a chart's time slider to
filter charts and logs. Data quality uses the execution's bounded preview (at most
100 items / 1 MiB). Blank charts explain when telemetry is missing rather than showing zeros.

If the charts are blank, [check the metrics connection](../prometheus#if-the-charts-are-blank).
See [Monitoring Architecture](../../advanced/monitoring) for the available
metrics and instrumentation limits.

Click **Logs** on the execution's row to read its output. For a failed execution, look for an
error message that explains what went wrong. You can take that message back to
Webuse Agent and ask for help fixing the crawler.

Execution logs are plain text in `PROJECT/.webuse/logs/EXECUTION_ID/`, with numbered
segments such as `000000000001.log`. Each line has a UTC timestamp and its
`stdout` or `stderr` stream. The view opens recent output, follows new lines,
and supports text search and loading older batches without reading entire files
into memory.

In **Files**, expand `.webuse/logs/<execution-id>/` to open a log segment read-only.
Use **Refresh** to see new lines on the current page. Saving project files
leaves logs untouched.

Rotation defaults to **10 MiB per segment and five retained segments per
execution** (including the active file). Rotation deletes the oldest segments;
the view reports when history has expired. This bounds each execution's logs,
not total storage across all executions. Override the limits before starting:

```bash
WEBUSE_LOG_MAX_BYTES=20971520 WEBUSE_LOG_MAX_FILES=10 webuse serve
```

`WEBUSE_LOG_MAX_BYTES` accepts 65,536–1,073,741,824 bytes;
`WEBUSE_LOG_MAX_FILES` accepts 1–1,000 files. Changes apply when an execution's
log writer opens, including after resume. Long output lines are split into
bounded chunks. Add `/.webuse/logs/` to your project's `.gitignore`.

On startup, Webuse moves numbered log segments for registered executions from
`logs/<execution-id>/` to `.webuse/logs/<execution-id>/`. Custom log paths stay in
place. Existing SQLite logs move into these files using the configured
rotation and retention limits. After the retained files are verified, the old
log table and its indexes are removed. Failed migrations keep the database
logs and can be retried. Agent conversations and Pi session state remain in SQLite.

![Logs view showing output from the selected crawler execution.](/screenshots/agent/10-logs.png)

Click **Data** on the execution's row to inspect the bounded **Preview** and original
output **Files**. Click a filename to download it. Files and previews remain available
after failure or cancellation; a preview is not the complete dataset. Check a few
records against the source website: are the expected fields
present, and do their values look correct? A successful execution can still extract
incomplete or incorrect data.

![Data shows the books.jsonl download and a preview of book titles, prices, availability, and links.](/screenshots/agent/04-test-and-refine.png)

If you need to change the crawler, return to **Projects**, click **Edit**, and
make the change in Webuse Agent or the file editor. Save editor changes, test a sample,
and run it again. Edits can affect queued or running jobs; use Git for code history.

Samples requested in Webuse Agent also appear in the dashboard and use the same working files.

To run a script with its own entry point, see
[Custom crawl commands](../../advanced/custom-commands).

## 4. Set a Schedule

Edit `webuse.yaml` in **Files** or your own editor, or ask the agent to update the
schedule. For an hourly execution:

```yaml
cron: "0 * * * *"
```

Save the file. The **Schedule** column on **Projects** reflects the file's value.
All schedule times use UTC. Omit `cron` or set it to an empty string to disable
future scheduled executions; use **Cancel** for jobs already queued or running.
The project **Settings** tab contains only the display name. New projects derive
a snake_case folder from their initial name (`My Crawler` → `my_crawler`).
Renaming the project keeps its existing workspace path.

## 5. Keep Scheduled Executions Active

Leave `webuse serve` running and keep the computer awake for scheduled crawls.
You can close the **Agent** tab or the browser. The service keeps running. Pressing
**Ctrl+C** in the service terminal stops it and interrupts active crawls.

Reopen the dashboard to check the latest executions, logs, and records. For deployment
on a machine that stays running, see [Deployment](../deployment/).
