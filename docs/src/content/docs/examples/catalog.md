---
title: "Catalog and pagination"
description: "Extract four products from two listing pages with a YAML crawler."
---

Collect `id`, `title`, and `price` from a paginated catalog. This is a
configuration-only project: no Python spider or model is needed.

[Try the same catalog with Webuse Agent](../#collect-a-catalog).

## Run the project

Start the [fixture site](../#start-the-fixture-site), then from the checkout root:

```bash
cd examples/cookbook/catalog
webuse crawl --spider catalog --max-requests 2 -o products.jsonl
```

The [complete project](https://github.com/lexiforest/webuse/tree/main/examples/cookbook/catalog)
contains two files:

```text
webuse.yaml                 # Registers catalog with config: spiders/catalog.yaml
spiders/catalog.yaml        # URLs, pagination, and extraction
```

`spiders/catalog.yaml` follows only `a.next`, stays on `127.0.0.1:8765`, and
allows one link hop. Its extraction rules are:

```yaml
extract:
  products:
    item_css: article.product
    fields:
      id:
        css: article.product
        attr: data-id
        required: true
      title:
        css: h2
        required: true
      price:
        css: .price
        required: true
```

This block belongs under `pages.default`. The full file also contains the start
URL, scope, and follow rule. `item_css` selects each product; fields are read
within that product. Prices remain strings, preserving their displayed decimal
precision. Use a Python model or pipeline when you need numeric normalization.

## Check the result

`products.jsonl` should contain **four records**, with unique IDs `p1` through
`p4`. The first is:

```json
{"id":"p1","title":"Field notebook","price":"12.50","_type":"products"}
```

`_type` identifies the named extraction item. Check that `p3` and `p4` are
present; first-page records alone do not prove pagination works.

From the project directory, verify the record count and identities:

```bash
uv run --no-project python3 - <<'PY'
import json
from pathlib import Path

items = [json.loads(line) for line in Path("products.jsonl").read_text().splitlines()]
assert len(items) == 4
assert {item["id"] for item in items} == {"p1", "p2", "p3", "p4"}
assert all(item["title"] and item["price"] for item in items)
print("Four complete, distinct products")
PY
```

If only two records appear, inspect the next link, allowed domain including its
port, depth, and request limit. For a repeatable partial crawl, continue with
[Repeat and recover](../repeat-and-recover/). To detect a layout change, see
[Fix a broken selector](../repair-selector/).
