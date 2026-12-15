---
title: "Webuse Agent"
description: "Tools, execution limits, model context, and session behavior of the built-in coding agent."
---

For your first crawler, follow [Build with the Agent](../../user-guide/webuse-agent/).
This page describes how the agent works while it edits and tests a project.

## How a Turn Works

[Pi](https://pi.dev) runs the agent loop, streaming, model retries, and context
compaction. Webuse supplies the UI, project tools, and execution queue.

```text
Your request → model → tool call → tool result → model → reply
                            │
                            ├─ inspect or edit project files
                            └─ queue a sample → inspect logs and records
```

The model can make several tool calls before replying. Tool activity appears
in the conversation as it happens.

![Agent conversation with tool activity and a summary of crawler changes.](/screenshots/agent/07-agent-conversation.png)

| Input | Purpose |
| --- | --- |
| System prompt | Identifies the project and selected file; directs the agent to the bundled skill. |
| Global `AGENTS.md` | Shared instructions in `~/.webuse/AGENTS.md`, applied to all projects. |
| Project `AGENTS.md` | Instructions read from the project root, taking precedence over global defaults. |
| Webuse skill | Explains crawler creation, testing, debugging, and documentation lookup. |
| Scrapy migration skill | Guides complete project conversion and focused validation without requiring a full crawl. |
| `workspace_info` | Reports the actual runtime, files, capabilities, and limits. |
| Runtime configuration | Supplies endpoints and credentials to executing code. |

The agent reads the installed Webuse documentation before inspecting framework
source. It can use targeted source reads for debugging. Ambient Pi extensions,
skills, and credentials are not loaded.

**Convert a Scrapy project** on **New project** copies a local
source directory into a new workspace and starts a conversion conversation.
An empty project conversation also offers a conversion starter. The agent reads
the bundled migration skill for these requests; `workspace_info` reports its
path as `skills.scrapyMigration`. See [Scrapy conversion](../../user-guide/vs-scrapy/#convert-a-scrapy-project).

Global instructions and the project's root `AGENTS.md` are loaded through Pi's
context-file mechanism at the start of every turn, including existing sessions.
Edits apply on the next turn. Parent-directory instruction files are not loaded.
See [Global agents.md](../../user-guide/settings/#global-agentsmd) for setup.

## Tools

Configure the model using the [compatibility table](../../user-guide/settings/#model-compatibility).
Webuse Agent, workspace chat, and monitoring keep conversation history locally.
Pi uses Anthropic Messages for direct Claude requests and OpenAI-compatible
Responses for Claude through OpenRouter. For direct Gemini requests, Pi removes
the `/openai` suffix from Google's versioned base URL.

Server-side search is enabled automatically for GPT (excluding GPT-OSS), Grok,
Gemini, and DeepSeek model names, including names with a provider prefix.
GPT/Grok and Gemini gateways receive `web_search`; direct Gemini receives
`googleSearch`; DeepSeek receives `deepseek_web_search` (`web_search` for
`deepseek-v4-pro`). The endpoint and selected model must support that tool.
Other models receive no provider-side search declaration. There is no automatic
fallback to Chat Completions if the endpoint rejects the request.

Search runs at the provider and may incur provider charges. It is not a local
Pi function call and does not count toward Webuse's local tool-call limit.

These tools are called by the model; you can request their work in ordinary chat.

| Tool | Behavior |
| --- | --- |
| `read`, `grep`, `find_files`, `ls` | Read and search files with Pi's native tools. `find_files` names Pi's file finder to avoid provider web-search name conflicts. |
| `write`, `edit` | Change project files on disk immediately. |
| `bash` | Run shell commands in the project workspace. |
| `remember` | Save or correct a general crawling preference, skill or technique on explicit request when [Memory](../../user-guide/settings/#memory) is enabled. |
| `codemode` | Run JavaScript in Pi's QuickJS runtime to coordinate tools and filter results. Direct tool calls remain available. |
| `workspace_info` | Discover files, project settings, Python interpreter, Webuse version, local docs, capabilities, and limits. |
| `ask_user` | Ask a question with optional choices and wait for a submitted answer or cancellation. Free-text answers are always available. |
| `update_project_settings` | Edit five-field UTC cron or crawl command in `webuse.yaml`. Empty cron disables future scheduled runs. |
| `control_execution` | `start` queues a full crawl and returns its ID immediately; `stop` cancels an execution; `pause` retains unfinished requests and `resume` restarts a paused execution. |
| `list_executions` | List recent executions belonging to this project. |
| `fetch_page` | Fetch an HTTP(S) URL with `curl_cffi`; return status, final URL, and bounded HTML. No JavaScript rendering. |
| `browser_fetch` | Render an HTTP(S) page with brimp's WebKit engine. Return rendered HTML, title, current URL, and navigation response status/URL. Optionally wait for a CSS selector. |
| `run_python` | Run a Python check in the project directory. Each call starts a new subprocess; file changes persist. |
| `run_crawl` | Queue a sample using the project's crawl command; return status, diagnostics, logs, and sample records. |
| `inspect_execution` | Read an execution belonging to the current project. |

For example:

```prompt
Inspect the failed execution. Explain what the response diagnostics show, check the selectors, and test your correction on two pages.
```

You can schedule a recurring crawl or start one immediately.

```prompt
Run this crawler every day at 02:00 UTC.
```

```prompt
Start a full crawl.
```

Full executions continue after the chat turn ends. To control a run, replace
`42` with its execution ID.

```prompt
Stop execution 42.
```

Confirm a stop with `inspect_execution`. Stopping a run leaves its schedule active.
To keep unfinished work for later, pause a full crawl that uses the default
Webuse command and SQLite request state.

```prompt
Pause execution 42.
```

```prompt
Resume execution 42.
```

Pause stops the process. Resume replays unfinished requests and preserves
existing records. Custom commands and sample crawls cannot pause.
See [Crawl State](../../advanced/state/#recovery-and-concurrency).
Use Project Settings to change the display name. The workspace path stays unchanged.

`fetch_page` uses its own request settings. Its result may differ from the
crawler's configured session, headers, or proxy.

Use `browser_fetch` for JavaScript-rendered content:

```json
{"url": "https://example.com/products", "waitForSelector": ".product"}
```

Each call uses a fresh browser session and closes it afterward. Cookies and
storage are not retained. `status` belongs to `response_url`; `url` is the current
document URL, which may change through JavaScript navigation. Readiness timeouts
return the current DOM with `wait.completed: false` and a warning. HTTP error
pages are returned for inspection. `workspace_info` reports installed browser
packages under `framework.browser` without launching the engine.

Brimp and its WebKit package install with Webuse on non-Windows systems. Windows
installs omit both; `browser_fetch` reports unavailable while `fetch_page` and
HTTP crawling remain usable. Current WebKit wheels require
macOS 26+ on Apple Silicon, or Linux x86-64 with glibc 2.39+ (Ubuntu 24.04+).
Linux also needs a display or Xvfb, D-Bus, and WebKit's system dependencies;
see [brimp's platform setup](https://docs.brimp.ai/development/packaging/#webkit-companion-packages).

Local tools run with the UI user's filesystem and process access. Their time
limits are not a security sandbox. Supply secrets through runtime configuration;
keep them out of prompts, skill text, and generated source.

`ask_user` displays a question card in the conversation. Choose an option, enter
text, or both, then select **Submit answer**. **Skip question** returns a cancelled
result without granting permission. **Stop** cancels the agent's turn as well.
Questions and answers are saved in SQLite and survive page refreshes. A server
restart cancels interrupted questions; send a message to continue the conversation.
Time spent waiting for an answer does not count toward the agent's turn limit.
Answers record decisions, not service configuration. `workspace_info.providerCatalog`
lists built-in provider recommendations, including partners that require signup
or configuration. Runtime service availability is reported separately. See the
[provider catalog](../vendor-catalog/) for source configuration and capability IDs.

## Tool and Turn Limits

| Operation | Limit |
| --- | --- |
| `run_python` | 30 seconds; bounded combined stdout/stderr. |
| `fetch_page` | 20-second HTTP timeout within the Python tool's 30-second limit; at most 20,000 body bytes before further output trimming. |
| `browser_fetch` | 60 seconds overall; 20-second navigation timeout, then up to five seconds for a selector or network idle. At most 20,000 HTML characters, further trimmed to keep JSON under 22,000 characters. |
| `run_crawl` | 60 seconds including queue time; three requests by default, up to ten. |
| Samples per turn | Three. |
| Execution inspection | Up to 30 recent log lines and five records, trimmed to fit the output limit. |

Webuse Python and execution-inspection tool output is bounded to 24,000
characters. Inspection reports `truncated` when it drops entries to fit.

In **Settings → Agent**, optionally set a tool-call count or turn time limit.
Blank or `0` means unlimited. Changes apply to the next turn.
The `codemode` call and each tool it invokes count toward the tool-call limit.
Nested calls appear in tool activity and retain the underlying tool's limits.

![Agent settings with tool-call and turn time limits.](/screenshots/agent/13-agent-limits.png)

A turn limit lets the current tool finish, then saves a continuation note.
Send **continue** to resume with a fresh budget. **Stop** requests cancellation
immediately; completed edits remain saved.

## Files and Executions

Project source and settings stay on disk in `webuse.yaml` and the project files.
SQLite stores only the project ID, name, workspace path, and panel layout in its
project registry, plus execution records and Pi session entries in separate tables. New crawlers use the YAML/Python layout described in
[Writing Code](../../user-guide/writing-code/).

| Action | Effect |
| --- | --- |
| Agent edit | Saved immediately. |
| **Save files** | Saves changes made in the UI editor. |
| **Reload files** | Loads external file changes into the editor. |
| **Save project** | Saves files and project settings, including the schedule. |

Open editors check for updates every five seconds and on window focus. A shared
filesystem watcher invalidates the cached workspace after a short debounce;
unchanged polls avoid rereading files. A full scan every minute catches missed
events, and unavailable watchers fall back to scanning on each poll. Watchers
close after two minutes without editor requests or when the server shuts down.

External changes load automatically when the editor has no unsaved changes.
Otherwise it shows a warning and keeps your edits. **Reload files** always reads
disk and asks before discarding edits. Saves always check the current files on
disk for conflicts, independently of the watcher cache.

Manual, scheduled, and sample executions read the current project files directly.
Edits can affect queued or running jobs. Use Git to track and restore source.

The default command is `webuse crawl PROJECT_DIRECTORY`. Set `crawl_command` in
`webuse.yaml` to run Scrapy or other code. Custom commands receive:

| Variable | Contract |
| --- | --- |
| `WEBUSE_DATA_DIR` | Output directory: `PROJECT/data/<execution_id>/`. Files are listed and streamed for download. |
| `WEBUSE_EXECUTION_ID` | Stable execution ID, including resume. |
| `WEBUSE_PREVIEW_URL`, `WEBUSE_PREVIEW_TOKEN` | Endpoint and bearer token for bounded preview batches; never include credentials in project files. |
| `WEBUSE_MAX_REQUESTS` | Enforce this request budget for sample runs. |

The orchestrator enforces the sample deadline. Custom commands must enforce
their own request limit. See [Custom crawl commands](../../advanced/custom-commands).

## Sessions and Notifications

Each project has a conversation with the agent at `/projects/<id>`. Reopen it from
**Projects**. **New** creates another project when you send the first message.

You can keep typing and sending messages while the agent works. They appear as
**Queued** and run in order after the current turn, using the latest project files.
The server keeps processing the queue when you navigate away or close the tab.
**Stop** cancels the active turn and queued messages. After a server restart,
reopen the project to resume messages that were still queued.

The agent suggests a title after the first completed turn. Failed naming is retried
after a later completed turn; manually chosen names are kept.

| Event | What happens |
| --- | --- |
| Navigate away, reload, or close the tab | The turn continues while the Webuse server runs. |
| Reopen the project | Current response and tool activity become visible again. |
| Click **Stop** | The active turn is cancelled; completed work stays saved. |
| Restart the server | Saved conversations and files remain; active turns do not automatically resume. |

Enable **Settings → Agent notifications** for browser completion notices.
Keep at least one Webuse tab open. Browser permission and background-tab
scheduling affect delivery; in-app notices remain available.

## Model Context and Output

A model catalog entry alone does not establish endpoint compatibility. See
[Model compatibility](../../user-guide/settings/#model-compatibility) for the
protocol and streaming requirements, and Settings for connection configuration.

The agent resolves model limits in this order:

1. Explicit context and output limits in settings.
2. Serving metadata from the endpoint.
3. The embedded catalog, matched by exact model ID.

Settings shows each limit and its source. Unknown context capacity requires an
explicit value. Use the server's loaded allocation, which may be smaller than
the model's advertised maximum. Custom aliases do not inherit limits by prefix.

For fallback file configuration when the endpoint does not report limits:

```yaml
llm:
  base_url: http://localhost:1234/v1
  model: my-local-model
  context_window: 65536
  max_output_tokens: 8192
```

Settings edits the same global YAML configuration used by Python and Webuse Agent;
environment variables take precedence over its model settings.
Blank limit fields select automatic detection. Changing the endpoint or model
in Settings clears manual limits.

| Budget | Behavior |
| --- | --- |
| Context capacity | Holds instructions, conversation, tool results, and response space. |
| Default response budget | At most 32,768 tokens; 8,192 when the output ceiling is unknown. |
| Explicit output setting | Replaces the default response ceiling. Responses remain bounded by one quarter of the context window and the model output limit. |
| Compaction | Pi summarizes older history and retains a recent tail. Full session entries remain in SQLite. |

Pi can compact and retry once after context overflow or premature truncation.
Failed recovery, truncated output, and missing final replies are reported;
completed file edits remain saved.

For implementation details and budget calculations, see
[Agent Internals](../../advanced/agent-internals/#model-context).

## Response Diagnostics

Webuse CLI executions collect advisory response findings. `run_crawl`,
`inspect_execution`, and **Monitoring → Insights** expose the same evidence,
confidence, and suggested next steps. No active chat or Prometheus is required
to view saved findings.

Recognized categories include challenges, authentication and signature errors,
rate limits, proxy authentication, and other HTTP errors. Generic access denials
retain an unknown cause: a 403 alone does not establish that a proxy is needed.

| Evidence | Bound or handling |
| --- | --- |
| Body inspection | First 32 KiB of each response. |
| Saved samples | One per detected category, up to eight; counts include repeated findings. |
| URLs | Initial/final URLs; credentials, queries, fragments, and long opaque path segments omitted. Ordinary paths remain visible. |
| Headers and body | Selected headers and recognized body markers only. No arbitrary HTML, cookies, request headers, or exception messages. |
| Cancellation | Previously captured evidence remains; counts may be partial. |

Execution logs and output records are separate from these diagnostic records.
Findings do not change parsing, exit status, retries, or spending.

Missing diagnostics means unavailable, including older executions and custom
commands without instrumentation. HTTP 200, process success, and the absence of
findings do not guarantee correct data. Check records, logs, and site-specific expectations.

## Service Availability

`workspace_info` reports available capabilities, including the configured model's
server-side search declaration. Cloud deployment, managed proxies, hosted browsers,
CAPTCHA solving, and hosted extraction remain unavailable built-in services.

Project code can use services you configure. See
[Signing & CAPTCHAs](../../advanced/request-hooks/) for request hooks and session handling.
