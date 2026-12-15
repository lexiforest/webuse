---
title: "Custom crawl commands"
description: "Run a script or an existing crawler from the dashboard with its own command."
---

By default, the dashboard runs the Webuse spiders registered in `webuse.yaml`.
Set `crawl_command` to run a different program in the project workspace.
This setting applies to dashboard executions. The `webuse crawl` CLI always
runs registered Webuse spiders.

To migrate your code to the Webuse framework, follow
[Convert Scrapy to Webuse](../../user-guide/convert-scrapy).

## Prepare the workspace

[Create a dashboard workspace](../../user-guide/dashboard#create-a-dashboard-workspace)
and copy your source and dependency manifests into it. For Scrapy, put
`scrapy.cfg` and its Python package at the workspace root. Recreate the
environment there with `uv sync` if your project uses uv. Make sure the server
can find `uv` on its PATH.

## Set the command

Open `webuse.yaml` in **Files** and add one of the following commands.
These examples use a POSIX shell. Omit `crawl_command` or leave it empty
to restore the default runner.

### Python script

```yaml
crawl_command: uv run --no-sync python crawler.py
```

Write records to `WEBUSE_DATA_DIR` so they appear in **Data → Files**.
Webuse creates a separate directory for each execution under
`PROJECT/data/<execution_id>/`. For example, adapt your script's output loop:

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

The fallback lets the script run outside Webuse.

### Scrapy spider

For a Scrapy project with Scrapy installed in its uv environment:

```yaml
crawl_command: uv run --no-sync scrapy crawl books -o "$WEBUSE_DATA_DIR/books.jsonl"
```

Replace `books` with your spider name. For an initial check, add
`-s CLOSESPIDER_ITEMCOUNT=10` to the command. In-flight requests can
produce additional items.

## Validate a small run

Set a limit in your crawler, save the files, and click **Run**. Open **Logs**
and download the output from **Data → Files**. Compare records with the source
before removing the limit. A zero exit code marks success. A nonzero code marks
failure. Output written before failure or cancellation remains available.

| Capability | Custom command behavior |
| --- | --- |
| Logs, cancellation, schedules | Available through the dashboard. |
| Output downloads | Files under `WEBUSE_DATA_DIR` appear in Data. |
| Record previews and crawl metrics | Require instrumentation. Check the output file even if the preview is empty. |
| Agent sample limit | Custom code must enforce `WEBUSE_MAX_REQUESTS`. The sample also has a 60-second deadline. |
| Pause and resume | Unavailable for custom commands. |

Once validated, follow [Set a schedule](../../user-guide/dashboard#4-set-a-schedule)
to add a UTC schedule. Keep `webuse serve` running for scheduled executions.
