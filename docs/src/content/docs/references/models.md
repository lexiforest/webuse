---
title: "Models and results"
description: "CrawlRequest, RequestOptions, FollowRule, CrawlResult, and CrawlStats fields."
---

Import `CrawlRequest`, `RequestOptions`, and `FollowRule` from `webuse`.
`CrawlResult` and `CrawlStats` are available from `webuse.models`. These are
Pydantic models; use `model_dump()` when you need their Python representation.

## CrawlRequest

| Field | Default | Meaning |
| --- | --- | --- |
| `url: str` | Required | Target URL. |
| `method: str` | `"GET"` | HTTP method used by the engine. |
| `options: RequestOptions` | New empty options | Per-request transport settings. |
| `page_type: str or None` | `None` | Select page rules or a spider route. |
| `depth: int` | `0` | Seeds start at zero; admitted follow-ups gain a hop. |
| `parent_url: str or None` | `None` | Set during follow admission. |
| `meta: dict` | New empty dictionary | Crawler metadata; not sent as HTTP headers or query parameters. |

Use `response.follow()` for relative URLs and request-option merging. Keep
checkpointed metadata and options serializable; file handles and callback
objects are not portable checkpoint state.

## RequestOptions

All transport fields default to `None` except `method="GET"` and
`extra_kwargs={}`. Supported fields are:

- `headers`, `cookies`, `params`, `data`, `json`, `files`, `auth`.
- `timeout`, `allow_redirects`, `max_redirects`.
- `proxy`, `proxies`, `proxy_auth`, `verify`, `cert`.
- `impersonate`, `ja3`, `akamai`, `extra_fp`, `default_headers`.
- `http_version`, `interface`, `referer`.

`to_request_kwargs()` removes `None` values and merges `extra_kwargs` last.
It does not include `method`; set `CrawlRequest.method` for the crawl request.
Use [HTTP clients](../http/) for transport behavior and client-level settings.

## FollowRule

| Field | Default | Meaning |
| --- | --- | --- |
| `css`, `llm` | `None` | Exactly one nonblank selector is required. |
| `all` | `True` | Select all matching links; false selects the first. |
| `attr` | `"href"` | Attribute containing the URL. |
| `source_page_type` | `None` | Restrict the pages on which this rule runs. |
| `page_type` | `None` | Assign the followed request's page type. |
| `include`, `exclude` | `None` | URL regex filters. |
| `same_domain` | `False` | Require the target domain to match the source. |
| `allowed_domains` | `None` | Additional allowed-domain set. |
| `max_depth` | `None` | Additional depth cap for this rule. |
| `predicate` | `None` | Python `(url, request) -> bool` filter. |

YAML page rules imply `source_page_type` from their page key. Use the
[configuration reference](../config/#pagespage_typefollow) for that form.

## CrawlResult

| Field | Default | Meaning |
| --- | --- | --- |
| `items` | `[]` | Aggregated records after spider pipelines where configured. |
| `pages` | `[]` | Collected HTTP responses. |
| `errors` | `[]` | Recorded failure dictionaries, including `url` and `error`. Not every exception is converted into this list. |
| `stats` | New `CrawlStats` | Request/discovery counters. |
| `visited` | Empty set | Normalized URLs admitted for execution, including attempts that may fail. |
| `close_reason` | `None` | Completion or stop reason when supplied by the engine. |
| `agent` | `None` | Agent run information for agentic crawling. |

Counts and response objects are not proof of valid extraction. Use explicit
record checks before relying on a run.

## CrawlStats

All counters begin at zero: `queued`, `fetched`, `followed_links`,
`skipped_duplicates`, `skipped_rules`, `skipped_robots`, and `skipped_ignored`.
`queued` counts admitted work; `fetched` counts obtained responses, not successful
business records. Redirects, robots fetches, browser assets, and explicit
network calls in custom code are not separate crawl requests in these counters.
