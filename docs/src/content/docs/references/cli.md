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
| [`serve`](../../cli/serve/) | Start the UI, Webuse Agent, scheduler, and execution manager. |
| [`mcp`](../../cli/mcp/) | Connect an existing coding agent to the local dashboard. |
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
or [Build with the Agent](../../user-guide/webuse-agent/) for a guided example.

## Output conventions

| Command | Default output |
| --- | --- |
| `create`, `gen` | One compact JSON line describing generated files. |
| `fetch` | Raw response text; selection/metadata/JSON modes produce structured output. |
| `crawl` | No built-in stdout record stream; save through `-o` or spider pipelines. |
| `serve` | Startup information and server output while running. |
| `mcp` | MCP protocol messages on stdout, diagnostics on stderr. |
| `websocket` | Compact JSON lines after collecting the requested messages. |
| `telemetry` | Indented JSON snapshot. |

Structured fetch output is indented by default; `--jsonl` or `--csv` changes it.
Do not assume every command emits JSONL or changes formatting based on whether
stdout is a terminal. Fetch and WebSocket transport flags are documented in
[Shared request options](../../cli/request-options/).

## Exit behavior

| Status | Meaning |
| --- | --- |
| `0` | Command completed according to its own contract; not proof of valid records. |
| `1` | Common validation/runtime failure, a fetch with HTTP status 400+, or a crawl with recorded errors. |
| `2` | argparse usage error, such as an unknown option or missing required argument. |

There is no stable numeric code for each exception type. Unhandled failures can
print a traceback. Process signals and `serve` have additional exit behavior;
see the command's reference. All commands accept `-h` / `--help`.

Environment overrides are listed in [Environment variables](../environment/).
