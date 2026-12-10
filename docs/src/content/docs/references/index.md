---
title: "API Reference"
description: "Crawler configuration, Python extension points, and Harness interfaces."
---

Look up configuration fields, Python extension points, and the tools available
to Harness. For a complete crawler walkthrough, start with
[Writing Code](../user-guide/writing-code/).

## Crawler APIs

| Reference | Contents |
| --- | --- |
| [HTTP clients](./http/) | Request helpers, reusable sessions, transport options, and ownership. |
| [Response, Document, and Element](./documents/) | Lazy parsing, selection, values, and follow-up requests. |
| [Crawl functions and spiders](./crawling/) | Entry points, callbacks, defaults, and execution behavior. |
| [Models and results](./models/) | Request, rule, result, and statistics fields. |
| [Errors and control flow](./errors/) | Public exceptions, item drops, skips, and stop requests. |
| [Configuration](./config/) | Project and spider YAML, page rules, request options, and precedence. |
| [Environment variables](./environment/) | Runtime paths, model overrides, and execution variables. |
| [Item pipelines](./pipelines/) | Validate, transform, deduplicate, and save records. |
| [Signals](./signals/) | Lifecycle hooks, async handlers, and crawler metrics. |
| [Agentic runtime](./agentic/) | Model-selected crawl tools, working memory, and limits. |

## Harness and services

| Reference | Contents |
| --- | --- |
| [Harness](./harness/) | Tools, model requirements, execution limits, and sessions. |
| [Protection detection](./protection-detection/) | Interpret access failures and challenge evidence. |
| [Usage telemetry](./telemetry/) | Collected fields, controls, and the receiving-endpoint contract. |

For terminal commands, use the [CLI Reference](./cli/).
