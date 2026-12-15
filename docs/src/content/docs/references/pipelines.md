---
title: "Item Pipeline"
description: "How spiders create item pipelines, process records, and manage resources."
---

The item pipeline owns item validation, transformation, and delivery. Spiders connect
pipelines to response parsing.

The typical usage patter for item pipeline is content cleaning and storage.

Source code: `src/webuse/pipelines/`

## Built-in options

Use these keys on an entry in the spider's `pipelines` list. Async spiders select
the async implementation of the same `type`; the option names are shared.

| `type` | Options and defaults |
| --- | --- |
| `jsonl` | `path: data/{execution_id}/items.jsonl`, `append: true`. One JSON object per line, flushed per item. |
| `csv` | `path: items.csv`, `fieldnames: null`, `append: true`. Columns default to the first item's fields; extra fields in later items are ignored. Nested values are JSON-encoded. |
| `sqlite` | `path: items.sqlite`, `table: items`. Each item is inserted and committed; this is not an upsert by record identity. |
| `dedupe` | `within: run`, `path: .webuse/state/item.sqlite`, `timezone: UTC`. Requires `kind` and `id` on each model. |
| `webhook` | Required `url`; `method: POST`, `headers: null`, `timeout: 10`, `success_statuses: null`, `fail_on_error: true`. Sends the item as JSON. |
| `assets` | `directory: assets`, `urls_field: asset_urls`, `output_field: assets`, `method: GET`, `headers: null`, `timeout: 30`, `success_statuses: null`, `fail_on_error: true`, `skip_existing: true`. Downloads item-linked URLs and adds asset metadata. |

All built-ins accept `base_dir`; relative paths normally resolve against the
project root supplied by the factory. File paths and the asset directory accept
`{execution_id}`. `items` is a factory-level model filter described below.
Custom entries use `class: module.Class`, with remaining keys passed to its
constructor. Configure one of `type` or `class` per entry.

Webhook and asset pipelines accept additional curl_cffi request keywords and an
optional injected Python `session`. They close sessions they create; the caller
owns injected sessions. Do not supply a webhook `json` keyword: the item is the
JSON body. Default accepted statuses are 2xx; `success_statuses` replaces that
set. Disabling `fail_on_error` is not a retry policy and does not guarantee that
every transport exception is suppressed.

SQLite tables contain `id` (auto-increment primary key), `item_type`, `data`
(JSON text), and `created_at` (UTC). The table name must match
`[A-Za-z_][A-Za-z0-9_]*`. Configured SQLite output retains existing rows.

The CLI's `crawl -o` has a separate overwrite policy: it replaces an existing
output for a new run and appends with `--resume`. This differs from configured
JSONL/CSV pipelines, whose `append` default is true.

## Source

| File | Responsibility |
| --- | --- |
| `factory.py` | `create_pipeline()`: create instances from item pipelines. |
| `utils.py` | Utilities for pipelines. |

Built-in output pipelines live in `builtin/` and implement the shared `ItemPipeline`
contract from `base.py`.

| File | Pipeline | Responsibility |
| --- | --- | --- |
| `base.py` | `ItemPipeline`, `AsyncItemPipeline` | Sync and async base classes for item processing. |
| `dedupe.py` | `DedupePipeline`, `AsyncDedupePipeline` | Accept `(kind, id)` once within a time window. |
| `builtin/jsonl.py` | `JsonlPipeline` | Deliver items to a JSONL file. |
| `builtin/csv.py` | `CsvPipeline` | Deliver items to a CSV file. |
| `builtin/sqlite.py` | `SQLitePipeline` | Deliver items to a SQLite database. |
| `builtin/webhook.py` | `WebhookPipeline` | Deliver each item as JSON to an HTTP endpoint. |
| `builtin/assets.py` | `AssetDownloadPipeline` | Download item-linked assets and add download metadata to the item. |
| `builtin/aio.py` | `AsyncJsonlPipeline`, `AsyncCsvPipeline`, `AsyncSQLitePipeline`, `AsyncWebhookPipeline`, `AsyncAssetDownloadPipeline` | Async equivalents with the same configuration options. |

## Usage

<figure>
  <a href="../../diagrams/item-pipeline.png">
    <img src="../../diagrams/item-pipeline.png" width="1536" height="1024" loading="lazy" decoding="async" alt="With pipelines configured, an extracted item is converted to a validated model and passed through each process_item hook. Returning None or raising DropItem stops the chain for that item; otherwise processing continues to the next pipeline. Transformation and saving happen during the crawl." />
  </a>
  <figcaption>Each item passes through the configured chain. Pipelines can transform or save it at each step.</figcaption>
</figure>

For crawler projects, configure the chain in `spiders/<name>.yaml` and keep
custom pipeline implementations in Python. For example:

```yaml
pipelines:
  - class: spiders.books.CleanPipeline
  - type: jsonl
    path: output.jsonl
```

This references the `CleanPipeline` generated in `spiders/books.py`. Project-level
defaults do not supply pipelines. For direct library use or explicitly Python-only
projects, set `Spider.pipelines`; `run(pipelines=...)` overrides the chain for that
execution without changing the stored attribute. The factory recognizes built-in
names such as `jsonl`, mappings with `type` or `class`, and Python pipeline objects.

The following examples demonstrate direct library use without a project:

