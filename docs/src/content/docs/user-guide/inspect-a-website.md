---
title: "Inspect a website"
description: "Choose a data source, test selectors, and define a bounded crawl before writing it."
---

Start with one listing page and one detail page. Identify the records you need,
where they come from, and how to reach the next page before generating a crawler.

## Inspect the HTTP response

For a reproducible exercise, start the [cookbook fixture site](../../examples/#start-the-fixture-site).
Inspect product titles and the next-page link:

```bash
webuse fetch http://127.0.0.1:8765/catalog/ --css "article.product h2" --all
webuse fetch http://127.0.0.1:8765/catalog/ --css "a.next" --attr href --first
```

The first command should find two titles. The second should return the next
page's absolute URL. `fetch` inspects one response; it does not follow pagination.

When selection is empty, inspect the status, content type, and body. Save this
as `inspect_page.py` in a Python environment containing Webuse:

```python
from pathlib import Path

import webuse

response = webuse.get("http://127.0.0.1:8765/catalog/", timeout=10)
print("Status:", response.status_code)
print("Content type:", response.headers.get("content-type"))
response.raise_for_status()
Path("sample.html").write_text(response.text, encoding="utf-8")
print("Products:", len(response.find_all(css="article.product")))
```

Run `uv run python3 inspect_page.py`, then inspect `sample.html`. For a real
target, also check the final `response.url` for a redirect to login or a challenge.
An HTTP 200 response can contain an error page. Save only the responses you need
for debugging; authenticated HTML may contain private data.

## Choose the data source

| What you find | Next step |
| --- | --- |
| Records already exist in the returned HTML | Use CSS extraction against that HTML. |
| A JSON response contains the required records | Parse JSON in a Python callback and validate its fields. |
| HTML contains embedded structured data | Inspect its format and parse it explicitly in Python. |
| The browser shows records absent from HTTP HTML | Inspect the browser's Network panel for the data request; use it directly if it works with the required session. Otherwise test rendering. |
| A login or challenge page replaces the content | Resolve access before changing extraction selectors. |

Use [JavaScript content](../../examples/javascript/) to compare HTTP selection
with actual browser rendering. A browser is useful for investigation even when
the final crawler can use an HTTP endpoint. Keep HTTP when it supplies the data
reliably; a browser adds navigation, assets, and session management.

## Define records and navigation

Write down a small contract before implementation:

| Decision | Catalog example |
| --- | --- |
| One record represents | One product. |
| Stable identity | The product's `data-id`, not its position on the page. |
| Required fields | ID, title, and price. |
| Field scope | Each `article.product` container. |
| Navigation | Follow only `a.next`; stop when it is absent. |
| Scope and sample | Same host and port; two requests, one link hop. |
| Output check | Four distinct IDs across the two fixture pages. |

For detail pages, identify which links lead to records and which lead to
categories, sorting, or account pages. Give detail requests their own page type,
as in [Article detail pages](../../examples/articles/).

Test both the first and last page, a missing optional field, and a second layout
if the site has one. Prefer selectors tied to the record's structure over a
long chain of positional selectors. Compare extracted values with the rendered
page before increasing the request limit.

## Hand the findings to your coding agent

```prompt
Build a Webuse crawler for the inspected catalog. Each article.product is one item: data-id -> id, h2 -> title, .price -> price. Follow only a.next on the same host. Test two requests first. Require all three fields and write products.jsonl. Compare the IDs, prices, and record count with both pages; report gaps.
```

Include the actual URL and your observed selectors when adapting this prompt.
Continue with [Build with the Agent](../webuse-agent/) or [Build with code](../build-with-code/),
then [Validate crawl data](../validate-data/) before a larger run.
