---
title: "JavaScript content"
description: "Render a local page with WebKit and extract the records added by JavaScript."
---

The fixture inserts two quotes after page load. A plain HTTP response contains
the script, but no `.quote` elements to select.

[Compare HTTP and rendered HTML with Webuse Agent](../#render-javascript).

## Run the project

Start the [fixture site](../#start-the-fixture-site) and check the
[browser requirements](../../references/agent/#tools). From the checkout root:

```bash
cd examples/cookbook/javascript
webuse fetch http://127.0.0.1:8765/javascript/ --css .quote --all
webuse crawl --spider quotes --max-requests 1 -o quotes.jsonl
```

The fetch command should report no matching elements. The crawl uses the
[complete browser project](https://github.com/lexiforest/webuse/tree/main/examples/cookbook/javascript):

```text
webuse.yaml
spiders/quotes.yaml          # One page, no follow rules
spiders/quotes.py            # WebKit rendering and a typed Quote model
```

The callback renders the page and waits for one specific element:

```python
with brimp.Session(engine="webkit", timeout=20) as browser:
    page = browser.get(response.url)
    if page.status_code >= 400:
        raise RuntimeError(f"Browser returned HTTP {page.status_code}")
    page.wait_for_selector(
        ".quote:first-child .author", state="attached", timeout=5
    )
    document = Document(page.html(), url=page.current_url())
```

The wait selector matches a single element because Brimp's locator is strict.
The callback then reads all `.quote` elements from `document`, validates each
quote's text and author, and yields typed records. The context manager closes
the browser even if rendering fails.

## Check the result

Expect **two records**:

```json
{"text":"Measure twice.","author":"Avery"}
{"text":"Keep it simple.","author":"Robin"}
```

The difference between the empty HTTP selection and these records demonstrates
that JavaScript rendering occurred. If startup fails, check the browser platform
and system dependencies. If the wait times out, inspect the rendered page and
its scripts before changing the selector or timeout.

This callback renders after the engine's initial HTTP request. Browser
navigation and asset requests add traffic outside `--max-requests`; that flag
is not a browser request budget. The browser starts a fresh session, so HTTP
cookies and proxy settings are not transferred automatically. See
[Browser rendering](../../advanced/browser/#sessions-and-limits) before adapting
this pattern to authenticated pages or larger crawls.
