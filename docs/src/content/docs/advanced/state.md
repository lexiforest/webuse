---
title: "Crawl State"
---

Requests use SQLite by default to persist deduplication and unfinished work.
The scheduler keeps an in-memory queue backed by request lifecycle records.
Request and item dedupe share `within` semantics: accept an identity once in a
window. Configure them in the spider YAML:

```yaml
dedupe:
  within: day

pipelines:
  - type: dedupe
    within: day
  - type: jsonl
    path: observations.jsonl
```

`dedupe: true` (also the default) means `within: run`. Set `dedupe: false` to
disable request dedupe. Item dedupe is opt-in: omit its pipeline to disable it.

## Windows

| `within` | Meaning |
| --- | --- |
| `run` | Once per spider execution. |
| `hour` | Once per calendar hour. |
| `day` | Once per calendar day. |
| `1h`, `24h` | Rolling duration since the last successful processing. Positive integer durations support `s`, `m`, `h`, and `d`. |

Calendar windows use UTC unless `timezone` is set to an IANA name such as
`Asia/Taipei`. `day` resets at local midnight; `24h` waits a full 24 hours.
Repeated daylight-saving hours are separate windows. A window is selected when
processing starts; skipped duplicates do not extend it. These rules do not schedule
crawls and do not compare item contents for changes.

## Files and identities

Paths resolve against the project root. Defaults need no configuration:

| File | Table | Columns | Identity |
| --- | --- | --- | --- |
| `.webuse/state/request.sqlite` | `requests` | `namespace`, `hash`, `request`, `window`, `status`, `fetched_at` | `(namespace, hash, window)` |
| `.webuse/state/item.sqlite` | `items` | `kind`, `id`, `window`, `fetched_at` | `(kind, id, window)` |

Webuse moves each default database and CLI checkpoint from `state/` to
`.webuse/state/` on first use. Stop older crawls before upgrading. Existing
files at the new location take precedence. Explicit paths stay unchanged.

The request namespace defaults to the registered spider name. Direct Python
spiders use their name or class name; standalone `crawl()` / `acrawl()` use
`default` and the current directory. Override defaults only when needed:

```yaml
dedupe:
  within: day
  namespace: catalog
  path: .webuse/state/catalog.sqlite
  timezone: Asia/Taipei

pipelines:
  - type: dedupe
    within: day
    path: .webuse/state/catalog-items.sqlite
    timezone: Asia/Taipei
```

Request hashes include the HTTP method, canonical URL, query parameters supplied
through request options, and request payload (`data`, `json`, files). Canonical
URLs sort query parameters and remove common tracking parameters such as
`utm_source`, `gclid`, and `fbclid`. Use `request_hasher` for custom identity rules.

The JSON `request` column stores the URL, method, options, and crawl metadata,
including configured request defaults. Binary values use `{"$bytes": "base64..."}`.
Live objects such as open file handles and callbacks cannot be serialized: use
JSON-compatible options or disable request dedupe. Settings internal to an injected
HTTP client are not available to the record serializer. Records may include private
headers and bodies; the state directory is local runtime data and belongs outside Git.

Request status moves from `enqueued` to `in_flight`, then `succeeded` or `failed`.
The `run_id` column identifies the crawl; `crawl_runs` selects the latest checkpoint
for each namespace. Success requires an HTTP
status below 400 and completion of parsing, pipelines, and follow discovery.
`fetched_at` is a UTC Unix timestamp recorded on successful completion; it is null
for unfinished or failed requests. Agentic crawls acknowledge a page when the model
advances with `queue_pop`. Manual `seen_add` exclusions last only for that execution.

Item dedupe requires a nonempty string `kind` and a string or integer `id` on the
Pydantic item. These identify the item across spiders in the project. Put dedupe
after identity normalization and before output pipelines. Its timestamp is committed
only after the remaining pipeline chain and item-processing signals succeed.

## Recovery and concurrency

Use `--resume` to restore the latest checkpoint for a registered spider:

```bash
cd books_project
webuse crawl --spider books -o books.jsonl
# After interruption, append to the same output and finish outstanding requests:
webuse crawl --spider books --resume -o books.jsonl
```

