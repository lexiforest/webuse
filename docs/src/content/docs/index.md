---
title: "webuse"
---

`webuse` is a crawler harness built around `curl_cffi` and [pi](https://pi.dev).

There are many ways to build a crawler with webuse:

- Write a simple yaml config file.
- Write a regular python based spider.
- Design your crawler with webuse harness.
- Let Claude/Codex generate a project for you.
- Run and monitor your spiders with the webuse dashboard.
- Import your existing project of other framework, such as Scrapy.

With the [hosted harness and deploying service](https://impersonate.pro/webuse), you
get even more:

- Integrated proxy services
- Integrated captcha servcies
- An isolated cloud developing environment

Start with [Quick Start](./user-guide/harness/) if you are new to the project. Use
[CLI](./references/cli/) for command-line workflows, [Configuration Reference](./references/config/) for project and spider
configuration, and [Scrapy vs Webuse](./user-guide/vs-scrapy/) if you are coming from Scrapy or any other framework.

## User Guide

- [Quick Start](./user-guide/harness/)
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
