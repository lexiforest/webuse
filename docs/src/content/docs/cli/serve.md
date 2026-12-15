---
title: "webuse serve"
description: "Start the local UI."
---

Start the UI, Webuse Agent, scheduler, and crawler process management together. Released
packages include the compiled UI and control plane:

```bash
webuse serve
webuse serve --no-open --port 2951 --data-dir ~/.webuse
```

Node.js 22.19+ must be on PATH; npm is not needed. The command opens a browser at
`http://127.0.0.1:2951/` and stays running until Ctrl+C. `--no-open` skips the
browser, `--host` changes the bind address (default `127.0.0.1`), and
`--port` changes the port. Data defaults to `~/.webuse`; override it with
`--data-dir` or `WEBUSE_UI_DATA_DIR`.

Crawlers use the same Python interpreter as the launcher unless
`WEBUSE_PYTHON_COMMAND` is set. `WEBUSE_DB_PATH` overrides the database path.
Crawl databases live in `PROJECT/.webuse/state/` by default.
Execution checkpoints and diagnostics live in `PROJECT/.webuse/executions/<id>/`.
Output and logs live in `PROJECT/data/<id>/` and `PROJECT/.webuse/logs/<id>/`.
This command does not probe Python model providers. Configure the agent's model in
**Settings**. See [Build with the Agent](../../user-guide/webuse-agent/) for a walkthrough,
[Dashboard](../../user-guide/dashboard/) for executions and schedules, and
[Agent Internals](../../advanced/agent-internals/#source-development) for source development.

## Arguments and options

| Option | Default | Meaning |
| --- | --- | --- |
| `--host ADDRESS` | `127.0.0.1` | Listener bind address. |
| `--port PORT` | `2951` | Integer port from 1 to 65535. |
| `--no-open` | Off | Skip opening a browser. |
| `--data-dir PATH` | `WEBUSE_UI_DATA_DIR` or `~/.webuse` | Data directory; independent workspace/config overrides still apply. |
| `-h`, `--help` | — | Show usage and exit. |

## Output and exit status

Prints the UI URL and data directory after startup, then forwards server output
while remaining in the foreground. A normal Ctrl+C shutdown returns 0. Startup
failures exit nonzero; otherwise the launcher returns the server process's exit
status. SIGTERM handling exits with `128 + signal number`. This is a long-running
service command, not a JSON-producing operation.
