---
title: "Settings"
---

## Model configuration

Click the model indicator to open **Settings → Model**. Choose a source and
click **Save & Apply**.

1. **Local** — Use automatic discovery or select a running local model.
2. **Vendors** — Choose a vendor and enter your **API key**. Webuse fills in
   the endpoint and preselects a model. To switch, pick another **Model** from
   that vendor's list.
3. **Custom** — Enter the **Base URL**, **Model**, and an **API key** if required.

| Vendor | Default model |
| --- | --- |
| OpenAI | `gpt-6.2-sol` |
| Anthropic | `claude-sonnet-5-5` |
| DeepSeek | `deepseek-flash` |
| OpenRouter | `openai/gpt-6.2-sol` |
| Google Gemini | `gemini-4-hydrogen` |
| Groq | `openai/gpt-oss-120b` |
| xAI | `grok-4.7` |

For Claude, choose **Anthropic** with an Anthropic API key or **OpenRouter**
with an OpenRouter key. Changing models keeps the key. Changing vendors clears it. Both reset token
limits. Expand **Token limits** to override the context window or maximum
output tokens.

Before you save a key, **Model** lists chat models from Pi's catalog, including
`gpt-6.3-astra` for OpenAI and `gemini-4-carbon` for Google Gemini.
After saving, Webuse lists models from the vendor's endpoint. Click **Refresh**
to check again. If discovery fails, the suggestions and your saved selection
remain available. Use **Custom** for an unlisted model ID.

### Model compatibility

| Feature | Required API | Model behavior |
| --- | --- | --- |
| Webuse Agent, workspace chat, and background monitoring | Pi selects the API for each vendor and model. Local and custom servers need OpenAI-compatible Responses (`POST /responses`). | Streaming responses and function calls. |
| Python/CLI LLM selection and structured extraction | OpenAI-compatible Chat Completions (`POST /chat/completions`). | Complete text responses containing the requested JSON; streaming and function calls are not required. |
| `AgenticSpider` with its default model adapter | OpenAI-compatible Chat Completions (`POST /chat/completions`). | Non-streaming responses with function calls. |
| CSS selection and ordinary crawling | No model API required. | No model calls unless project code explicitly uses a model. |

OpenAI and xAI use Responses. Anthropic uses Messages, Google uses Gemini,
and DeepSeek and Groq use Chat Completions. OpenRouter uses Messages or
Chat Completions depending on the model.

