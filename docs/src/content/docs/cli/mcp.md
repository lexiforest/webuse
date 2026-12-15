---
title: "webuse mcp"
description: "Use Codex, Claude Code, or another local MCP client to create projects, run crawlers, and inspect results in Webuse."
---

Connect your coding agent to the same projects, execution queue, and results
you see in the [dashboard](../../user-guide/dashboard/). The agent launches
`webuse mcp` over standard input and output (stdio). Webuse needs no model
credentials for this connection.

## Connect an agent

Install the optional MCP extra and start the [local service](../serve/).
The packaged UI requires Node.js 22.19+. Keep this terminal running.

```bash
uv tool install 'webuse[mcp]'
webuse serve --no-open
```

If the dashboard is already running, reuse it. In a second terminal, register
Webuse with your agent. Use the absolute path to the installed `webuse`
executable if the agent has a different PATH.

**[Codex](https://developers.openai.com/codex/mcp/)**

```bash
codex mcp add webuse -- webuse mcp
```

**[Claude Code](https://code.claude.com/docs/en/mcp)**

```bash
claude mcp add --transport stdio webuse -- webuse mcp
```

For other stdio clients, set the command to `webuse` and the arguments to
`["mcp"]`. Add `--read-only` after `mcp` for inspection only.

From a Webuse source checkout, run `uv sync --extra dev --extra mcp`, start
the [development UI](../../advanced/agent-internals/#source-development),
and register the checkout's `.venv/bin/webuse` executable
(`.venv\Scripts\webuse.exe` on Windows).

## Try it

Start a new agent session and ask:

```prompt
List my Webuse projects. Find the latest execution of Book catalog. If it failed, check the logs. Otherwise, show three preview records and tell me where the full output is stored.
```

To build a crawler, ask the agent to create a project and use its own file
and shell tools in the returned `workspacePath`. For example:

```prompt
Create a Webuse dashboard project called Book catalog. In that workspace, follow the Webuse crawler skill to collect book titles from https://books.toscrape.com/. Test one page with the CLI and show me the records before starting a full dashboard run.
```

See [agent setup](../../user-guide/with-codex/) for the optional crawler skill.
A CLI test runs separately from the dashboard queue.

## Tools

| Tool | What it does |
| --- | --- |
| `list_projects` | Find project IDs, workspace paths, schedules, and recent statuses. |
| `list_executions` | List runs, optionally filtered by `project_id`. |
| `get_execution` | Check the status and preview count for an `execution_id`. |
| `get_logs` | Search retained logs for an `execution_id` by `query` or `stream`. Pass the returned `cursor` to continue, or `endCursor` as `cursor` with `direction="forward"` to follow new lines. |
| `preview_data` | Read a page of sample records for an `execution_id`. |
| `list_output_files` | List files under `workspacePath/data/<execution_id>/`. |
| `create_project` | Create an empty dashboard workspace by `name`. Use [webuse gen](../gen/) inside it to add a spider. |
| `run_project` | Queue a full run by `project_id` and return the execution ID immediately. Poll `get_execution` for completion. |
| `control_execution` | Send `pause`, `resume`, or `cancel` as the `action` for an `execution_id`. Pause and resume require checkpoint support. |

Project lists, execution lists, and previews accept `page` and `page_size`
from page 1, with up to 100 entries per page. The preview count can be smaller
than the number of records saved. Logs return up to `limit` lines (default 20,
maximum 100).

## Options and access

- `--port PORT` selects the existing dashboard at `127.0.0.1` (default 2951).
  Match the port passed to `webuse serve`. MCP opens no listening socket.
- `--read-only` omits `create_project`, `run_project`, and `control_execution`.
  This limits only the MCP tools. The agent retains any separate shell and file access.
- `-h`, `--help` prints usage and exits.

Only connect trusted clients. A full run executes the project's current code or
custom command as the dashboard user. Logs and records may contain sensitive
or untrusted data. Review what your agent can send to its model provider.

If a tool cannot reach Webuse, check the dashboard process and port. After
a timeout, check project or execution history before retrying a write.
