---
title: "CLI Reference"
description: "Commands for creating, inspecting, running, and managing crawlers."
---

Use `webuse` from your terminal to create crawler projects, inspect pages, run
spiders, and start the local dashboard. Add `--help` to any command to see its
available options.

| Command | Purpose |
| --- | --- |
| [`create`](../../cli/create/) | Create a crawler project. |
| [`gen`](../../cli/gen/) | Generate and register a spider in an existing project. |
| [`fetch`](../../cli/fetch/) | Inspect one page and extract values with CSS or a model. |
| [`crawl`](../../cli/crawl/) | Run registered spiders and save their records. |
| [`serve`](../../cli/serve/) | Start the UI, Harness, scheduler, and execution manager. |
| [`websocket`](../../cli/websocket/) | Send and receive WebSocket messages. |
| [`telemetry`](../../cli/telemetry/) | Inspect or change usage telemetry preferences. |

## A project workflow

```bash
webuse create books_project
cd books_project
webuse gen books https://books.toscrape.com/
webuse crawl --spider books --max-requests 3
```

Generation creates starter files; customize them to extract the data you need.
See [Writing Code](../../user-guide/writing-code/) for the complete walkthrough,
or [Quick Start](../../user-guide/harness/) to build a crawler with Harness.
