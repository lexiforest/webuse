---
title: "Convert a Scrapy spider"
description: "Convert a two-page Scrapy catalog to Webuse and verify all four product records."
---

The [sample Scrapy project](https://github.com/lexiforest/webuse/tree/main/examples/cookbook/scrapy)
has one spider, `catalog`. It extracts two products per page and follows the
next link. Convert it to Webuse and check that both pages still contribute
records.

## Convert the catalog

1. [Start the fixture site](../#start-the-fixture-site) on the machine running
   Webuse. Keep the server running throughout the example.
2. Start `webuse serve` and [connect a model](../../user-guide/webuse-agent#connect-a-model).
3. Follow [Convert Scrapy to Webuse](../../user-guide/convert-scrapy). Enter the
   absolute path to `examples/cookbook/scrapy` in your checkout. Name the new
   project `Converted Catalog` and choose **Preserve existing behavior**.
4. Check that the review includes `scrapy.cfg`, `crawler/spiders.py`, and
   `crawler/settings.py`. Select **Convert with agent**.

## Review the converted spider

In **Files**, check that `webuse.yaml` registers `catalog`. The original
fixture includes a `crawl_command` that launches Scrapy. Make sure the agent
removed that override so the dashboard runs the converted spider.

Check these rules in the generated Python or YAML:

| Behavior | Expected result |
| --- | --- |
| Start page | `http://127.0.0.1:8765/catalog/` |
| Pagination | Follow `a.next` to the second listing page. |
| Product | Read one record per `article.product`. |
| Fields | Read `id` from `data-id`, `title` from `h2`, and `price` from `.price`. |

For a hand-written Webuse implementation of the same crawler, see
[Catalog and pagination](../catalog).

## Verify the records

Ask the agent to run a sample of the converted `catalog` spider limited to
two requests. Open **Data** and compare the records by ID, in any order.

| ID | Title | Price |
| --- | --- | --- |
| p1 | Field notebook | `"12.50"` |
| p2 | Travel mug | `"18.00"` |
| p3 | Desk lamp | `"35.00"` |
| p4 | Canvas bag | `"22.00"` |

If only `p1` and `p2` appear, check the next-page rule. If a price comes
back as `18` instead of `"18.00"`, the conversion changed the field type.
Ask the agent to preserve the original price text and rerun the sample.
