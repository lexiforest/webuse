---
title: "Build with Harness"
description: "Build and test your first crawler with the Webuse coding assistant."
---

Describe the data you want in natural language, let the harness write the crawler, then
review a small sample before running it. Your code and results stay on your machine.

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

![Webuse home screen with a prompt to describe a crawler.](/screenshots/harness/01-run-locally.png)

## Connect a Model

Click the model indicator to open **Settings**. Select a discovered LM Studio
or Ollama model, or enter your provider's **Base URL**, **Model**, and **API key**.

Choose a model and endpoint that meet the
[Harness compatibility requirements](../settings/#model-compatibility), then
click **Save & Apply**. Model discovery alone does not verify compatibility.

![Model settings with provider connection and context limit fields.](/screenshots/harness/02-connect-model.png)

## Describe Your Crawler

On **What do you want to crawl?**, enter a URL, the fields you need, and a small
test limit:

> Crawl https://books.toscrape.com/. Extract each book's title, price,
> availability, and detail-page URL. Stay on this site and test two pages first.

![A crawler request entered in the Harness prompt.](/screenshots/harness/03-describe-crawler.png)

Send the message. Webuse creates a project, and Harness inspects the site,
writes files, and tests the crawler. You can follow its tool activity as it works.

Open **Files** to review the generated code. Click **Stop** to interrupt Harness;
completed edits remain saved.

## Test and Refine

Check the sample's **Data** and **Logs** in the [Dashboard](../dashboard/).
Compare a few records with the website, including missing or incorrect values.

![Data view showing an extracted record from an example quotes crawler.](/screenshots/harness/04-test-and-refine.png)

Ask for a specific correction:

> Convert the price to a number. Test the same two pages and show me the records.

If access fails, ask Harness to inspect the execution and explain the evidence.
A successful process does not guarantee correct data.

## Review and Run

Save any edits you made in **Files**, then follow the
[Dashboard guide](../dashboard/#2-run-the-crawler) to run the crawler or schedule it.
Harness edits are saved automatically; all executions use the current files.

![Generated YAML open in the file editor beside the Harness conversation.](/screenshots/harness/05-review-code.png)

Keep `webuse serve` running for scheduled jobs. Reopen your conversation from
**Projects** whenever you need to adjust the crawler. Use Git for code history.

For tool calls, limits, and session behavior, see the
[Harness reference](../../references/harness/). To write a crawler yourself,
see [Build with code](../build-with-code/). To keep an existing crawler,
see [Run existing code](../existing-code/).
