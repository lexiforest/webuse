---
title: "Webuse Agent examples"
description: "Try five prompts to collect a catalog, repair missing prices, resume a crawl, follow article links, and render JavaScript."
---

Start with a two-page catalog. You'll use the same crawler to fix a missing
field and finish an interrupted run. The article and JavaScript examples
each start a new project.

Already have a Scrapy project? Follow [Convert a Scrapy spider](./scrapy).

## Start the fixture site

[Install Webuse](../user-guide/installation), run `webuse serve`, and
[connect a model](../user-guide/webuse-agent#connect-a-model). Open another
terminal on the same machine and start the [sample site](https://github.com/lexiforest/webuse/tree/main/examples/cookbook/site):

```bash
git clone https://github.com/lexiforest/webuse.git
cd webuse
uv run --no-project python3 -m http.server 8765 --bind 127.0.0.1 --directory examples/cookbook/site
```

If you already have a checkout, run just the last command from its root.
Open `http://127.0.0.1:8765/catalog/` and check that you see two products
and a **Next** link. Leave the server running until you're done.

The **Framework** examples use the same site and run without a model.
Run their commands from the checkout root in a separate terminal.

## Collect a catalog

On **Home**, send this prompt:

```prompt
Build a Webuse spider named catalog for http://127.0.0.1:8765/catalog/. Collect each product's id, title, and price. Keep prices as displayed, including trailing zeros. Follow only the Next link and stay on this local site. Run a two-request sample and show me the IDs from each page.
```

Open **Data** and check for four distinct products.

| Page | ID | Title | Price |
| --- | --- | --- | --- |
| 1 | p1 | Field notebook | `12.50` |
| 1 | p2 | Travel mug | `18.00` |
| 2 | p3 | Desk lamp | `35.00` |
| 2 | p4 | Canvas bag | `22.00` |

If only `p1` and `p2` appear, ask the agent to check the logs for a request
to page 2. If it was skipped, check the next link and allowed host and port.
If it was fetched, check the [extraction rules](./catalog) on that page.

## Repair missing prices

A second version of page 1 uses a different price label in the HTML.
In the catalog project's **Agent** tab, ask for a diagnosis first.

```prompt
Test our current extraction against http://127.0.0.1:8765/catalog/changed.html without changing the saved start URL. Compare the first product with the original listing. Show me the HTML around the price before editing anything.
```

The price class changed from `.price` to `.unit-price`. If the crawler
misses prices, ask for a [selector repair](./repair-selector).

```prompt
Update only the price rule to support both layouts. Keep prices required and preserve the displayed decimals. Test the original and changed pages separately and show me each ID and price.
```

Both pages should return `p1` at `12.50` and `p2` at `18.00`. Rerun the
original two-page sample to check that `p3` and `p4` still appear.

## Resume and schedule a crawl

The catalog can finish before you click **Pause**. To leave the second page
queued, ask the agent to run the CLI with a one-request limit.

```prompt
Run the catalog spider from this workspace using the Webuse CLI. Limit it to one request and write the records to a new file called partial.jsonl. Show me the IDs in that file and stop there. Keep the SQLite checkpoint.
```

Expect `p1` and `p2`. Before starting another crawl, send:

```prompt
Resume that CLI crawl with --resume, using the same spider, workspace, and partial.jsonl output path. Show me the added IDs and check for duplicates.
```

The file should now contain all four IDs exactly once. For a paused dashboard
execution, ask the agent to [resume it by ID](../references/agent#tools).
Dashboard samples cannot be paused.

A [scheduled run](./repeat-and-recover#repeat-on-a-schedule) starts fresh.
To try one, ask:

```prompt
Run the catalog once from the dashboard. If it returns four unique products, schedule it for every hour on the hour in UTC and tell me the next run time.
```

Keep both servers running. When you finish testing, ask the agent to disable
the schedule and confirm that the project has no next run.

## Follow article links

Start a new project from **Home**. The index lists two articles, so fetching
the index and both detail pages takes three requests.

```prompt
Start at http://127.0.0.1:8765/articles/ and follow the two article links. Return one record per article with its id, title, publication date in YYYY-MM-DD format, and a list of paragraphs in reading order. Skip the index when emitting records. Test with at most three requests.
```

Check **Data** for two records, each with two paragraphs.

| ID | Title | Published | First paragraph | Second paragraph |
| --- | --- | --- | --- | --- |
| a1 | A small garden | 2026-01-01 | Start with herbs. | Water in the morning. |
| a2 | Collecting rainwater | 2026-01-02 | Use a covered barrel. | Check the filter. |

If the dates lack a year, ask the agent to check the `datetime` attribute
on each [article detail page](./articles).

## Render JavaScript

Check the [browser requirements](../references/agent#tools), then start a
new project from **Home**.

```prompt
Inspect http://127.0.0.1:8765/javascript/ over HTTP. Then render it in WebKit and wait for a quote's author to appear. Compare the number of quote elements in each version. Use Brimp to collect the text and author from each quote. Test one page without following links.
```

The original HTML contains the quote text inside a script but has **zero**
quote elements. The [rendered page](./javascript) has **two**. Check that
**Data** pairs “Measure twice.” with Avery and “Keep it simple.” with Robin.

When you're finished, stop the fixture server with **Ctrl+C**.
