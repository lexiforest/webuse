---
title: "Repeat and recover"
description: "Compare a fresh crawl, checkpoint resume, and recurring dashboard execution."
---

Use the original [catalog project](../catalog/) and keep the fixture site
running. If you tried the selector-repair recipe, restore the original catalog
URL and `.price` selector first.

[Resume and schedule the crawl with Webuse Agent](../#resume-and-schedule-a-crawl).

## Finish a partial crawl

From the checkout root:

```bash
cd examples/cookbook/catalog
webuse crawl --spider catalog --max-requests 1 -o products.jsonl
```

Expect **two records**, `p1` and `p2`. The first page discovered the next URL,
but the request budget left it queued in SQLite state. Resume that checkpoint:

```bash
webuse crawl --spider catalog --resume -o products.jsonl
```

Now expect **four records**, with each ID `p1` through `p4` appearing once.
Resume skips the completed listing page and appends the next page's records.
Keep the same output path, project files, and state directory. Starting a new
crawl first would replace the latest checkpoint.

This is a deterministic way to exercise the same unfinished-request recovery
used after interruption. A completed checkpoint has no more work; resuming it
does not recrawl the site. Failed requests are terminal for resume and require
a fresh crawl to retry.

## Start a new observation

Run without `--resume`:

```bash
webuse crawl --spider catalog --max-requests 2 -o products.jsonl
```

Expect **four records**, not eight. A normal CLI run replaces the `-o` file and
starts from the seeds. Default request dedupe is per run, so both pages can be
visited again. To retain separate observations, choose separate output files:

```bash
webuse crawl --spider catalog --max-requests 2 -o observation-2.jsonl
```

## Repeat on a schedule

Copy the catalog project into a [registered dashboard workspace](../../user-guide/dashboard#create-a-dashboard-workspace).
Keep `crawl_command` empty for the default Webuse runner. Configured pipelines
require Pydantic items. Create `spiders/product.py`:

```python
from pydantic import BaseModel


class Product(BaseModel):
    id: str
    title: str
    price: str
```

In `spiders/catalog.yaml`, add `item_model: spiders.product.Product` under
`pages.default.extract.products`, alongside `item_css` and `fields`. Then add
this top-level output pipeline:

```yaml
pipelines:
  - type: jsonl
    path: data/{execution_id}/products.jsonl
```

Add `cron: "0 * * * *"` to the root `webuse.yaml` for hourly UTC executions.
Run once manually and verify four records in **Data → Files** before leaving
the schedule enabled. Each execution receives its own output directory.
Both the dashboard service and this fixture server must remain running.

## Recovery limits

SQLite state and output files are separate commits. An interrupted request can
be replayed and emit duplicate records. Keep stable item IDs and use an
idempotent destination when duplicate writes matter. Live browser sessions,
cookies changed during a run, Python variables, and model memory are not restored.

Do not run two processes against the same checkpoint. Webuse dashboard pause
and resume apply to full executions with the default runner and SQLite state,
not custom commands or agent samples. See [Crawl State](../../advanced/state/)
for dedupe windows and recovery behavior.
