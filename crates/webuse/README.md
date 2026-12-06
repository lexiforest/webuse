# Rust crawler prototype

This package implements the ordinary, declarative Webuse crawl loop in Rust.
It is a separate library and executable; the Python CLI, Python package, and
Node orchestrator still use the Python runtime.

Requires Rust 1.89 or newer. From the repository root:

    cargo build --workspace --locked
    cargo test --workspace --locked
    cargo clippy --workspace --all-targets --locked -- -D warnings

Run the included YAML project:

    cd crates/webuse/examples/books
    cargo run -p webuse -- crawl --spider books

The example fetches at most two pages from Books to Scrape and writes
items.jsonl in the example project. To run your own declarative project:

    cd /path/to/project
    /path/to/webuse/target/debug/webuse-rs crawl --spider books -o records.jsonl

The executable streams processed items to stdout as JSONL, including when
using -o, and writes a final JSON summary to stderr. The -o option adds a JSONL,
CSV, or SQLite pipeline according to the extension. Output appends by default.
Configured pipeline paths resolve relative to the project directory; -o resolves
relative to the working directory. Download failures produce a nonzero exit
status after remaining work finishes. Parse, schema, state, and pipeline errors
fail the run. Ctrl-C cancels workers, awaits cleanup, and exits with status 130.

## Runtime behavior

- Tokio's multithread runtime executes at most concurrency request tasks.
  Each task downloads, extracts, processes items, and discovers follow-ups.
  The frontier is the only request queue. There is no separate item task queue.
- Per-domain semaphores limit downloads. Workers waiting for a domain slot,
  pipeline lock, or HTTP operation still count toward crawl concurrency.
- Items pass through the pipeline chain one at a time per response.
  Different responses overlap; there is no run-wide pipeline lock.
- Exhaustion requires an empty frontier and no in-flight requests, so delayed
  discovery cannot prematurely end a crawl.
- Normalization precedes deduplication. The default fingerprint uses the
  uppercase method and canonical URL, sorts query pairs, and removes the same
  tracking parameters as Python. Bodies and page types are not part of this
  default identity. Implement RequestHasher for another policy.
- Follow rules support page types, CSS/attribute selection, include/exclude
  regexes, depth, same-domain, and allowed-domain checks. Scope rules apply to
  discovered requests; explicit seeds are not filtered by them.
- Robots files are cached per origin. Rules follow the Python engine's
  first-matching prefix policy, with fail-open download errors, disallow-all on
  401/403, and allow-all on other 4xx responses. Crawl-delay and request-rate
  do not impose additional scheduling limits.
- Download failures accumulate in CrawlResult.errors. Statuses such as 404
  remain parseable responses. Parsing and pipeline errors propagate.
- CrawlResult retains items, responses, visited URLs, errors, and stats.
  The explicit frontier and final result collections have no capacity limit;
  this is not constant-memory crawling.

## Configuration and item schemas

The project entry point is webuse.yaml. Supported project keys are name,
user_agent, robots_txt, concurrency, per_domain, and spiders.
Registered spiders may be inline mappings or YAML paths, including mappings
with a path and settings overrides. Spider settings override project defaults;
CLI concurrency/request limits override the selected spider.

Spider keys mirror the ordinary Python configuration: start_urls, pages,
max_depth, max_requests, concurrency, per_domain, dedupe, robots_txt,
user_agent, same_domain, allowed_domains, request_defaults, and pipelines.

Each `pages.<page_type>` can contain `url_patterns` and `exclude_patterns` lists.
The first page type with an inclusion match and no exclusion match on the normalized
request URL is selected before queueing. Explicit request/follow `page_type`
values must pass that type's patterns or the request is skipped without rerouting.
Empty inclusion lists allow explicit assignment but never select a type automatically.
Seen fingerprints are checked before queueing and claimed atomically on dequeue.
This applies to seeds and discovered links. Patterns use Rust's `regex` syntax (no lookaround or
backreferences); unmatched requests keep the default page rules.
Seeds accept one URL, a list, or request objects carrying method, options,
page type, depth, parent URL, and metadata.

Extraction retains pages -> page type -> extract -> item name -> fields.
It supports item_css, selector-string shorthand, css, attr, all, required,
the "." and "&" current-scope selectors, and type for item naming.
Fields and follow rules share CSS selection and cardinality. Fields default to
one match; follow rules default to all matches. Set `all: false` on a follow rule
to use its first match. Missing fields return null or an empty array;
`required: true` rejects absent matches or missing attributes. LLM selection and
structured LLM extraction remain Python-only and are rejected in Rust config.
The "*" page type provides fallback extraction and wildcard follow rules.
URL attributes honor the response URL and HTML base element.

