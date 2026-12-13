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

Coding agents can use the [Markdown index](./llms.txt) and
[installed-documentation workflow](./user-guide/agents/).

## Build crawlers

- [Inspect a website](./user-guide/inspect-a-website/)
- [Writing Code](./user-guide/writing-code/)
- [Selection and Extraction](./user-guide/extraction/)
- [Sessions and proxies](./user-guide/sessions-and-proxies/)
- [Async Crawling](./user-guide/async/)
- [Browser rendering](./advanced/browser/)
- [Signing & CAPTCHAs](./advanced/request-hooks/)
- [Agentic Spiders](./advanced/agentic/)

## Examples

[Browse examples](./examples/) by task: extract a listing, follow detail pages,
render JavaScript, or run an existing crawler. For framework differences, see
[Scrapy and Webuse](./user-guide/vs-scrapy/).

## Run and maintain

- [Dashboard](./user-guide/dashboard/)
- [Validate crawl data](./user-guide/validate-data/)
- [Troubleshoot a crawl](./user-guide/troubleshooting/)
- [Keep crawlers running](./user-guide/persistent-operation/)
- [Settings](./user-guide/settings/)
- [Monitoring agent](./user-guide/monitoring-agent/)
- [Crawl State](./advanced/state/)
- [Frequently Asked Questions](./user-guide/faq/)

## Deploy

- [Self-managed deployment](./user-guide/deployment/)
- [Webuse Cloud](./user-guide/cloud/)

## Reference

- [CLI Reference](./references/cli/)
- [API Reference](./references/)

## Contributing

- [Architecture Overview](./advanced/overview/)
- [Engine Internals](./advanced/engine/)
- [Spider Internals](./advanced/spider/)
- [CLI Internals](./advanced/cli-internals/)
- [Harness Internals](./advanced/harness-internals/)
- [Monitoring Architecture](./advanced/monitoring/)
- [Package Release](./advanced/package-release/)
- [Documentation checks](./advanced/documentation-checks/)
- [Vendor Catalog](./references/vendor-catalog/)
