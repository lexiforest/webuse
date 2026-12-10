---
title: "webuse telemetry"
description: "Manage usage telemetry."
---

View or change optional product telemetry:

```bash
webuse telemetry status
webuse telemetry preview
webuse telemetry enable
webuse telemetry disable
```

The action defaults to `status`. Each command prints an indented JSON snapshot;
`preview` lets you inspect telemetry without sending it. `enable` and `disable`
save the shared preference for CLI and UI use.

Set `WEBUSE_TELEMETRY=0` to force telemetry off. No collection or delivery occurs
without a configured receiving endpoint. See [Usage telemetry](../../references/telemetry/)
for collected fields, environment overrides, and delivery behavior.

## Arguments and output

| Argument | Behavior |
| --- | --- |
| `status` | Default action; print the current telemetry snapshot. |
| `preview` | Print the snapshot without changing consent. |
| `enable`, `disable` | Save consent, then print the snapshot. |
| `-h`, `--help` | Show usage and exit. |

Successful commands exit 0. Invalid actions are parser errors and exit 2;
configuration read/write failures exit nonzero. The snapshot is pretty JSON,
not a one-line JSONL record.