```python
from pydantic import BaseModel
from webuse import JsonlPipeline, Spider


class Page(BaseModel):
    title: str


spider = Spider(
    start_urls=["https://example.com"],
    item_model=Page,
    extract={"default": {"page": {"fields": {"title": "h1"}}}},
    pipelines=[JsonlPipeline("pages.jsonl")],
)
spider.run()

# Run again with a different pipeline, overriding the spider's default chain.
spider.run(pipelines=[{"type": "csv", "path": "pages.csv"}])
```

With the pipeline chain, spiders convert each extracted item to a Pydantic
`BaseModel` through `item_model` or per-item `_item_model` when needed.
Each `process_item(item)` receives the previous pipeline's result and must return
a `BaseModel` or `None`. Returning `None` or raising `DropItem` stops that item's
chain. Surviving items are returned to the engine for aggregation in `CrawlResult`.

## Deduplicate items

```yaml
pipelines:
  - type: dedupe
    within: day
  - type: jsonl
    path: observations.jsonl
```

Items must have a nonempty string `kind` and a string or integer `id`. The builtin
`DedupePipeline` works in sync and async Spider chains and records success only
after downstream processing succeeds. Place it before output pipelines and after
any cleanup that determines identity.

`within` defaults to `run`; `hour`, `day`, and durations such as `1h` or `24h` use
the same semantics as request dedupe. The default path is `.webuse/state/item.sqlite` in
the project, and the default timezone is UTC. Override `path` or `timezone` in the
pipeline entry. See [Crawl State](../../advanced/state/) for schema and retry limits.

## Separate outputs by item type

File destinations accept `{execution_id}`, for example
`data/{execution_id}/items.jsonl`. Paths resolve when pipelines open. All outputs
in a Spider run share one ID, including direct Python runs; a new run gets a new
ID and `run(resume=True)` reuses the checkpoint's ID. Orchestrated runs use the
execution ID supplied by the UI.

Use `items` on a pipeline entry to select the models it processes:

```yaml
pipelines:
  - type: jsonl
    path: questions.jsonl
    items: [QuestionItem]
  - type: jsonl
    path: answers.jsonl
    items: [AnswerItem]
```

Names match the incoming Pydantic model's class name, exactly and case-sensitively.
Use a qualified name such as `items.QuestionItem` to distinguish identically named
classes from different modules. Matching does not import classes or include
subclasses automatically. `items` must be a non-empty list of names.

A nonmatching item skips that pipeline and continues through the chain. It is
not dropped. Matching uses the current item type, including transformations by
earlier pipelines. Omit `items` to process every item. This option works with
built-in and custom pipelines, in both sync and async crawlers, and is separate
from filtering fields within a record.

## Events

The processing helpers emit `item_extracted`, `pipeline_started`, `pipeline_finished`, and
`item_processed` events. Returning `None` and raising `DropItem` both emit
`pipeline_finished` followed by `item_dropped`, with a `DropItem` error in the
event context. Both stop the item's chain and count as a drop in metrics.
Other processing errors emit `pipeline_error` and
`item_error` before propagating. Initial item-conversion failures occur before
the pipeline error handlers. See [Signals](../signals/) for the event reference.

## Lifecycle

**Opening and Closing.** Spiders open pipelines in order with `open_spider()` and
close successfully opened pipelines in reverse order with `close_spider()`. Both hooks
take no arguments. If opening fails, previously opened pipelines are closed; the failing opener
must release its own partially allocated resources.

## Adding a Custom Pipeline

```python
from pydantic import BaseModel
from webuse import ItemPipeline, Spider


class Item(BaseModel):
    title: str


class CleanTitlePipeline(ItemPipeline):
    def process_item(self, item: Item) -> Item:
        return item.model_copy(update={"title": item.title.strip()})


class ExampleSpider(Spider):
    start_urls = ["https://example.com"]
    pipelines = [CleanTitlePipeline()]

    def parse(self, response):
        return Item(title=response.find(css="h1").text())
```

Calling `ExampleSpider().run()` applies `CleanTitlePipeline` to each parsed item.

## Async Pipelines

Subclass `AsyncItemPipeline` for async `open_spider()`, `process_item(item)`,
and `close_spider()` hooks. `AsyncSpider` accepts both sync and async pipelines;
`Spider` requires sync hooks.

```python
from webuse import AsyncItemPipeline


class SaveItemPipeline(AsyncItemPipeline):
    def __init__(self, store):
        self.store = store

    async def process_item(self, item):
        await self.store.save(item.model_dump())
        return item
```

Pass an instance to `AsyncSpider(pipelines=[SaveItemPipeline(store)], ...)`,
where `store.save()` is your async storage API.

`AsyncSpider` selects async versions of configured built-in names/types. For
explicit Python classes or instances, use the `Async*Pipeline` classes listed
above; these are not converted automatically.

Items are processed in order within each response, while responses run
concurrently up to crawl `concurrency`. Custom async pipelines may receive
overlapping calls; protect shared state across awaits with `asyncio.Lock` where
needed. Sync hooks run on the event-loop thread. Lifecycle hooks run before
workers start and after they stop.

See [Spider Internals](../../advanced/spider/) for how spiders connect pipelines to the
crawl engines and [Configuration Reference](../config/) for YAML fields and examples.
