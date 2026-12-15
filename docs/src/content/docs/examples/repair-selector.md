---
title: "Fix a broken selector"
description: "Reproduce a missing-field failure, inspect the changed HTML, and verify a targeted repair."
---

Use the complete [catalog project](../catalog/) and the same local fixture
server. The changed fixture keeps the product structure but renames `.price`
to `.unit-price`.

[Diagnose the missing prices with Webuse Agent](../#repair-missing-prices).

## Reproduce the failure

From the checkout root, enter the catalog project:

```bash
cd examples/cookbook/catalog
```

In `spiders/catalog.yaml`, replace the start URL with:

```yaml
start_urls:
  - http://127.0.0.1:8765/catalog/changed.html
```

Leave the price selector unchanged and run:

```bash
webuse crawl --spider catalog --max-requests 1 -o changed.jsonl
```

This should fail with `Required field has no value: .price` and produce no
product records. The HTTP response is successful; the failure is extraction.
Keeping `required: true` makes this missing field visible.

## Inspect and repair

Compare the old selector with the containing product:

```bash
webuse fetch http://127.0.0.1:8765/catalog/changed.html --css .price --all
webuse fetch http://127.0.0.1:8765/catalog/changed.html --css article.product --all
```

The first selection has no matches. The second still contains the product
text and prices. Inspect `site/catalog/changed.html` in the cookbook sources
or the page's HTML to identify the new class.

Change only `pages.default.extract.products.fields.price.css` to `.unit-price`:

```yaml
price:
  css: .unit-price
  required: true
```

Rerun the same command. Expect **two records**, `p1` at `12.50` and `p2` at
`18.00`, with the original titles. Compare values, not just a successful exit.

## Check both layouts

To support the original and changed pages, use `css: ".price, .unit-price"`.
Test both URLs separately and check that each product still has one price.
A broad fallback can select an unrelated price on a different site, so verify
representative pages before running the full crawl.

Restore the original start URL and `.price` selector before the other catalog
recipes. Keep a saved response or fixture for each supported layout. A selector
repair does not establish that pagination, authentication, or other fields work.
