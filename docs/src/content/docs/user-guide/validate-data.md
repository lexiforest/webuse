---
title: "Validate crawl data"
description: "Check record quality, identity, and coverage before expanding or scheduling a crawl."
---

A successful process means the command completed. Validate the records and
coverage separately before relying on the output.

## Start with a known sample

Run the [catalog example](../../examples/catalog/) against its fixture:

```bash
cd examples/cookbook/catalog
webuse crawl --spider catalog --max-requests 2 -o products.jsonl
```

Expect four products with IDs `p1` through `p4`. Check individual values against
the source, including prices and full titles. For another crawler, choose a
small sample whose expected records you can inspect manually.

| Check | What it catches |
| --- | --- |
| Required fields and types | Missing values, wrong containers, and malformed records. |
| Stable IDs and uniqueness | Duplicate pages, replayed records, and unstable identity. |
| Value ranges and units | Negative prices, wrong currencies, or unit conversion errors. |
| First, middle, and last pages | Pagination gaps and accidental early termination. |
| Variants and missing optional data | A selector that works only on the first layout. |

## Make the checks executable

Save this as `check_products.py` beside `products.jsonl`. It validates the
catalog's string IDs, nonblank titles, and finite, nonnegative prices without
loading the complete output into a list:

```python
import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

path = Path(sys.argv[1])
expected_count = int(sys.argv[2]) if len(sys.argv) > 2 else None
seen = set()
count = 0
with path.open(encoding="utf-8") as source:
    for number, line in enumerate(source, 1):
        try:
            item = json.loads(line)
            if not isinstance(item, dict):
                raise ValueError("record must be an object")
            identity = item.get("id")
            if not isinstance(identity, str) or not identity.strip():
                raise ValueError("id must be a nonblank string")
            if identity in seen:
                raise ValueError("duplicate id")
            title = item.get("title")
            if not isinstance(title, str) or not title.strip():
                raise ValueError("title must be a nonblank string")
            price = Decimal(str(item.get("price")))
            if not price.is_finite() or price < 0:
                raise ValueError("price must be finite and nonnegative")
        except (ValueError, InvalidOperation) as error:
            raise SystemExit(f"Line {number}: {error}") from error
        seen.add(identity)
        count += 1
if count == 0:
    raise SystemExit("No records")
if expected_count is not None and count != expected_count:
    raise SystemExit(f"Expected {expected_count} records, found {count}")
print(f"Validated {count} distinct products")
```

Run it with the fixture's known count:

```bash
uv run --no-project python3 check_products.py products.jsonl 4
```

Omit the count for a site whose total is unknown, and establish coverage through
page counts or another independent source. The checker retains IDs in memory;
use a database uniqueness constraint for very large datasets. It validates
structure and ranges, not whether a plausible value belongs to the right product.

## Reject missing values during extraction

Mark required selector fields explicitly:

```yaml
title:
  css: h2
  required: true
```

This belongs under the named item's `fields`. It catches missing values on a
selected item, but an `item_css` that matches no items still needs a record-count
check. Use a Pydantic item model for typed validation, especially with
[configured pipelines](../../references/pipelines/), which require model items.

## Review dashboard output

In **Data**, preview records for a quick check, then download the original file
for complete validation. The preview is bounded to 100 items / 1 MiB and is not
the dataset size. Custom commands do not automatically send previews.

Validate partial files after a failure too. When resuming a crawl, check for
duplicate IDs: checkpoint and output commits are separate, so replay may repeat
records. See [Repeat and recover](../../examples/repeat-and-recover/).

Keep the validation script and a few representative fixtures with the crawler.
After selector changes, compare the same sample before scheduling the new code.
