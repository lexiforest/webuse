---
title: "Existing Scrapy project"
description: "Run an unchanged Scrapy crawler with dashboard logs, output files, and schedules."
---

Run a conventional Scrapy project without converting its spider to Webuse.
The [complete example](https://github.com/lexiforest/webuse/tree/main/examples/cookbook/scrapy)
contains:

```text
pyproject.toml              # Scrapy dependency
scrapy.cfg
crawler/__init__.py
crawler/settings.py
crawler/spiders.py          # catalog spider with its own parse callback
webuse.yaml                 # Optional dashboard command
```

## Validate Scrapy directly

Start the [fixture site](../#start-the-fixture-site), then from the checkout root:

```bash
cd examples/cookbook/scrapy
uv sync
uv run --no-sync scrapy crawl catalog -O products.jsonl
```

`uv sync` installs Scrapy in the example's environment. The crawler follows one
next link and collects **four records**, IDs `p1` through `p4`. It uses Scrapy's
own downloader and selectors. For example:

```json
{"id":"p1","title":"Field notebook","price":"12.50"}
```

The standalone command works without a Webuse import or a model.

## Run through the dashboard

Create a workspace using [Run existing code](../../user-guide/existing-code/#create-a-dashboard-workspace).
Copy this project's source and dependency manifests into it, including
`scrapy.cfg`, `crawler/`, and the command from `webuse.yaml`. Run `uv sync`
inside the new workspace before its first execution.

```yaml
crawl_command: uv run --no-sync scrapy crawl catalog -O "$WEBUSE_DATA_DIR/products.jsonl"
```

This command uses a POSIX shell and requires `uv` on the server's PATH. It runs
from the workspace and writes into the execution-specific directory supplied
by Webuse. `-O` replaces the file for that execution. Click **Run**, then inspect
**Logs** and download `products.jsonl` from **Data → Files**.

The fixture must be reachable from the machine running the dashboard. Here,
`127.0.0.1` means that same machine; a container has its own loopback interface.

## Check the integration

Compare the downloaded file with the standalone result: four distinct product
IDs, with the same titles and prices. A missing Data preview is expected without
additional instrumentation; the output file is the complete result.

This fixture is naturally bounded to two pages. For a real Scrapy project,
configure limits in Scrapy before testing. Webuse does not automatically enforce
`WEBUSE_MAX_REQUESTS` inside a custom command, and custom commands cannot pause
or resume through Webuse. Add schedules only after validation; keep the server
running for scheduled jobs. Conversion remains an
[optional separate workflow](../../user-guide/existing-code/#optional-convert-scrapy-to-webuse).