When sharing one endpoint with Python, check that it also supports Chat Completions. For Anthropic, Python
uses the [OpenAI compatibility API](https://platform.claude.com/docs/en/api/openai-sdk)
and omits custom temperature and `top_p` settings during extraction.
An injected `AgentModel` can provide a different transport for agentic crawls.

Known model families automatically enable provider-side web search; the endpoint
must also support the declared search tool. See [Agent tools](../../references/agent/#tools).
Local discovery lists models; it does not verify inference, streaming, function
calls, or search support.

### Configuration and discovery

The Python CLI and Webuse Agent share model settings in `~/.webuse/config.yaml`.
Environment variables override model fields in the file. With no configured model, discovery tries these endpoints in order:

| Service | Base URL |
| --- | --- |
| LM Studio | `http://127.0.0.1:1234/v1` |
| Ollama | `http://127.0.0.1:11434/v1` |
| llama.cpp | `http://127.0.0.1:9931/v1`, then `http://127.0.0.1:8080/v1` |
| vLLM | `http://127.0.0.1:8000/v1` |
| LiteLLM | `http://127.0.0.1:4000/v1` |

Discovery lists `/models` without credentials or inference requests. Other
OpenAI-compatible services on these ports can also respond; service labels reflect
the expected port, not verified server identity. Custom ports and authenticated
services require explicit settings. A local router may forward requests to hosted
models. Listing a model does not verify streaming or tool-call support; Webuse Agent
requires both. If its context window is unknown, enter it in Settings.

Set `WEBUSE_LOCAL_MODEL_HOST=host.docker.internal` when the UI runs in Docker and
model servers run on the host. Set `WEBUSE_CONFIG_PATH` to use a different global YAML file.
The indicator shows **Disconnected** if no model is available. Availability checks
list models without generating a response.

## Interface language

Use the globe icon to the right of the theme toggle to choose English, Spanish,
French, Japanese, Korean, Simplified Chinese, or Traditional Chinese. Webuse starts
with your browser's language and remembers your choice in that browser, including
across open tabs. Switching languages keeps the current page and conversation.
Project names, paths, code, conversation content, and raw server diagnostics are
shown as provided.

Translations live in `ui/src/lib/i18n/`. Each locale uses the same English message
keys and `{{placeholder}}` names; `npm test` checks catalog completeness.

## Global configuration

**Save & Apply** saves configuration in `~/.webuse/config.yaml`, global
instructions in `~/.webuse/AGENTS.md`, and edited memory notes in
`~/.webuse/memory/`. Each file is written atomically. Changes preserve
unrelated YAML keys. Model and agent changes apply on the next turn;
new crawler processes read the updated defaults.

`WEBUSE_CONFIG_PATH` overrides the YAML location. Webuse looks for the global
`AGENTS.md` beside that file. Project settings and
schedules live in each project's `webuse.yaml`; execution records remain in SQLite.

## Monitoring

[Start Prometheus and the StatsD exporter](../prometheus) to collect
crawl metrics. In **Settings → Monitoring**, enter the **Prometheus URL**,
click **Save & Apply**, then **Test saved connection**. The server uses
`WEBUSE_PROMETHEUS_URL` when set, even if you save a different URL.

## Usage telemetry

Telemetry defaults on when a receiving endpoint is configured. Check or clear
**Enable telemetry** in Settings. Changes save immediately and
also apply to CLI use. **View telemetry payload** shows pending events and the
last attempted batch without sending anything. See [Usage telemetry](../../references/telemetry/)
for collected fields, environment overrides, and the receiving-endpoint contract.

## Memory

Memory is on by default for new and existing installations. Ask Webuse in a
home or project chat to save or correct a preference immediately.

```prompt
Remember that I prefer JSONL for crawler output.
```

```prompt
Actually, change my default output preference to CSV.
```

Webuse also reviews new exchanges daily at 3 AM server time, once chats have
been idle for ten minutes. If the server was offline, it catches up when idle.
When Pi compacts a conversation, Webuse marks that thread's completed exchanges
for an earlier review once the chat finishes. **Summarize now** runs a review
on demand. With no pending exchanges, no model call is needed.

Reviews send short chat excerpts, question card answers and selected notes to
the configured model and may incur charges. They skip old history on upgrade,
stopped or failed turns, tool traces and model reasoning.

Webuse saves plain Markdown in `~/.webuse/memory/` on the server.

| File | What Webuse remembers |
| --- | --- |
| `daily/YYYY-MM-DD.md` | Observations and the conversations they came from, grouped by review date. |
| `preferences.md` | General choices such as a preferred browser or output format. |
| `expertise.md` | Crawling skills you have demonstrated or described. |
| `techniques.md` | Approaches that worked and may help with other crawlers. |

Webuse checks the latest 30 daily files for repeated preferences. An inferred
preference needs support from two distinct conversations. Explicit requests
take effect immediately. Each home and project turn receives up to 2,000
characters from the end of each of the three long-term files. Daily notes stay
out of normal chat prompts. Your explicit requests and project instructions
take precedence. Keep credentials out of the notes. Anyone sharing the same
Webuse server shares its memory.

Open **Settings → Memory → Review and edit memory**, edit the notes, then click
**Save & Apply**. Leave a section blank to clear it. You can also edit the
Markdown files directly. **Clear memory** removes the three files, dated daily
notes and pending summaries while keeping chat history.

Turn off **Learn and use memory across chats** to stop learning and recall
while keeping the files. You can also ask Webuse to turn memory off or set
the following in `~/.webuse/config.yaml`.

```yaml
memory:
  enabled: false
```

## Monitoring agent

In **Settings → Monitoring agent**, check or clear **Enable monitoring** to
resume or pause background checks. You can also adjust the sweep interval and
check budgets or request a project check. Changes apply
immediately. Advice appears in the workspace chat. See [Monitoring agent](../monitoring-agent/) for triggers
and follow-ups.

## Agent

### Global agents.md

In **Settings → Agent**, enter shared instructions in **Global agents.md**
and click **Save & Apply**. You can also edit `~/.webuse/AGENTS.md` directly.
Changes apply to all projects on the next turn. Saving an empty field removes
the file.

On first use, Webuse moves existing `harness.global_agents_md` instructions
from YAML into `AGENTS.md`. If the file already exists, its contents take
precedence and Webuse removes the old YAML key.

For project-specific instructions, add `AGENTS.md` at the project root:

```markdown
# Crawler instructions

- Test changes on two pages before running a full crawl.
- Export prices as numbers and include each record's source URL.
```

The agent reads both sources at the start of each turn. Project instructions take
precedence over global instructions where they conflict. Keep credentials in
runtime configuration rather than instruction text.

### Local service

Use `--no-open` to skip the browser, `--port` or `--host` to change the listener,
and `--data-dir` to change the default `~/.webuse` data directory. The default
database is `~/.webuse/webuse.db`.
`WEBUSE_UI_DATA_DIR` also sets that default. Spiders use the launcher's Python
interpreter. `WEBUSE_PYTHON_COMMAND` can override it.

New agent projects are stored in `~/webuse-projects`, independently of the
launch directory. Set `WEBUSE_WORKSPACE_DIR` to choose another folder:

```sh
WEBUSE_WORKSPACE_DIR=/path/to/projects webuse serve
```

Each project lives directly in this folder. The database stores relative project
paths, so moving the folder and updating `WEBUSE_WORKSPACE_DIR` preserves access.
CLI `webuse create` still creates projects relative to the current directory.
