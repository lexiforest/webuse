---
title: "How it works"
description: "Follow a daily bookstore crawl from the first prompt to a working Python spider, its YAML rules, and a warning when the catalog changes."
---

**The agent or you write the crawler. Webuse runs and monitors it.** Ask for a daily price
list and you get a Python script and a YAML config you can read, edit, and
keep in Git. Once the agent finds the site changes, it reminds you to update the
cralwer.

<figure>
  <a href="../../diagrams/how-webuse-works.png">
    <img src="../../diagrams/how-webuse-works.png" width="1774" height="887" alt="Describe the crawl, review the Python and YAML files, run on a schedule, and monitor results for drops in record count." />
  </a>
</figure>

## When we need the LLM?

Tokens are expensive, and the generation can be slow actually. `webuse` only applies LLM
when generating the code, not at runtime. It's cost effective and deterministic.

Let's say you want to scrape 3,000 pages

| Approach | Verdict |
| --- | --- |
| Scraping or extraction service billed per page | ❌ You pay for 3,000 pages, even if the layout stays the same. |
| A LLM reads and parses every page | ❌ One extraction call per page adds up to 3,000 model calls. |
| Write the crawler by hand, even for css/xpath selectors | ❌ It's slow and hurts your brain. |
| A Webuse spider with generated CSS selectors | ✅ The spider applies the saved rules to all 3,000 pages with **zero model calls for extraction at runtime**. |

With webuse, you use a model only for building, repairing, and monitoring
the spider. Hosting and proxy costs still depend on your setup. You can still
[use a model for specific fields](../../user-guide/extraction#extracting-structured-records-with-an-llm).
For example, you might ask it to classify a book by its description while
a CSS selector reads the price.

## From a prompt to a daily crawl

Start with a request for [Webuse Agent](../../user-guide/webuse-agent).

```prompt
Track prices on https://books.toscrape.com/. Save each book's full title and price in pence. Follow the Next link. Test two pages and show me a book with a long title before scheduling anything.
```

<div class="webuse-timeline">

1. **Inspect the bookstore.**
   The agent checks a listing and follows **Next**. Some titles end in
   `...`, but the link's `title` attribute contains the full name.
2. **Write the spider.**
   The agent saves the selectors in `spiders/books.yaml` and writes the
   price conversion in `spiders/books.py`. You can review both in **Files**.
3. **Check two pages.**
   In **Data**, look for a full title, a book from page two, and a price
   you can check by hand. A book listed at £51.77 should cost 5,177 pence.
4. **Run every morning.**
   Ask the agent to [schedule the crawl](../../user-guide/dashboard#4-set-a-schedule)
   for 07:00 UTC daily. You can close the chat. As long as `webuse serve`
   is running, the scheduler starts the spider from the current files.
5. **Monitoring the crawler**
   Webuse will monitor the crawler, so that you get notified when the page changes,
   and success rate drops.

</div>

## Why use both YAML and Python?

**YAML makes the crawl easy to review.** You can see where the spider
starts, which links it follows, and which fields it saves. Webuse validates
the configuration before crawling. If the store renames a CSS class, the
fix can be a one-line change.

However, YAML is not expressive enough for complex tasks, for example, you need to
compute or derieve a value from a nested row.

**Python lets you decide what counts as a valid price.** You can test that
function without fetching a page. Trying to express every exception in
YAML would turn a short list of selectors into a programming language of
its own.

YAML is the skeleton, and python manages the details.

## A complete example

To try the example yourself, generate a starter project and replace the two
spider files below. The [generator](../../cli/gen) registers the spider in
`webuse.yaml`.

```bash
webuse create bookstore
cd bookstore
webuse gen books https://books.toscrape.com/
```

In **`spiders/books.yaml`**, each `.product_pod` produces one book.
Only the **Next** link adds another page to the queue.

```yaml
name: books
start_urls: [https://books.toscrape.com/]
allowed_domains: [books.toscrape.com]
max_depth: 100
pages:
  default:
    follow:
      - css: .next a
        same_domain: true
    extract:
      books:
        item_css: .product_pod
        fields:
          title: {css: h3 a, attr: title}
          price_pence: {css: .price_color, required: true}
pipelines:
  - type: jsonl
    path: data/{execution_id}/books.jsonl
```

In **`spiders/books.py`**, the item validator accepts a pound sign followed
by an amount with two decimal places. It rejects unexpected formats before
the pipeline writes the book.

```python
import re

import webuse
from pydantic import BaseModel, field_validator


class Book(BaseModel):
    title: str
    price_pence: int

    @field_validator("price_pence", mode="before")
    @classmethod
    def to_pence(cls, value: str) -> int:
        match = re.fullmatch(r"£(\d+)\.(\d{2})", value)
        if not match:
            raise ValueError(f"Unexpected book price: {value}")
        return int(match[1]) * 100 + int(match[2])


class BooksSpider(webuse.Spider):
    spider_config_path = "spiders/books.yaml"
    item_model = Book
```

Run the two-page sample from the project directory.

```bash
webuse crawl --spider books --max-requests 2
```

Open `data/<execution_id>/books.jsonl`. A book priced at £51.77 looks like this.

```json
{"title":"A Light in the Attic","price_pence":5177}
```

## When the site changes

One morning the spider saves only 20 books. The run says **Succeeded**.
The bookstore changed its **Next** link, so the spider reached the end
of its queue after page one.

Enable the [monitoring agent](../../user-guide/monitoring-agent) in
**Settings** to get warnings in the home conversation. It can flag failed
runs and access problems. With [Prometheus metrics](../../user-guide/dashboard#3-check-the-logs-and-records),
it can also spot signs of a falling request success rate or a sharp drop
in records.

In this case, **every request succeeded**. The clue is that the spider
made just one request. Compare the first page's HTML with the `.next a`
rule to confirm what changed.

The monitor is read-only. Open the project's **Agent** tab to
[investigate and test a repair](../monitoring-and-recovery).

```prompt
Compare today's crawl with the last full run. Did we request page two? Check the Next link in the HTML against our follow rule. If the selector changed, fix it and show me a book from page two.
```
