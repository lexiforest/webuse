---
title: "Environment variables"
description: "Runtime paths, model overrides, service settings, and variables supplied to crawler executions."
---

Set service variables before starting Webuse. Per-project YAML fields and their
precedence are listed in [Configuration](../config/); global file settings are
described in [Settings](../../user-guide/settings/). Environment variables are
not automatically substituted into arbitrary YAML strings.

## Paths and service

| Variable | Default or behavior |
| --- | --- |
| `WEBUSE_CONFIG_PATH` | Global YAML file; normally `~/.webuse/config.yaml`. |
| `WEBUSE_UI_DATA_DIR` | Default for `webuse serve --data-dir`; otherwise `~/.webuse`. Explicit CLI value wins. |
| `WEBUSE_DB_PATH` | Database path; otherwise `<data-dir>/webuse.db` through the Python launcher. |
| `WEBUSE_WORKSPACE_DIR` | Project root; normally `~/webuse-projects`, independently of `--data-dir`. |
| `WEBUSE_MEMORY_DIR` | Directory for [Memory](../../user-guide/settings/#memory). Defaults to `~/.webuse/memory` or `/opt/webuse/memory` in the Docker image. |
| `WEBUSE_PYTHON_COMMAND` | Worker interpreter. The Python launcher defaults it to its own interpreter. |
| `WEBUSE_CONCURRENCY` | Default control-plane execution concurrency, otherwise 4; saved runtime settings may override it. Not HTTP concurrency inside one crawl. |
| `WEBUSE_POLL_MS` | Queue polling interval in milliseconds; defaults to 1000, minimum 250. |
| `WEBUSE_LOG_MAX_BYTES` | Execution log segment size; default 10 MiB, accepted range 65,536–1,073,741,824 bytes. |
| `WEBUSE_LOG_MAX_FILES` | Retained segments per execution; default 5, accepted range 1–1,000. |
| `HOST`, `PORT` | Bind settings when running the Node server directly. `webuse serve` sets these from its `--host` and `--port` arguments. |

The container deployment supplies its own path defaults; see
[Keep crawlers running](../../user-guide/persistent-operation/).

## Models and telemetry

| Variable | Behavior |
| --- | --- |
| `WEBUSE_LLM_API_KEY`, `OPENAI_API_KEY` | Model credential; the nonempty `WEBUSE_` value takes precedence. |
| `WEBUSE_LLM_BASE_URL`, `OPENAI_BASE_URL` | Model API root, with the same precedence. |
| `WEBUSE_LLM_MODEL`, `OPENAI_MODEL` | Model name, with the same precedence. |
| `WEBUSE_LLM_PROVIDER`, `OPENAI_PROVIDER` | Python global model provider setting. |
| `WEBUSE_LOCAL_MODEL_HOST` | Host for local provider discovery; default `127.0.0.1`. |
| `WEBUSE_PROMETHEUS_URL` | Override the control plane's configured Prometheus endpoint. |
| `WEBUSE_STATSD_HOST`, `WEBUSE_STATSD_PORT` | UDP metric receiver; defaults to `127.0.0.1:8125`. |
| `WEBUSE_METRICS_ENABLED` | Set to `1` for automatic CLI crawl instrumentation; the orchestrator defaults its workers to enabled. `0` disables it. |
| `WEBUSE_TELEMETRY` | Set to `0` to force usage telemetry off. |
| `WEBUSE_TELEMETRY_ENDPOINT` | Usage-telemetry receiving endpoint; no delivery without an endpoint. |

These model variables override the global model file fields. Explicit Python/CLI
model options can override inherited settings. An endpoint still needs the
[protocol required by its feature](../../user-guide/settings/#model-compatibility).
For metric emission variables, see [Monitoring Architecture](../../advanced/monitoring/).

## Supplied to managed local executions

The orchestrator supplies these values to crawler subprocesses. Custom commands
can consume them; they do not create a Cloud deployment API.

| Variable | Meaning |
| --- | --- |
| `WEBUSE_PROJECT_ID`, `WEBUSE_EXECUTION_ID` | Current project and execution identity. |
| `WEBUSE_DATA_DIR` | Execution output directory for file listing and downloads. |
| `WEBUSE_SAMPLE` | `true` for a sample run by the agent, otherwise `false`. |
| `WEBUSE_MAX_REQUESTS` | Sample request limit as text; empty for ordinary runs. Custom commands must enforce it themselves. |
| `WEBUSE_PREVIEW_URL`, `WEBUSE_PREVIEW_TOKEN` | Bounded preview endpoint and bearer token. Do not log the token. |
| `WEBUSE_CHECKPOINT_PATH`, `WEBUSE_DIAGNOSTICS_PATH` | Execution checkpoint and response-diagnostics locations. |
| `WEBUSE_METRICS_ENABLED`, `WEBUSE_METRICS_INSTANCE` | Metric-emission enablement and instance identity. |
| `WEBUSE_TELEMETRY_OWNER` | Set to `node` so the control plane owns execution usage events. |

Write complete datasets under `WEBUSE_DATA_DIR`; previews are separate and
bounded. See [Custom crawl commands](../../advanced/custom-commands).
