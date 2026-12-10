---
title: "Errors and control flow"
description: "Public exception types and the signals used to skip records or stop crawling."
---

Import these exceptions from `webuse`. All inherit from `WebuseError` directly
or through the parent shown below. Native transport, Python, and model-provider
errors can also propagate; `WebuseError` is not a catch-all for every failure.

| Exception | Parent | Meaning |
| --- | --- | --- |
| `WebuseError` | `Exception` | Base for Webuse-specific failures. |
| `ConfigError` | `WebuseError` | Invalid configuration file or value. |
| `NotConfigured` | `ConfigError` | Missing configuration or disabled component. |
| `SpiderError` | `WebuseError` | Invalid spider definition, option, or target. |
| `ExtractionError` | `WebuseError` | Extracted value violates its contract, such as a missing required field. |
| `LlmSelectionError` | `WebuseError` | Invalid model-generated element selection. |
| `PipelineError` | `WebuseError` | Invalid pipeline setup, item, or processing. |
| `PipelineStateError` | `PipelineError` | Pipeline used before it is open. |
| `SignalError` | `WebuseError` | Signal dispatch cannot complete. |
| `DropItem(message="", log_level=None)` | `PipelineError` | Drop one item from its pipeline chain. |
| `IgnoreRequest` | `WebuseError` | Skip processing a request or response. |
| `CloseSpider(reason="cancelled")` | `WebuseError` | Request that the crawl stops; reason is stored on the exception. |

Returning `None` from a pipeline also drops that item. Other pipeline errors
indicate failure and can stop the crawl. Catch only errors your application can
recover from; do not convert every exception into an empty dataset.

HTTP errors are separate: a returned response with status 403 is not itself a
Python exception. Call `response.raise_for_status()` when your parser requires
a successful status, and check that the response actually contains expected data.
For operational diagnosis, see [Troubleshoot a crawl](../../user-guide/troubleshooting/).
