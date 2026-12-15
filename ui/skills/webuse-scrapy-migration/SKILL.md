---
name: webuse-scrapy-migration
description: Convert an existing Scrapy project completely to the Webuse Python framework, preserving or explicitly adapting its behavior and validating the converted code without requiring a full crawl. Use for code migration, not for running unchanged Scrapy code under Webuse orchestration.
---

# Convert Scrapy to Webuse

Produce an inspectable, runnable Webuse project covering the requested Scrapy
project. Use normal code-reading, editing, and shell tools. Conversion does not
require running the original spider or completing a production crawl.

## Scope and framework references

Honor the user's compatibility choice. If none is given, ask whether existing
crawl/output behavior must be preserved or may be adapted. Inspect the project
while waiting. Work in the chosen destination; the UI copies the source into a
new managed project before requesting conversion. Do not modify the original
source directory. For an existing workspace, follow the user's chosen scope.

Discover the installed Webuse version and documentation with `workspace_info`
in Webuse Agent, or `python -m webuse.resources` using the project's interpreter in
other coding agents. Read the relevant local pages: `user-guide/vs-scrapy.md`,
`references/config.md`, `references/crawling.md`, `references/models.md`, `user-guide/extraction.md`, and
`references/pipelines.md`. Consult `advanced/request-hooks.md`,
`user-guide/async.md`, and `advanced/state.md` when those behaviors are involved.
Use framework source to resolve specific gaps in the documentation.

## Conversion checks

Trace all registered spiders and their shared helpers, inherited classes,
settings overrides, pipelines, middleware, and extensions. Account for dynamic
registration and runtime settings that static inspection cannot resolve.

- **Crawl behavior:** preserve seeds, callback/errback dispatch, pagination,
  request method/body, callback arguments, metadata, scope, depth, deduplication,
  priorities, retry behavior, and termination conditions where used. Map
  callbacks to Webuse `page_type` and `routes`; keep request metadata serializable.
  Do not assume Scrapy-specific `meta` keys have meaning in Webuse.
- **Transport:** inspect headers, cookies, authentication, proxies, redirects,
  signing, throttling, middleware ordering, browser integrations, and async or
  Twisted dependencies. Use curl_cffi for HTTP. Identify behavior that needs a
  different implementation; do not silently drop it or invent a Webuse API.
- **Extraction and output:** preserve field names, types, defaults, missing-match
  semantics, ItemLoader transformations, pipeline order, side effects, and output
  destinations. Translate XPath to verified CSS or Python extraction; Webuse has
  no XPath support. Do not introduce LLM extraction to replace deterministic
  parsing unless requested.
- **Project completeness:** register every converted spider in `webuse.yaml`;
  keep spider configuration and pipelines in spider YAML or Python as appropriate.
  Update dependencies and entry points. Check for unexpected remaining Scrapy
  imports, stale configuration, TODO stubs, and placeholder implementations.
  Keep unrelated dependencies, fixtures, and user code.

Credentials belong in runtime configuration, not generated source or reports.
Document required environment variables by name without displaying their values.
If Webuse cannot express required behavior, identify the affected code and the
framework gap. Do not declare the conversion complete while required behavior
is missing. Report intentional behavior changes explicitly.

## Proportional validation and handoff

Check syntax, imports, configuration, routes, and pipeline references using the
project's environment. Reuse relevant existing tests and fixtures. Where useful,
exercise individual handlers with saved responses and inspect emitted items and
follow-up requests without scheduling those requests. Keep external output
pipelines out of fixture tests unless their side effects are intended.

A full crawl is not a validation prerequisite. Do not start the old or converted
crawl merely to prove conversion; use bounded live checks only when requested or
needed within an agreed scope. Inspect imported test/setup code before execution
when it may launch crawls or write to external systems. Report missing dependencies
and unavailable checks rather than claiming they passed.

Report **converted**, **changed intentionally**, **blocked**, and **unverified**
with affected spiders/files and concrete validation evidence. Distinguish code
conversion from proof of full site coverage or production equivalence. Include
the command to run the converted project, with `cd PROJECT` first.
