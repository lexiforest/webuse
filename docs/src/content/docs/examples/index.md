---
title: "Examples"
description: "Find a crawler example for the task you want to complete."
---

These examples live in the guides below. Start with
[Installation](../user-guide/installation/) if you have not installed Webuse.

| Task | Example | What it demonstrates |
| --- | --- | --- |
| Extract titles from a listing | [One-page book crawler](../user-guide/build-with-code/#write-it-yourself) | Repeated items, attribute extraction, and a bounded JSONL sample. |
| Follow links and extract detail pages | [YAML extraction](../user-guide/writing-code/#define-extraction-in-yaml) | Listing and detail page rules in a crawler project. |
| Add custom parsing | [Python and YAML](../user-guide/writing-code/#custom-parsing-with-python-and-yaml) | Python callbacks alongside declarative crawl rules. |
| Extract JavaScript-rendered content | [Browser-rendered quotes](../advanced/browser/#a-spider-that-renders-quotes) | A browser-backed download hook; requires a supported browser runtime. |
| Let a model control the crawl | [Agentic books crawler](../advanced/agentic/) | A crawl goal, output schema, model setup, and result checks. |
| Keep an existing Scrapy crawler or script | [Run existing code](../user-guide/existing-code/) | A custom command and execution-specific output files. |
| Recover after an interrupted crawl | [Crawl recovery](../advanced/state/#recovery-and-concurrency) | Resume unfinished requests from SQLite state and append output. |

Check the records as well as the exit status when adapting an example. Once your
sample is correct, use the [Dashboard](../user-guide/dashboard/) for executions,
logs, output downloads, and schedules.
