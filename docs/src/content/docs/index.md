---
title: "Introduction"
description: "Extract book titles with Python or the CLI, build a crawler with Webuse Agent, and monitor scheduled runs on your machine."
---

Webuse is a web scraping framework with a built-in coding agent,
scheduler, and dashboard.

Scraping a bookstore takes a few lines of Python. Run that script every
morning and you'll soon have a harder question to answer. **Why did today's
crawl return only half as many books as yesterday's?**

Webuse helps you build the crawler and gives you the logs, records, and
metrics to investigate when something changes.

## The framework

After [installing Webuse](./user-guide/installation/), try reading the first
page of [Books to Scrape](https://books.toscrape.com/).

```python
import webuse

response = webuse.get("https://books.toscrape.com/")

for book in response.find_all(css=".product_pod h3 a"):
    print(book.attr("title"))
```

It produces:

```plain
A Light in the Attic
Tipping the Velvet
Soumission
Sharp Objects
Sapiens: A Brief History of Humankind
...
```

Webuse fetches the page with [curl_cffi](https://github.com/lexiforest/curl_cffi).
The store shortens long titles on the page, so we read the full title from
each link's `title` attribute. Try the same selector in your terminal to get
the titles as JSON.

```bash
webuse fetch https://books.toscrape.com/ \
  --css ".product_pod h3 a" --attr title --all
```

Why not Scrapy? If you still have concerns, read: [Webuse vs Scrapy](./user-guide/vs-scrapy).

## Build a crawler with AI

Now suppose you want prices and availability from every page. Start the local
UI with Node.js 22.19+ and Git installed.

```bash
webuse serve
```

[Connect a model](./user-guide/webuse-agent/#connect-a-model) and ask Webuse Agent,
the built-in coding agent powered by [Pi](https://pi.dev/), to try two pages first.

![Agent prompt asking for book titles, prices, availability, and detail links from two pages of Books to Scrape.](/screenshots/agent/03-describe-crawler.png)

The agent inspects the site, writes the crawler, and runs a sample. Open **Files**
to review the Python or YAML, then check **Data** for books from both pages.
Compare a few prices with the store before asking the agent to crawl the full catalog.

Already using Codex or Claude Code? [Connect your agent to Webuse](./cli/mcp/)
to create projects, run crawlers, and check the results in the same dashboard.
Simply run:

```bash
webuse mcp
```

## Key Features

<div class="webuse-features">
<article class="feature-access">

**Proxy and CAPTCHA escalation**

While planning your crawl, Webuse Agent checks for IP blocks and CAPTCHAs.
If it finds one, it asks whether to use a [proxy](./user-guide/sessions-and-proxies)
or a [CAPTCHA solver](./advanced/request-hooks#attach-a-captcha-solution-before-downloading).

</article>
<article class="feature-browser">

**Browser rendering**

Webuse ships with [Brimp](./advanced/browser), a dedicated browser runtime
designed for speed and stealth. Use it to render pages that load data with JavaScript.

</article>
<article class="feature-resume">

**Pause and resume**

Pause a Webuse spider at any time. Webuse saves request progress in
[SQLite](./advanced/state#recovery-and-concurrency) so you can resume without
fetching completed pages again.

</article>
<article class="feature-cloudflare">

**Cloudflare bypass**

Brimp can fly under Cloudflare’s radar on some sites. You can reuse
Brimp’s session cookies with `curl_cffi`.

</article>
<article class="feature-markdown">

**Markdown extraction**

Coming soon to [Webuse Cloud](./user-guide/cloud#cloud-services--coming-soon).
Defuddle will turn articles into clean Markdown, leaving out navigation menus,
ads, and other distractions.

</article>
<article class="feature-dashboard">

**Dashboard and metrics**

Is your crawler running smoothly? Check run status and logs in the built-in
[dashboard](./user-guide/dashboard#3-check-the-logs-and-records).
[Set up Prometheus](./user-guide/prometheus) to track request rates, errors, and item counts.

</article>
</div>

## Keep it running

Use the [dashboard](./user-guide/dashboard/) to schedule a repeated crawl.
Keep `webuse serve` running so the scheduler can start each job.

[Start Prometheus and the StatsD exporter](./user-guide/prometheus)
before the first run. Open **Monitor** to compare today's totals with yesterday's.
If the book count drops by half, two numbers can narrow down the problem.

- **Fewer requests completed?** Check whether the crawler followed the next-page link.
- **Just as many requests, fewer items processed?** [Check the selectors](./examples/#repair-missing-prices)
  against the store's current HTML.

Enable the [monitoring agent](./user-guide/monitoring-agent) to get a
warning in the home conversation when it spots a drop.

![Book catalog execution totals show 2 completed requests, 40 items processed, and no request errors.](/screenshots/agent/11-monitoring.png)

## Why Webuse?

- **It works locally.** Your code and results stay on disk. You can run crawlers
  without a [Webuse Cloud](./user-guide/cloud/) account.
- **Use your own tools.** Edit the same project with Webuse Agent, Codex, Claude,
  or your editor. Track changes with Git.
- **Choose when to use a model.** An agent can write the crawler once.
  A CSS-based crawler like the book example runs without a model.
- **Bring your Scrapy project.** Webuse Agent converts your spiders in a
  separate workspace so you can compare the results with the original.

## What's next?

- [See how Webuse works](./concepts/how-it-works), from the first prompt to a scheduled crawl.
- [Build with the Agent](./user-guide/webuse-agent/) or [write the book crawler in code](./user-guide/build-with-code/).
- [Convert Scrapy to Webuse](./user-guide/convert-scrapy) and check a sample.
- [Try the agent examples](./examples) for pagination, JavaScript rendering, and recovery.
- [Frequently asked questions](./user-guide/faq)
