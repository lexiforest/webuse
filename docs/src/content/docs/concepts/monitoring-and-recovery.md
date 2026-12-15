---
title: "Monitoring and recovery"
description: "Investigate missing records, test a repair, and decide whether to resume a crawl or run it again."
---

Yesterday the bookstore crawler returned 40 books. Today it returned 20.
Both executions say **Succeeded**. Did the crawler miss a page, or did
it miss books on a page it fetched?

## Compare two runs

Open **Executions** and choose two full runs of the same spider with the
same limits. A small agent sample can look like a drop in coverage.
Check **Data → Files** for the actual output. **Preview** shows only a
sample of the records.

| What changed? | What to check next |
| --- | --- |
| Two listing pages fetched yesterday, one today | Find the second URL in **Logs**. If the crawler never requested it, inspect the Next link, allowed domains, and request limit. |
| Both pages fetched, half the records saved | Compare a missing book with the HTML the crawler received. Check the product selector and any rejected items. |
| Both pages fetched, all titles present, prices blank | Inspect the price field on a single book. A selector can stop matching even when the page returns HTTP 200. |

With [Prometheus configured](../../user-guide/dashboard#3-check-the-logs-and-records),
**Monitor** shows request and item counts over time. Logs and output files
are available without Prometheus.

## Ask for a diagnosis

The optional [monitoring agent](../../user-guide/monitoring-agent) can flag a
drop in records and post advice in the home conversation. Its investigations
are read-only. To work on a repair, open the project's **Agent** tab.

```prompt
Compare the last two full runs. Which listing pages did each fetch? Pick one missing book and trace it from the response to the saved output. Show me where it disappeared before changing any files.
```

If a selector broke, ask the coding agent to test the change on both the
affected page and a page that still worked. Check the recovered titles and
prices, then [validate the records](../../user-guide/validate-data) for
duplicates.

## Resume or run again?

**Resume unfinished work.** If you paused a full dashboard crawl after
page one, ask the agent to resume that execution by ID. With the default
Webuse runner and SQLite state, it keeps the existing output and continues
queued or interrupted requests. For a CLI crawl, use
[`--resume`](../../advanced/state#recovery-and-concurrency) with the same
spider and output path.

**Start a fresh run after a repair.** A completed checkpoint skips pages
already processed. If page two returned 20 books and the broken selector
extracted none, resuming won't revisit it. Start a new execution to apply
the corrected rule. A fresh run also lets you retry failed requests.

An interrupted request can run twice if it wrote records before Webuse
saved its progress. Compare stable IDs or product URLs to catch duplicates.
Try [resuming a two-page crawl](../../examples/#resume-and-schedule-a-crawl)
to see which records get added.
