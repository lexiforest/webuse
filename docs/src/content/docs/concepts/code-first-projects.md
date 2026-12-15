---
title: "Configuration and functions"
description: "Learn how Webuse uses project settings, follow rules, Python parsers, and pipelines to turn a page into a saved record."
---

The [price crawler](../how-it-works#a-complete-example) can read prices
straight from the catalog. Now suppose you want to know **how many copies
of each book are in stock**. The catalog says “In stock”. The book's
detail page says “In stock (22 available)”.

The spider needs to **follow** each book link, **parse** the detail page,
and **process** the stock count before saving the book.

To follow along, [generate a spider](../../cli/gen) and replace the three
files below with the examples.

```bash
webuse create book_stock
cd book_stock
webuse gen books https://books.toscrape.com/
```

## Project settings

When you run `webuse crawl --spider books`, Webuse looks up `books` in
**`webuse.yaml`** at the project root.

```yaml
name: book_stock
robots_txt: true
concurrency: 5
per_domain: 1
spiders:
  books:
    path: spiders/books.py
```

- `spiders` maps each spider name to its implementation. Here, `path` loads
  the Python module. A [YAML-only spider](../../examples/catalog) uses
  `config` instead.
- `concurrency` allows up to five simultaneous downloads. `per_domain`
  limits each host to one, so this single-site crawl fetches one page at a time.
- `robots_txt` tells the crawler to check the site's crawling rules.

These download settings are defaults. You can override them for one spider
in its own YAML file. The optional [`cron` schedule](../../references/config#project-configuration)
applies to the project.

## Which pages to visit

In **`spiders/books.yaml`**, give each kind of link a job. **Next** leads
to another listing. A book title leads to a page of type `detail`.

```yaml
name: books
start_urls: [https://books.toscrape.com/]
allowed_domains: [books.toscrape.com]
max_depth: 2
pages:
  default:
    follow:
      - css: .next a
      - css: .product_pod h3 a
        page_type: detail
pipelines:
  - class: spiders.books.StockPipeline
  - type: jsonl
    path: data/{execution_id}/books.jsonl
```

`start_urls` supplies the first requests. `allowed_domains` keeps the
spider on the bookstore. The first listing has no explicit page type,
so Webuse applies the `follow` rules under `pages.default`. The **Next**
link keeps using those rules. Book links switch to `detail`, where the
listing rules no longer apply.

**`max_depth` counts link hops.** The first listing is at depth 0. A book
on that listing is at depth 1. A book on the second listing is at depth 2.

| Setting | What it limits |
| --- | --- |
| `max_depth: 2` | How far the spider can travel from a starting URL. It can still visit many books. |
| `max_requests: 2` | How many requests the crawl can make in total. After the first listing, only one request remains. |

## How a page becomes a record

In **`spiders/books.py`**, `spider_config_path` connects the spider to its
YAML file. Webuse calls `parse_detail()` for links tagged `page_type: detail`.

```python
import re

import webuse
from pydantic import BaseModel


class Book(BaseModel):
    title: str
    availability: str
    stock: int | None = None


class BooksSpider(webuse.Spider):
    spider_config_path = "spiders/books.yaml"
    item_model = Book

    def parse_detail(self, response):
        title = response.find(css=".product_main h1")
        status = response.find(css=".product_main .availability")
        if title is None or status is None:
            raise ValueError(f"Missing book details on {response.url}")
        yield {"title": title.text(), "availability": status.text()}


class StockPipeline(webuse.ItemPipeline):
    def process_item(self, item: Book):
        match = re.search(r"(\d+) available", item.availability)
        if match:
            item.stock = int(match[1])
        return item
```

1. **`parse_detail(response)` runs once per detail page.** `find()` selects
   the first matching element and `text()` reads its contents. The parser
   yields a dictionary for the book.
2. **`item_model` validates the record.** Webuse converts the dictionary
   into a `Book` before passing it to the first pipeline.
3. **`process_item(item)` runs once per book.** It turns “22 available”
   into the integer `22`. If the page only says “In stock”, the count
   stays `null`. An unknown count is different from zero.
4. **The JSONL pipeline saves the result.** Pipelines run in the order
   listed in YAML. Returning the book passes it to the next pipeline.
   Returning `None` drops it.

Run a five-request sample from the project directory.

```bash
webuse crawl --spider books --max-requests 5
```

Open `data/<execution_id>/books.jsonl`. Only detail pages produce records,
so five requests can yield fewer than five books.

```json
{"title":"A Light in the Attic","availability":"In stock (22 available)","stock":22}
```

## When can you skip a Python function?

If all you need from the page is text, remove `parse_detail()` and add
this `detail` block alongside `default` under `pages`. Keep the existing
`follow` rules and pipelines.

```yaml
  detail:
    extract:
      books:
        fields:
          title: {css: .product_main h1, required: true}
          availability: {css: .product_main .availability, required: true}
```

The built-in `parse()` reads the [extraction rules](../../user-guide/extraction).
Here `books` names the record type, and each entry in `fields` reads text
from the first matching element. With `required: true`, a missing value
raises an extraction error.

If you keep `parse_detail()`, it takes precedence over the YAML extraction
rules for detail pages. Either way, `StockPipeline` receives a `Book` and
calculates the count.

## Where to make a change

| Task | What to use |
| --- | --- |
| Read several books from one listing | `item_css` in YAML or `response.find_all()` in Python |
| Read a link's full title or URL | `attr` in YAML or `link.attr("title")` and `link.attr("href")` in Python |
| Choose the next URL based on the page contents | Yield `response.follow(url, page_type="detail")` from a parser |
| Clean, filter, or save each record | [Item pipelines](../../references/pipelines) |
