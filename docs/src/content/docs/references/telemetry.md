---
title: Usage telemetry
description: Optional product telemetry, consent controls, and the sender contract.
---

Usage telemetry is enabled by default when a receiving endpoint is configured.
Existing opt-outs remain disabled. Clear **Enable telemetry** in Settings or use the
CLI to opt out. Commands never prompt. This preference is separate from the
dashboard's crawler metrics.

```bash
webuse telemetry status
webuse telemetry enable
webuse telemetry disable
```

Set `WEBUSE_TELEMETRY=0` to force telemetry off, regardless of the saved choice.
Disabling clears queued events and cancels an active Node upload. Data already
transmitted cannot be recalled. Preferences are shared through
the `telemetry` section of `~/.webuse/config.yaml`; `WEBUSE_CONFIG_PATH`
overrides this path.
Its local revision token invalidates older queues and is never transmitted.

## What is collected

| Event | Fields |
| --- | --- |
| `project_created` | Workflow: UI, Webuse Agent, CLI, or custom command |
| `feature_used` | Named UI feature |
| `turn_completed` | Webuse Agent/workspace chat, outcome, duration bucket, tool/retry count buckets |
| `tool_completed` | Built-in tool name, outcome, duration bucket, error category |
| `crawl_started` | Workflow and sample/manual/scheduled kind |
| `crawl_completed` | Workflow, kind, outcome, duration bucket, whether records were produced |
| `first_sample_records` | Time bucket from project creation to its first successful agent sample with records |
| `command_completed` | CLI command, outcome, duration bucket, error category |

Every event includes the UTC day, Webuse version, OS family, architecture,
sender (`node` or `python`), and runtime major version. Development Node servers
report version `unknown` unless `WEBUSE_VERSION` is provided; `webuse serve`
supplies the packaged version.

There are no persistent identifiers or free-form properties. Prompts, thinking,
answers, source code, URLs, domains, filesystem paths, raw errors, credentials,
and scraped records are excluded. Unknown fields and values reject the entire
event. See `src/webuse/telemetry-schema.json` for the shared allowlist.

Counts describe activity, not unique users or retention. Without identifiers,
events cannot be joined into individual user journeys. `first_sample_records`
is calculated locally and sends only a coarse duration.

In Settings, expand **View telemetry payload** to inspect the Node server's
pending events and last attempted batch. Previewing never sends data.
`webuse telemetry preview` shows the current CLI process's queue; short-lived
CLI processes do not preserve a sent-event history.

## Receiving endpoint

The receiver is configured separately. There is no default destination:

```bash
export WEBUSE_TELEMETRY_ENDPOINT=https://telemetry.example.com/events
webuse serve
```

Without a valid endpoint, nothing is collected or sent. A saved opt-out or
`WEBUSE_TELEMETRY=0` disables collection and delivery.
Endpoints must use HTTPS without URL credentials, query strings, or fragments.
Redirects are not followed. The sender supplies no authentication credentials.

The request is a JSON `POST` with this envelope:

```json
{
  "schema_version": 1,
  "events": [
    {
      "event": "tool_completed",
      "day": "2026-11-25",
      "source": "node",
      "version": "0.0.4",
      "os": "darwin",
      "arch": "arm64",
      "runtime_major": 22,
      "properties": {
        "tool": "browser_fetch",
        "outcome": "failed",
        "duration": "10_60s",
        "error": "timeout"
      }
    }
  ]
}
```

Return a `2xx` response to accept a batch. Node retries connection failures,
`429`, and `5xx` responses up to three total attempts, five seconds apart.
Requests time out after one second. Permanent failures and timed-out batches
are dropped. The queue is capped at 100 events; batches contain at most 20.

CLI delivery runs in a daemon thread with two attempts per batch and a
0.4-second HTTP timeout. Command exit waits at most one second. Both senders use
memory-only queues; process exit may lose events, and retries may duplicate
them. Delivery failures never change the command or crawl outcome.

Node owns managed execution telemetry. It marks crawler subprocesses with
`WEBUSE_TELEMETRY_OWNER=node` so Python does not report those events again.
Python reports standalone CLI activity. Direct Python library use emits no
product telemetry.

The receiver necessarily sees the connection's source IP. Avoid retaining it
in receiver or proxy logs, and avoid joining events to authenticated accounts.
Receiver storage, access controls, and retention are managed separately.
