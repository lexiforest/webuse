---
title: "Build with webuse agent"
description: "Build and test your first crawler with Webuse Agent."
---

Describe the data you want. Webuse Agent, the built-in coding agent, writes the
crawler and runs a small sample for you to review. The code and results stay on your machine.

## Run Locally

Install Webuse with Python 3.11.4+ and Node.js 22.19+. See
[Installation](../installation/) for requirements.

```sh
pip install webuse

webuse serve
```

Or, from an existing uv project:

```sh
uv add webuse
uv run webuse serve
```

Open `http://127.0.0.1:2951/` if the browser does not open automatically.

![Webuse home screen with a prompt to describe a crawler.](/screenshots/agent/01-run-locally.png)

## Connect a Model

Click the model indicator to open **Settings → Model**. Select **Vendors**,
choose [your provider](../settings/#model-configuration), and enter your **API key**.
Keep the default **Model** or choose another from the list. Click **Save & Apply**.

![The Vendors tab with DeepSeek selected, its model dropdown, and a masked API key.](/screenshots/agent/02-connect-model.png)

Use **Local** for a discovered model or **Custom** for another
[compatible endpoint](../settings/#model-compatibility).

## Describe Your Crawler

On **Home**, enter a URL, the fields you need, and a small test limit under
**What would you like to crawl?**

```prompt
Crawl https://books.toscrape.com/. Extract each book's title, price, availability, and detail-page URL. Stay on this site and test two pages first.
```

![The Home prompt asks Webuse to test two pages of Books to Scrape.](/screenshots/agent/03-describe-crawler.png)

Send the message. Webuse creates a project, and the agent inspects the site,
writes files, and tests the crawler. You can follow its tool activity as it works.

Open **Files** to review the generated code. Click **Stop** to interrupt the agent;
completed edits remain saved.

## Test and Refine

Check the sample's **Data** and **Logs** in the [Dashboard](../dashboard/).
Compare a few records with the website, including missing or incorrect values.

![Data shows the books.jsonl download and a preview of the extracted books.](/screenshots/agent/04-test-and-refine.png)

Ask for a specific correction:

```prompt
Convert the price to a number. Test the same two pages and show me the records.
```

If access fails, ask the agent to inspect the execution and explain the evidence.
A successful process does not guarantee correct data.

## Review and Run

Save any edits you made in **Files**, then follow the
[Dashboard guide](../dashboard/#2-run-the-crawler) to run the crawler or schedule it.
The agent’s edits are saved automatically; all executions use the current files.

![Generated YAML open in the file editor beside the agent conversation.](/screenshots/agent/05-review-code.png)

Keep `webuse serve` running for scheduled jobs. Reopen your conversation from
**Projects** whenever you need to adjust the crawler. Use Git for code history.

For tool calls, limits, and session behavior, see the
[Webuse Agent reference](../../references/agent/). To write a crawler yourself,
see [Build with code](../build-with-code/). Already have a Scrapy project?
[Convert it to Webuse](../convert-scrapy).
