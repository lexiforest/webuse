---
title: "Examples"
description: "Find a crawler example for the task you want to complete."
---

Use these recipes to run a small crawler, inspect its output, and change one
part of its behavior. The complete projects and fixture pages live in
[`examples/cookbook`](https://github.com/lexiforest/webuse/tree/main/examples/cookbook).
Start with [Installation](../user-guide/installation/) for the Webuse CLI.

| Task | Example | What it demonstrates |
| --- | --- | --- |
| Collect a catalog | [Catalog and pagination](./catalog/) | Four product records from two listing pages. |
| Collect articles | [Article detail pages](./articles/) | Follow an index and extract dates and paragraph arrays. |
| Render JavaScript | [JavaScript content](./javascript/) | Wait for rendered content and validate two quotes. |
| Keep a Scrapy crawler | [Existing Scrapy project](./scrapy/) | Run the original crawler and save dashboard-downloadable files. |
| Repair missing fields | [Fix a broken selector](./repair-selector/) | Reproduce a layout change, inspect evidence, and check the repair. |
| Run again or finish a partial crawl | [Repeat and recover](./repeat-and-recover/) | Separate fresh runs, recurring schedules, and checkpoint resume. |

## Start the fixture site

The recipes use a tiny local website with known records. No model, credentials,
or Cloud account is needed. JavaScript rendering additionally needs a
[supported browser runtime](../references/harness/#tools), and the Scrapy recipe
installs Scrapy in its own environment.

Get the examples and start the fixture server in a terminal:

```bash
git clone https://github.com/lexiforest/webuse.git
cd webuse
uv run --no-project python3 -m http.server 8765 --bind 127.0.0.1 --directory examples/cookbook/site
```

If you already have a checkout, run only the server command from its root.
Keep this terminal open. In another terminal, begin each recipe from the
checkout root. Stop the server with **Ctrl+C** when finished.

Open `http://127.0.0.1:8765/catalog/` to check that the fixture is reachable.
These examples disable robots checks only for the local fixture. When adapting
one to another website, review its crawl policy, allowed domains, limits, and
selectors. For a nondefault port, include the port in `allowed_domains` and
update the fixture URLs together.

## More patterns

- [Custom Python parsing](../user-guide/writing-code/#custom-parsing-with-python-and-yaml)
- [Model-controlled book crawler](../advanced/agentic/)
- [One-page crawler with Codex, Claude, or your editor](../user-guide/build-with-code/)

Check the records as well as the exit status when adapting an example. Once your
sample is correct, use the [Dashboard](../user-guide/dashboard/) for executions,
logs, output downloads, and schedules.
