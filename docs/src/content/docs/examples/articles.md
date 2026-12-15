---
title: "Article detail pages"
description: "Follow an article index and extract structured detail-page records."
---

Follow an index to two article pages, then collect each article's ID, title,
publication date, and ordered paragraphs. The index itself emits no record.

[Ask Webuse Agent to follow the article links](../#follow-article-links).

## Run the project

Start the [fixture site](../#start-the-fixture-site), then from the checkout root:

```bash
cd examples/cookbook/articles
webuse crawl --spider articles --max-requests 3 -o articles.jsonl
```

The [complete project](https://github.com/lexiforest/webuse/tree/main/examples/cookbook/articles)
contains `webuse.yaml` and `spiders/articles.yaml`. The root registers the YAML
spider. The spider routes links to a separate page type:

```yaml
pages:
  default:
    follow:
      - css: a.article
        page_type: detail
        same_domain: true
  detail:
    extract:
      articles:
        fields:
          id:
            css: article
            attr: data-id
            required: true
          title:
            css: h1
            required: true
          published:
            css: time
            attr: datetime
            required: true
          paragraphs:
            css: .body p
            all: true
```

The `detail` rules apply to the followed article pages. `all: true` returns
paragraphs in document order. No `item_css` is needed because each detail page
represents one article.

## Check the result

Expect **two records**, IDs `a1` and `a2`. The `a1` record is:

```json
{"id":"a1","title":"A small garden","published":"2026-01-01","paragraphs":["Start with herbs.","Water in the morning."],"_type":"articles"}
```

Check that both records have two nonempty paragraphs and a date from the
`datetime` attribute. Record order need not be your downstream sort order;
sort explicitly if required.

An empty output after `--max-requests 1` is expected: that request fetched
only the index. It is not evidence of broken extraction. Three requests cover
the index and both details. For real sites, test an article with missing optional
metadata and one with a different layout before expanding the crawl.
