---
title: "Troubleshoot a crawl"
description: "Use response, execution, and output evidence to isolate a failing crawl."
---

Start with the failing execution's **Logs**, **Data → Files**, and exact command.
Record the project, spider, input URL, and request limit. Reproduce with a small
sample before changing the crawler or its infrastructure.

## Find the failing layer

| Symptom | First check | Next action |
| --- | --- | --- |
| No project or spider found | Current directory and `webuse.yaml` registry. | Enter the project and use its registered spider name; a Python file is not a CLI crawl target. |
| Import error | Python environment and installed dependencies. | Run with the intended interpreter; dashboard workers normally use the launcher's Python. |
| `Required field has no value` | The actual response and field selector. | Verify the record container, then follow [selector repair](../../examples/repair-selector/). |
| Successful run, zero records | Response body, `item_css`, page type, and request budget. | A listing-only sample may not reach detail pages. Check [article routing](../../examples/articles/). |
| Only the first page appears | Next-link selector, depth, request limit, and scope. | Include nondefault ports in `allowed_domains`; verify the next URL is inside scope. |
| URL is skipped | Logs for rules, robots, or dedupe exclusions. | Adjust only the policy that is actually excluding intended work. |
| HTTP 401 or login redirect | Session expiry and the final response URL. | Refresh valid session configuration and verify access with the same client. |
| HTTP 403 or challenge HTML | Content, headers, redirects, and known challenge evidence. | Use [Protection detection](../../references/protection-detection/); do not infer an IP block from status alone. |
| HTTP 429 | `Retry-After`, concurrency, and account/provider limits. | Slow down and bound retries; review [Sessions and proxies](../sessions-and-proxies/). |
| Browser wait fails | Browser startup versus missing rendered content. | Check platform support, script errors, and whether the wait selector matches exactly one element. |
| Pipelines require `BaseModel` items | Item model and pipeline configuration. | Set `Spider.item_model`, return model items, or configure the extraction item's `item_model`. |
| Data preview is empty | Original output files and preview instrumentation. | Custom commands can produce valid files without previews; write under `WEBUSE_DATA_DIR`. |
| Monitor charts are blank | Prometheus connection and instrumentation. | Follow [Monitoring setup](../../advanced/monitoring/); logs and files work independently. |
| Model is listed but a turn fails | Required API, streaming, and tool support. | Check [Model compatibility](../settings/#model-compatibility); discovery does not test inference. |

## Compare one variable at a time

Use the same URL, credentials, request settings, and environment as the failing
crawl. A successful `fetch` with different cookies or proxy settings does not
explain a failing crawler. Likewise, Harness's inspection request is not a
reproduction of the project's HTTP client.

For the catalog fixture, compare a direct selector check with a bounded crawl:

```bash
webuse fetch http://127.0.0.1:8765/catalog/ --css "article.product h2" --all
cd examples/cookbook/catalog
webuse crawl --spider catalog --max-requests 2 -o sample.jsonl
```

If selection succeeds but the crawl does not, inspect its registration,
page rules, item model, pipelines, and effective configuration. If both fail,
start with access and response content. After a repair, rerun the same sample
and [validate its records](../validate-data/).

## Startup, scheduling, and recovery

| Symptom | Check |
| --- | --- |
| `webuse serve` says compiled UI is missing | Editable installs skip the UI build. Use a released package or the [source development workflow](../../advanced/harness-internals/#source-development). |
| Port cannot be opened | Stop the process already using it or select another `--port`; check the server's startup output. |
| Project disappears after restart | Confirm the same database and workspace paths are in use, including mounted volumes. |
| Schedule did not run | Keep the service running and computer awake; cron uses UTC. Invalid configuration or an active/paused execution can prevent a new scheduled job. |
| Resume fetches nothing | A completed checkpoint has no unfinished requests; use a new crawl to revisit seeds. |
| Crawl was interrupted by a restart | Inspect its recorded status, partial output, and checkpoint before deciding to resume or start fresh. |

See [Keep crawlers running](../persistent-operation/) for service lifetime,
storage, and restart behavior.

## Report a reproducible problem

Include the Webuse version, operating system, command, relevant YAML, a short
log excerpt, expected output, and actual output. Preserve an HTML fixture if
possible. Remove credentials and private content from shared examples. State
which checks passed and which behavior remains unverified.
