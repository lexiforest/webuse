---
title: "Run existing code"
description: "Run Scrapy projects and scripts in the dashboard without converting them."
---

Keep your crawler's framework and entry point. The local dashboard can run a
shell command from its workspace, capture logs, list output files, and schedule
executions. Adopting the Webuse Python framework is optional.

## Create a dashboard workspace

1. Follow [Installation](../installation/) and start `webuse serve`.
2. On the home screen, choose **New project**, name it `Existing Books`, and
   click **Create project**.
3. In the project, note the **Workspace** path beside the tabs. With default
   settings it is `~/webuse-projects/existing_books`.
4. Copy your crawler's source and dependency manifests into that directory.
   For Scrapy, put `scrapy.cfg` and its Python package at the workspace root.
   Keep the generated `webuse.yaml`; merge configuration if your source already
   has one. Recreate the environment from your dependency manifest rather than
   copying a virtual environment. Supply credentials through runtime configuration.

Creating the project registers it with the dashboard; copying a folder under
`~/webuse-projects` alone does not register it. The UI does not currently attach
an arbitrary source directory. Your original project remains separate from
the workspace copy; choose which copy you will edit and track with Git.

Install your crawler's dependencies before running it. For an existing uv
project, run `uv sync` from the workspace. Use its environment explicitly in
the command below, or ensure the required executables are on the server's PATH.

## Set the command

Edit the workspace's `webuse.yaml` in **Files** or your editor. Keep its existing
settings and add `crawl_command`. These examples use a POSIX shell.

For a Scrapy project with Scrapy installed in its uv environment:

```yaml
crawl_command: uv run --no-sync scrapy crawl books -o "$WEBUSE_DATA_DIR/books.jsonl"
```

Replace `books` with your spider name. Webuse supplies an execution-specific
output directory; Scrapy writes the JSONL file there.

For an existing Python script in a uv environment:

```yaml
crawl_command: uv run --no-sync python crawler.py
```

Have the script write its records under `WEBUSE_DATA_DIR`. For example, adapt
its existing output code:

```python
import json
import os
from pathlib import Path

output_dir = Path(os.environ.get("WEBUSE_DATA_DIR") or "data")
output_dir.mkdir(parents=True, exist_ok=True)
with (output_dir / "records.jsonl").open("w", encoding="utf-8") as output:
    for record in records:  # Your crawler's existing iterable of dictionaries.
        output.write(json.dumps(record, ensure_ascii=False) + "\n")
```

The fallback lets the script run outside Webuse. `crawl_command` is a dashboard
setting; `webuse crawl` runs registered Webuse spiders and does not dispatch
arbitrary shell commands.

## Validate a small run

Use your crawler's own request or item limit before clicking **Run**. For an
initial Scrapy check, add `-s CLOSESPIDER_ITEMCOUNT=10` to the command; in-flight
requests can produce additional items. Remove the limit only after reviewing
the sample.

Open the execution's **Logs** and **Data → Files**, download the output, and
compare records with the source. A zero exit code marks success; a nonzero code
marks failure. Output written before failure or cancellation remains available.

| Capability | Custom command behavior |
| --- | --- |
| Logs, cancellation, schedules | Available through the dashboard. |
| Output downloads | Files under `WEBUSE_DATA_DIR` appear in Data. |
| Record previews and crawl metrics | Framework instrumentation is not added automatically; a missing preview does not mean the output file is empty. |
| Harness sample limit | Custom code must enforce `WEBUSE_MAX_REQUESTS`; the sample also has a 60-second deadline. |
| Pause and resume | Not supported for custom commands. |

Once validated, follow [Dashboard](../dashboard/#4-set-a-schedule) to add a UTC
schedule. Keep `webuse serve` running for scheduled executions.

## Optional: convert Scrapy to Webuse

Choose **Convert a Scrapy project** only if you want the agent to adapt your
code to the Webuse framework. It copies the source into a new workspace and
opens Harness; it requires a [compatible model](../settings/#model-compatibility).
Review the changes and validate the converted crawler before running it.

See the [conversion walkthrough](../dashboard/#convert-an-existing-scrapy-project)
for copying behavior and exclusions, or [Scrapy and Webuse](../vs-scrapy/)
for framework differences.
