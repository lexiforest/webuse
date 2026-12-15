---
title: "Architecture"
description: "Follow a dashboard execution from the local scheduler to the Python crawler and back to the results."
---

When you click **Run**, you can close the browser tab and the crawl will
continue. The browser displays the dashboard. The local service you started
with `webuse serve` manages the work.

<figure>
  <a href="../../diagrams/architecture-overview.png">
    <img src="../../diagrams/architecture-overview.png" width="1536" height="1024" alt="The dashboard calls the Node service, which launches a Python crawler. Both use the project files on disk. SQLite holds metadata and execution history." />
  </a>
</figure>

## What happens when you click Run?

1. **The dashboard queues an execution.** Webuse gives this run an ID.
   A scheduled crawl enters the same queue when its UTC schedule is due.
2. **The orchestrator starts Python.** When a slot opens, the Node service
   launches `webuse crawl` by default. The crawler reads the project's
   current files. A chat session is optional.
3. **The spider processes pages.** For the bookstore, the spider starts at
   the catalog, extracts a record for each book, and follows the next link.
   A pipeline can write those records to a JSONL file.
4. **The dashboard shows the results.** Open **Logs** to follow the process
   or **Data** to inspect a preview and download the output files.

## What belongs to a project or a run?

A **project** is the crawler you maintain. An **execution** is one attempt
to run it. Yesterday's and today's executions can share the same spider
while keeping separate output and logs.

| What you need | Where to look |
| --- | --- |
| Spider code, selectors, and schedule | The project directory shown beside the project tabs. |
| Project details, execution history, and agent conversations | The local service's SQLite database. |
| Request progress for recovery | SQLite files under `.webuse/state/` by default. |
| Checkpoints, diagnostics, and logs for a dashboard run | `.webuse/executions/<id>/` and `.webuse/logs/<id>/`. |
| Files a crawler writes to the dashboard output directory | `data/<id>/` under the project root. |

## Can I run the crawler on its own?

Yes. From a project directory, `webuse crawl` starts the Python crawler
directly. This works without the dashboard or a Webuse Cloud account.
Use the [local service](../../cli/serve) when you want the agent, execution
history, or built-in scheduler.

For implementation details, see the [architecture overview for contributors](../../advanced/overview).
