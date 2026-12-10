---
title: "webuse"
---

`webuse` is a scraping agent built around `curl_cffi` and [pi](https://pi.dev).
Bring a crawler or build one, validate its records locally, then run and monitor it
from the same workspace.

## Choose your starting point

Start with [Installation](./user-guide/installation/), then choose how to build:

| Starting point | Guide | What you will do |
| --- | --- | --- |
| Describe a crawler | [Build with Harness](./user-guide/harness/) | Describe the data, inspect generated files, and validate a sample. |
| Use Codex, Claude, or your editor | [Build with code](./user-guide/build-with-code/) | Load the crawler skill, create a project, and test YAML or Python code. |
| Bring a Scrapy project or script | [Run existing code](./user-guide/existing-code/) | Keep your crawler and run it through a custom command; conversion is optional. |

All three paths produce editable files on disk. The [Dashboard](./user-guide/dashboard/)
runs saved projects, exposes logs and output files, and manages recurring schedules.

For the managed offering, see [Webuse Cloud](./user-guide/cloud/), including its
service scope and availability. Local use requires no Cloud account.

Use [CLI Reference](./references/cli/) for commands and
[API Reference](./references/) for configuration and crawler APIs.

## User Guide

- [Installation](./user-guide/installation/)
- [Build with Harness](./user-guide/harness/)
- [Build with code](./user-guide/build-with-code/)
- [Run existing code](./user-guide/existing-code/)
- [Writing Code](./user-guide/writing-code/)
- [Dashboard](./user-guide/dashboard/)
- [Async Crawling](./user-guide/async/)
- [Selection and Extraction](./user-guide/extraction/)
- [Deployment](./user-guide/deployment/)
- [Webuse Cloud](./user-guide/cloud/)
- [Scrapy and Webuse](./user-guide/vs-scrapy/)
- [Frequently Asked Questions](./user-guide/faq/)

## References

- [Harness](./references/harness/)
- [Command Line](./references/cli/)
- [Configuration Reference](./references/config/)
- [Item Pipeline](./references/pipelines/)
- [Signals](./references/signals/)
- [Agentic Runtime](./references/agentic/)

## Advanced Usage

- [Agentic Spiders](./advanced/agentic/)
- [Signing & CAPTCHAs](./advanced/request-hooks/)
- [Crawl State](./advanced/state/)

## Contributing

- [Architecture Overview](./advanced/overview/)
- [Engine Internals](./advanced/engine/)
- [Spider Internals](./advanced/spider/)
- [CLI Internals](./advanced/cli-internals/)
- [Harness Internals](./advanced/harness-internals/)
- [Monitoring Architecture](./advanced/monitoring/)
- [Package Release](./advanced/package-release/)
