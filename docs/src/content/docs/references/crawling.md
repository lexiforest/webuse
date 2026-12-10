---
title: "Crawl functions and spiders"
description: "Entry points, defaults, callbacks, and per-execution behavior."
---

Import `crawl`, `acrawl`, `Spider`, and `AsyncSpider` from `webuse`. Direct Python
calls do not require a project directory; the [CLI](../../cli/crawl/) does.

## crawl and acrawl

`crawl(seeds, **options)` returns `CrawlResult`.
`await acrawl(seeds, **options)` returns the same result type. `seeds` accepts
one URL, a list of URLs, or a list of `CrawlRequest` objects.

| Keyword | Default | Contract |
| --- | --- | --- |
| `extract` | `None` | Extraction mapping or response callback; overrides `pages` extraction when supplied. |
| `follow` | `None` | Follow rules or callbacks; overrides `pages` follow rules when supplied. |
| `pages` | `None` | Named page types with extraction, follow rules, and optional URL patterns. |
| `max_depth` | `0` | Maximum link hops from seeds; zero permits seeds only. |
| `max_requests` | `None` | Request budget; not a count of every redirect or browser asset. |
| `concurrency` | `10` | Concurrent crawl work. |
| `per_domain` | `None` | Per-domain concurrency limit; when set, must be positive. |
| `dedupe` | `True` | SQLite request dedupe with a per-run window; accepts a configuration mapping. |
| `allowed_domains` | `None` | Allowed domains for follow admission; include ports where applicable. |
| `robots_txt` | `False` | Whether to check robots rules. |
| `user_agent` | `"webuse"` | Name used for robots matching, not the HTTP impersonation profile. |
| `client` | `None` | Injected `Client` or `AsyncClient`; caller owns its lifetime. |
| `request_defaults` | `None` | curl_cffi settings for an engine-created client. |
| `on_error` | `None` | Error callback receiving `(exception, request)`. |
| `request_queue`, `request_seen` | `None` | Custom sync/async queue and seen-state implementations. |
| `request_hasher` | `None` | Custom request identity implementation. |
| `signals` | `None` | `SignalBus`; see [Signals](../signals/). |
| `resume` | `False` | Restore unfinished SQLite work; incompatible with a custom request queue. |

Callback results can contain records and `CrawlRequest` follow-ups, including
iterables mixing both. A string is not automatically a follow-up request. Use
`response.follow(...)` to construct one. See [Models and results](../models/)
for `CrawlResult`, statistics, and request fields.

```python
import webuse


def parse(response):
    response.raise_for_status()
    title = response.find(css="title")
    return {"title": title.text() if title is not None else None}


result = webuse.crawl(
    "http://127.0.0.1:8765/catalog/",
    extract=parse,
    max_requests=1,
    dedupe=False,
)
assert not result.errors
assert result.items == [{"title": "Catalog, page 1"}]
```

This example uses the [local fixture site](../../examples/#start-the-fixture-site).
Ordinary runs normalize URLs before dedupe, enforce follow scope/depth, and
aggregate responses and records in memory. A file pipeline does not turn
`CrawlResult` into a constant-memory streaming API.

## Spider and AsyncSpider

`Spider(**overrides).run(**overrides)` and
`await AsyncSpider(**overrides).run(**overrides)` compile settings, run the
engine, and manage pipelines. Constructor overrides must name existing spider
attributes. Run overrides apply to that execution without rewriting the class.

| Attribute or hook | Purpose |
| --- | --- |
| `name`, `start_urls` | Spider identity and seeds. |
| `start()` | Supply seeds dynamically; async spiders can await an async implementation. |
| `parse(response)` | Return/yield records and requests. Default implementation applies declarative extraction. |
| `routes` | Map request page types to callback names or callables. A `parse_<page_type>` method is the next fallback; declarative extraction for that type can use `parse`. An otherwise unknown type raises `SpiderError`. |
| `on_error(exc, request)` | Inspect engine-reported request failures. |
| `pages`, `extract`, `follow` | Declarative rules or Python callbacks. |
| `item_model` | Pydantic class or import path used for pipeline item validation. |
| `pipelines` | Per-spider processing chain; `run(pipelines=...)` overrides it. |
| `spider_config_path`, `spider_config` | Spider YAML path or validated configuration. |
| `project_dir`, `config_path` | Project root and root configuration path. |
| `signals` | Spider lifecycle and processing subscriptions. |

Spiders also expose the crawl settings listed above, such as `max_depth`,
`max_requests`, and `request_defaults`. Inherited project defaults differ from
bare function defaults; use [configuration precedence](../config/#settings-precedence)
to determine effective values. `AsyncSpider` accepts sync and async pipelines;
`Spider` requires sync hooks.

## Errors and recovery

HTTP response status alone is not application validation. Call
`raise_for_status()` in Python callbacks when needed and validate records.
Inspect both returned `errors` and raised exceptions: request failures may be
collected, while parsing, pipeline, configuration, and signal errors can propagate.
Handle raised exceptions as well as checking `errors` on a returned result.

`IgnoreRequest` skips processing; `CloseSpider(reason)` requests a stop. These
are distinct from `DropItem`, which stops one item's pipeline chain. See
[Errors](../errors/). Checkpoint resume restores queued work, not Python objects,
browser sessions, or model memory; see [Crawl State](../../advanced/state/).