Python callers use `crawl(..., resume=True)`, `acrawl(..., resume=True)`, or
`spider.run(resume=True)`. Resume restores `enqueued` and `in_flight` requests
belonging to the checkpoint, preserving request
options, binary bodies, depth, and metadata. It keeps the run's dedupe identity,
skips completed requests, and does not re-add seeds. Failed requests are terminal
for resume; a normal crawl can retry them. A missing checkpoint is an error.

CLI progress is stored in `.webuse/state/crawl-<selection>.json` for each selected set of
spiders. This lets an interrupted multi-spider command skip completed spiders and
start those it had not reached. The orchestrator keeps this progress with its
execution records instead.

Without `--resume`, a new run starts from seeds and becomes the latest checkpoint.
Unprocessed work at `max_requests` remains resumable.
Keep the same spider configuration, request defaults, hasher, and state location.
Changing the dedupe window or timezone is rejected on resume.

The agent's `control_execution` tool supports `pause` and `resume` for full executions
using the default Webuse command and SQLite state. Pause terminates the process
and retains its checkpoint. Resume restarts the same execution, appends output,
skips completed spiders, and continues to later spiders. Paused executions survive
server restarts. Other managed runs of the same project wait until the execution
is resumed or cancelled. Custom commands and bounded samples cannot pause.

This is request recovery, not a process snapshot: live clients, cookies changed
inside a session, Python variables, and agentic memory/drafts are not restored.
Interrupted requests run again. SQLite acknowledgements and external outputs are
separate commits, so replay can repeat records or request side effects. Use stable
item identities and idempotent destinations where needed. Do not run another
process against the same namespace while resuming. State history has no automatic
retention policy.

## Redis State

An explicit `--state redis://...` or Python `request_seen` overrides the SQLite
request store. These backends retain their own seen-set semantics; do not combine
them with a `dedupe` mapping. Item dedupe remains independent.

Passing a Redis URL stores queue and seen state in Redis:

```bash
cd books_project
webuse crawl --spider books --state redis://localhost:6379/0 --async
```

webuse uses:

* Redis list for the queue
* Redis set for seen request hashes

Keys are scoped by spider target, for example:

```text
webuse:books:requests:queue
webuse:books:requests:seen
```

### Redis persistence limits

<figure>
  <a href="../../diagrams/state-persistence.png">
    <img src="../../diagrams/state-persistence.png" width="1536" height="1024" loading="lazy" decoding="async" alt="A pending request is popped from Redis, marked seen, and downloaded. Interruption after marking seen can leave unfinished work absent from the queue and its fingerprint retained, preventing automatic retry." />
  </a>
  <figcaption>A request leaves the queue before its download completes. Reusing Redis state cannot guarantee recovery of in-flight work.</figcaption>
</figure>

Redis stores scheduler state, not a full process checkpoint. Popping a request
removes it from the queue before its download completes, and requests are marked
seen before downloading. In-flight work can be lost on interruption, and failed
requests remain seen. Reusing state does not guarantee recovery of unfinished
work. Reaching `max_requests` or raising `CloseSpider` clears pending requests.

## Async Python state

`acrawl()` and `AsyncSpider.run()` accept `request_queue` and `request_seen`
implementing `AsyncRequestQueue` and `AsyncRequestSeen`. Queue methods are
awaitable `put`, `pop`, `empty`, `clear`, and `size`; `pop` returns `None` when
empty. Seen methods are awaitable `add`, `contains`, and `size`; `add` atomically
returns whether a hash is new. Request hashing remains synchronous.

The default queue is `AsyncMemoryRequestQueue`; request dedupe uses SQLite. Redis
implementations use redis-py's asyncio client and the same key/serialization
format as their synchronous counterparts:

```python
from contextlib import aclosing
from webuse import AsyncRedisRequestQueue, AsyncRedisRequestSeen, acrawl


async def crawl_with_state():
    async with (
        aclosing(AsyncRedisRequestQueue("books:queue")) as queue,
        aclosing(AsyncRedisRequestSeen("books:seen")) as seen,
    ):
        return await acrawl(
            "https://example.com", request_queue=queue, request_seen=seen
        )
```

Callers own supplied state backends. `aclose()` closes a backend's own Redis
client, but leaves an injected `client=` open. The CLI closes the state clients
it creates. Workers consume the selected frontier directly, and exhaustion
requires an empty frontier with no active workers. This coordinates one crawl
invocation, not multiple distributed crawlers or external queue producers.
