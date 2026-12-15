---
title: "FAQ"
---

## Why do I need webuse? Isn't curl_cffi enough?

Downloading is only one part of scraping. Real crawls also need parsing,
deduplication, item validation, item storage, scheduler state, and deployment
conventions.

All of the extra stuff are not hard, but you will reinvent them for each of your
crawler projects, that's why a framework is needed.

And yes, Codex/Claude can write that for you, but isn't that your own home-grown
framework? So nowadays, framework is no longer the code you could've write, it's the
coding convention that you will follow.

## How does webuse compare to Scrapy?

See [Scrapy vs Webuse](../vs-scrapy/) for details. Shortly put:

* webuse borrows useful Scrapy conventions, such as spiders and item pipelines.
* webuse is built from the ground up around `curl_cffi` and Pydantic.
* webuse supports Python spiders and YAML spider configs.

[Convert your Scrapy project](../convert-scrapy) to use the Webuse framework.
To keep running the original spider, see [Custom crawl commands](../../advanced/custom-commands#scrapy-spider).

## Can I use BeautifulSoup or another parser?

Yes, but webuse's built-in `Document` and `Element` helpers are the default
path. They keep CSS, element selection, and lazy parsing behavior aligned.

## Why not provide every Scrapy middleware?

Most Scrapy middlewares are downloader-focused. Since webuse builds around
`curl_cffi`, common transport behavior such as proxies, cookies, TLS
fingerprints, impersonation, and redirects already maps directly to request
options.

And actually we don't think middleware is a good mental model, lifecycle customization
is handled through signals and pipelines.

## Is webuse breadth-first or depth-first?

The default in-memory queue is FIFO, so crawls are breadth-first by default.
The queue abstraction is explicit, so other queue implementations can choose a
different policy.

## How do I deploy webuse?

Recommended deployment paths:

* `webuse serve` for local development
* Docker Compose for simple server jobs
* Kubernetes `CronJob` for scheduled production crawls
* Webuse Cloud deployment when you do not want to operate infrastructure

See [Deployment](../deployment/) for these self-managed workflows and
[Webuse Cloud](../cloud/) for the managed offering's scope and availability.

## Why curl_cffi instead of requests, or httpx?

The main reason is impersonation. Many targets care about TLS and HTTP
fingerprints, not just headers. `curl_cffi` exposes those features while
still giving webuse sync and async HTTP surfaces.

Webuse Agent also provides [`browser_fetch`](../../references/agent/#tools), using
[brimp](https://github.com/lexiforest/brimp) with WebKit to inspect JavaScript-rendered
pages. Crawlers continue to use their configured HTTP or browser code.

## How can I export JSON?

Use JSON Lines through `-o output.jsonl` or the `JsonlPipeline`. JSONL is
one JSON object per line, which is easier to stream than a single JSON array.

Local pipelines produce portable JSONL, CSV, and SQLite outputs. The dashboard
offers original output files for download. See [Webuse Cloud](../cloud/) for
the managed offering's portability goals and service information.

## Can I use a local model?

Yes. Webuse discovers local services such as Ollama and LM Studio, or you can
configure an endpoint explicitly. Check [Model compatibility](../settings/#model-compatibility):
Webuse Agent and Python model calls require different API protocols.

## Will the LLM monitor my crawlers?

Yes. The [monitoring agent](../monitoring-agent/) investigates execution evidence and posts
advice while the local server is running. Background checks use read-only tools;
they do not edit code, run crawlers, or change schedules.

Webuse can change global settings when you ask. Open the project's
**Agent** tab to fix code or operate a crawler. Fixed cron schedules are available;
LLM-controlled scheduling of future executions remains planned.

## What is an agentic crawler?

[`AgenticSpider`](../../advanced/agentic/) uses an LLM during an execution to choose links,
inspect pages, and assemble validated records. The engine stops when the request
queue is empty and no request is active. You declare the goal, output model,
and total token budget; tools are Python calls inside the
crawler. AI-generated code alone is not this runtime mode.

## When should I use YAML config and when should I use Python?

Start with the smallest surface that fits:

1. command line options
2. YAML config
3. Python spider code

Use Python when extraction, routing, item cleanup, or start URL loading needs
custom control flow. YAML spiders can already cover common multi-page
cases with page-local follow rules, follow `page_type` values, and named item
extractors under `pages.<page_type>.extract`.

## How do I reduce bans?

Be polite and scrape only the information you need at the minimum practical
request volume. The main technical factors are usually proxy quality and client
fingerprinting, including TLS, HTTP/2, JavaScript, and behavior signals.

For solving client chanllenges, see [Signing & Captchas](../../advanced/request-hooks/).
