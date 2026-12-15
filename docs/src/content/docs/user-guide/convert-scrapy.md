---
title: "Convert Scrapy"
description: "Convert a Scrapy project in a separate workspace and check the Webuse spider against known results."
---

Webuse Agent converts your Scrapy spiders, settings, middleware, and pipelines
into a Webuse project. It works on a copy, so you can compare both versions
and keep your original project unchanged.

Want to try it first? [Convert the sample catalog](../../examples/scrapy)
and check the four products it should return.

## Open your Scrapy project

[Install Webuse](../installation), start `webuse serve`, and
[connect a model](../webuse-agent#connect-a-model).

1. Click **+** beside **Projects** and select **Convert a Scrapy project**.
2. In **Scrapy project directory**, enter the path on the machine running
   Webuse, such as `~/projects/books`. Choose the folder containing
   `scrapy.cfg`, or the folder containing your standalone spider.
3. Enter a **New Webuse project name**, such as `Books Webuse`.

## Choose what to preserve

- **Preserve existing behavior** if other tools depend on how your spider
  follows links, filters requests, or writes records. The agent reports
  anything it cannot preserve.
- **Allow adaptations** if the agent can change how the crawler works while
  keeping its purpose and output format. It explains the changes.

Select **Review conversion**. Check the destination and **Files to copy**.
Include shared helpers and dependency manifests. Webuse skips Git history,
installed environments, caches, runtime directories, and `.env` secrets.
Configure credentials separately in the new workspace.

## Review the conversion

Click **Convert with agent**. Webuse copies the files and opens the **Agent**
tab. The agent checks each spider and its supporting code, then uses focused
tests or saved responses to validate the conversion.

Review the agent's report for changes, blockers, and behavior it couldn't
verify. In **Files**, check that `webuse.yaml` registers your spiders and
that their callbacks, pagination rules, and pipelines match what you expect.
See [Webuse vs Scrapy](../vs-scrapy) for the corresponding settings.

## Check a sample

Pick a page with known results and ask the agent to test the converted spider.
For example, if your spider is called `books`:

```prompt
Run the converted books spider for at most two requests. Check that it follows the next-page link and returns a title, price, and URL for each book. Show me any missing fields or duplicate URLs.
```

Compare the records in **Data** with your original output. Check field types
and values as well as counts. Once the sample matches, use the
[dashboard](../dashboard#2-run-the-crawler) to run or schedule the crawler.
