---
title: "Dashboard"
description: "Run a crawler, inspect its results, and set up a recurring schedule."
---

This tutorial takes you through running a saved crawler, checking its logs and
records, and scheduling its next executions. Start with a project you have created and
tested using [Harness](../harness/), [code](../build-with-code/), or an
[existing crawler](../existing-code/).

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

Expand **Projects** in the sidebar and select **All projects** to find your crawler.
The individual sidebar entries reopen each project's Harness conversation. If you have just changed
its code, click **Edit**, review the files, and click **Save files** before
running it. Manual and scheduled executions use the current files on disk.

Projects have no Type setting: YAML and Python files can coexist in the same
workspace, and the crawl command determines how they run. **Create project**
creates a named workspace with a Git repository and `.gitignore` rules for
environment secrets, caches, environments, crawl data, state, and logs. If the
workspace is inside an existing repository, Webuse uses that repository.
Creation does not stage or commit files. Built-in Git import is currently hidden;
previously imported workspaces remain usable.

### Convert an existing Scrapy project

Choose **Convert a Scrapy project** on **Projects** or **New project**. Enter the
source folder on the computer running Webuse, name the destination project, and
choose whether to preserve behavior or allow adaptations. **Review conversion**
shows the destination and files to copy, including exclusions.

**Convert with agent** copies the files into a new workspace and opens Harness
with the conversion request. The original folder stays unchanged. Git history,
installed environments, caches, and `.env` secrets are excluded. The new workspace
gets a fresh Git repository unless it belongs to a parent repository; copied
`.gitignore` rules are retained. Supply credentials
through runtime configuration. The agent checks all spiders and supporting code
using the migration skill, with focused validation rather than a required full
crawl. Review its changes, blockers, and unverified behavior before execution.

An empty project conversation also offers a conversion starter. To keep using
Scrapy without conversion, configure a [custom command](#custom-commands).

![Projects page listing saved crawlers and their run actions.](/screenshots/harness/06-run-and-schedule.png)

## 2. Run the Crawler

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

![Executions page showing completed runs with Monitor, Logs, and Data actions.](/screenshots/harness/09-executions.png)

## 3. Check the Logs and Records

Execution views use `/executions/ID/monitor`, `/executions/ID/logs`, and
`/executions/ID/data`, accessible from **Executions**.

Click **Monitor** on an execution's row to open its monitoring dashboard. The header
always shows execution status, duration, trigger, and preview sample count. Use **Panels**
to enable or disable built-in panels for this project, or **Restore defaults** to
reset the selection. Panel order is fixed.

The dashboard includes progress, throughput, HTTP health, extraction/pipeline outcomes,
data quality, and logs. Resources and insights are optional. Crawler LLM usage is
marked unavailable until that instrumentation exists; Harness usage is separate.

![Monitoring view showing a completed crawler's saved execution totals.](/screenshots/harness/11-monitoring.png)

Use the shared time range and refresh controls, or drag a chart's time slider to
filter charts and logs. Data quality uses the execution's bounded preview (at most
100 items / 1 MiB). Blank charts explain when telemetry is missing rather than showing zeros.

Configure Prometheus in **Settings → Monitoring**, which edits the global YAML file.
`WEBUSE_PROMETHEUS_URL` overrides the saved URL. Logs and saved
records work without Prometheus. See [Monitoring Architecture](../../advanced/monitoring/)
for Compose setup, available metrics, and instrumentation limits.

Click **Logs** on the execution's row to read its output. For a failed execution, look for an
error message that explains what went wrong. You can take that message back to
Harness and ask for help fixing the crawler.

Execution logs are plain text in `PROJECT/logs/EXECUTION_ID/`, with numbered
segments such as `000000000001.log`. Each line has a UTC timestamp and its
`stdout` or `stderr` stream. The view opens recent output, follows new lines,
and supports text search and loading older batches without reading entire files
into memory. Code editing excludes the project's `logs/` directory.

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
bounded chunks. Add `/logs/` to your project's `.gitignore`.

On startup, existing SQLite logs move into these files using the configured
rotation and retention limits. After the retained files are verified, the old
log table and its indexes are removed. Failed migrations keep the database
logs and can be retried. Harness conversations and Pi session state remain in SQLite.

![Logs view showing output from the selected crawler execution.](/screenshots/harness/10-logs.png)

Click **Data** on the execution's row to inspect the bounded **Preview** and original
output **Files**. Click a filename to download it. Files and previews remain available
after failure or cancellation; a preview is not the complete dataset. Check a few
records against the source website: are the expected fields
present, and do their values look correct? A successful execution can still extract
incomplete or incorrect data.

![Data view showing a completed quotes crawl and an extracted record.](/screenshots/harness/04-test-and-refine.png)

If you need to change the crawler, return to **Projects**, click **Edit**, and
make the change in Harness or the file editor. Save editor changes, test a sample,
and run it again. Edits can affect queued or running jobs; use Git for code history.

Samples requested in Harness also appear in the dashboard and use the same working files.

### Custom commands

Set `crawl_command` in the project's `webuse.yaml` to run existing Scrapy projects
or other code. Omit it or leave it empty for the default Webuse runner. For example,
on POSIX:

```yaml
crawl_command: scrapy crawl books -o "$WEBUSE_DATA_DIR/books.jsonl"
```

Commands run from the project workspace. Write output files under `WEBUSE_DATA_DIR`
(`PROJECT/data/<execution_id>/`) for listing and streaming download in **Data**.
Files are never read into SQLite. Webuse crawls separately send a bounded preview
(up to 100 items / 1 MiB); a missing preview does not mean empty output. Execution
metrics stay in Prometheus. Dependencies must already be installed. Harness samples pass
`WEBUSE_MAX_REQUESTS`, which custom code must enforce, and have a 60-second deadline.

## 4. Set a Schedule

Edit `webuse.yaml` in **Files** or your own editor, or ask Harness to update the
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
You can close the browser or Harness; the service continues running. Pressing
**Ctrl+C** in the service terminal stops it and interrupts active crawls.

Reopen the dashboard to check the latest executions, logs, and records. For deployment
on a machine that stays running, see [Deployment](../deployment/).