The Rust addition schema replaces Python item_model:

    pages:
      default:
        extract:
          product:
            item_css: article
            fields:
              title: h2
              price:
                css: .price
                regex: "[0-9]+[.][0-9]+"
                cast: number
            schema:
              type: object
              required: [title, price]
              additionalProperties: false
              properties:
                title: {type: string, minLength: 1}
                price: {type: number, minimum: 0}

Schemas compile once with jsonschema, use Draft 2020-12, and assert formats.
Local $defs/$ref are supported; automatic external HTTP/file resolution is
disabled. Invalid schemas/selectors fail before pipeline opening or networking.

Schemas validate extracted fields before _type metadata is added and before
pipelines run. They do not coerce strings or fill defaults. Optional regex
extracts the first capture group (or whole match); cast explicitly converts to
string, integer, number, or boolean. Boolean conversion accepts true/false.
Missing matches remain null; all produces arrays and converts each element.
Declare nullability explicitly when needed. Pipelines may add fields, such as
asset metadata, after extraction validation.

## State and pipelines

RequestQueue, RequestSeen, and RequestHasher are replaceable traits. Memory
queues use a deque; seen insertion is atomic. Redis uses async multiplexed
connections with RPUSH/LPOP and SADD/SISMEMBER. Queue pop returns None when empty
rather than waiting for another producer.

    webuse-rs crawl --spider books \
      --state redis://localhost:6379/0 --state-prefix webuse:rust

CLI Redis keys are PREFIX:SPIDER:queue and PREFIX:SPIDER:seen. Rust request
serialization has its own contract; do not point it at Python state keys.
State can persist, but responses, items, and in-flight work are not checkpointed.
Exhaustion is coordinated within one invocation, not across distributed
producers. Reusing a library Crawler reuses its queue and seen objects; use a
fresh instance for fresh default state.

| Pipeline | Implementation |
| --- | --- |
| jsonl | Tokio file writes, one JSON object per line |
| csv | CSV quoting, configured or first-item fieldnames, one header |
| sqlite | id/item_type/data/created_at table, committed inserts |
| webhook | HTTP method, headers, timeout, accepted statuses, error policy |
| assets | URL fields, checksums, caching, status policy, output metadata |

File writes and SQLite operations serialize per pipeline instance. SQLite runs
on Tokio's blocking pool; a connection lock is acquired before submission, so
there is at most one submitted operation per connection. Asset locks apply only
to the same destination. Files publish by rename after complete writes;
temporary paths are unique and cleaned on drop. Separate pipeline instances
and processes do not share these locks.

Lifecycle opens in order and closes successful opens in reverse order, including
on errors and token cancellation. Cleanup failures retain the primary error.
Custom pipelines return None to drop an item and protect their own mutable state.

## Extension points

- Transport::execute owns networking. HyperTransport uses Hyper's connection
  pool with HTTP/1.1 and HTTP/2, rustls HTTPS, cookies, redirects, request
  timeouts, gzip/deflate decoding, and charset decoding.
- ResponseParser::parse receives a response and ItemSink. Await sink.emit for
  each item, then return discovered requests. No intermediate item list is
  required. Control::IgnoreRequest skips a response; Control::CloseSpider stops
  scheduling and clears the frontier.
- Pipeline and Observer expose async hooks. Observers are awaited directly,
  including item signals; no event delivery queue is created. Event payloads
  are Rust API data, not a Python signal ABI.
- CancellationToken provides shutdown. Await Crawler::run after cancelling the
  token. Dropping the run future cannot guarantee async pipeline cleanup.

A future curl transport can implement Transport without changing the engine,
state, extraction, or pipeline interfaces.

## Prototype boundaries

This implements the ordinary declarative core, not every Python capability.
Python callbacks/imports/Pydantic models, LLM extraction, AgenticSpider, TOML,
project Harness/log configuration, browser automation, and runtime-loaded plugins
are not implemented here. Unsupported configuration fails explicitly.
Custom Rust code compiles against the traits above; there is no Python, WASM,
or dynamic-library plugin loader.

Hyper request options support headers, explicit cookies, query parameters,
string and JSON bodies, timeouts, and redirect controls. Proxy routing,
authentication helpers, multipart upload, client certificates, impersonation,
fingerprints, retries, and curl-specific options are not implemented.
TLS verification uses bundled WebPKI roots.

HTML parsing uses scraper/html5ever rather than Python's Lexbor backend.
Regexes use Rust syntax. Malformed HTML, selector edge cases, URL canonicalization
details, and regex features are not guaranteed byte-for-byte equivalent.
Shared fixtures exercise core Python/Rust behavior; they do not establish
complete compatibility or benchmarked performance.

Tests use fake transports and local Hyper/RESP servers. The RESP fixture tests
the real Redis client's commands but does not replace integration testing
against a deployed Redis service.
