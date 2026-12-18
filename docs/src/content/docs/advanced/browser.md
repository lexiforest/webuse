---
title: Browser rendering
description: Choose a Brimp WebKit engine and render JavaScript in a Webuse spider.
---

Use HTTP with `curl_cffi` when the page or its JSON endpoint contains the data.
When you need JavaScript rendering, use Brimp directly in your crawler.
We recommend choosing a WebKit engine based on where the crawler runs.

- **macOS or Linux with a display or Xvfb** — Prefer `engine="webkit"`.
- **Headless Linux** — Prefer `engine="webkit-wpe"` to run without a display.

Brimp installs with Webuse on supported platforms. See the
[host requirements](../../references/agent/#tools) before running the example.
`workspace_info.framework.browser` reports installed versions without testing
browser startup.

## A spider that renders quotes

The repository example lives in `examples/browser_quotes`. Run it with:

```bash
cd examples/browser_quotes
webuse crawl --spider quotes --max-requests 2 -o quotes.jsonl
```

To use the same pattern in another project, register the spider in `webuse.yaml`:

```yaml
name: browser_quotes
spiders:
  quotes:
    path: spiders/quotes.py
```

Set `spiders/quotes.yaml`:

```yaml
name: quotes
start_urls:
  - https://quotes.toscrape.com/js/
allowed_domains:
  - quotes.toscrape.com
max_depth: 1
max_requests: 3
concurrency: 1
robots_txt: true
pipelines:
  - type: jsonl
    path: quotes.jsonl
```

Put rendering and extraction in `spiders/quotes.py`:

```python
import brimp
import webuse
from pydantic import BaseModel
from webuse.extract import Document


class Quote(BaseModel):
    text: str
    author: str


class QuotesSpider(webuse.Spider):
    spider_config_path = "spiders/quotes.yaml"
    item_model = Quote

    def parse(self, response):
        response.raise_for_status()
        with brimp.Session(engine="webkit", timeout=20) as browser:
            page = browser.get(response.url)
            if page.status_code >= 400:
                raise RuntimeError(
                    f"Browser navigation returned HTTP {page.status_code}"
                )
            page.wait_for_selector(".quote .author", state="attached", timeout=5)
            document = Document(page.html(), url=page.current_url())

        for quote in document.find_all(css=".quote"):
            yield Quote(
                text=quote.find(css=".text").text(),
                author=quote.find(css=".author").text(),
            )
        next_page = document.find(css="li.next a")
        if next_page is not None:
            yield response.follow(next_page.attr("href"))
```

The context manager closes the browser before yielding records, including on
errors. `Document` reads the full rendered HTML and resolves links against the
current browser URL. Follow requests still pass through Webuse's queue, scope,
deduplication, and depth limits; items use the configured pipelines.

## Sessions and limits

This callback performs a browser navigation after Webuse's HTTP fetch. Browser
assets, redirects, and script requests are additional traffic outside the
engine's request count, scope checks, and rate controls. Use this pattern for
targeted rendering, with finite navigation and selector timeouts.

Each callback creates a fresh session. Cookies, headers, and proxy settings from
the HTTP client or the agent's `browser_fetch` are not transferred. If login state
must persist, manage a reusable browser session with explicit cleanup. WebKit
does not support all proxy/profile options available in brimp's other engines.

Navigation failures, HTTP errors, and missing required content fail the callback
instead of silently producing zero records. `page.status_code` describes the
navigation response; `page.current_url()` may change after JavaScript navigation.

For an `AsyncSpider`, run the complete blocking browser operation, including
cleanup, with `asyncio.to_thread`; return HTML and URL to the async callback.
The agent's `browser_fetch` is for inspection and truncates HTML. Generated crawler
code should use brimp directly, not Webuse's private inspection helper.
