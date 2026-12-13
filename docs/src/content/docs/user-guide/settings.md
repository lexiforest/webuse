---
title: "Settings"
---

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

The Settings page edits `~/.webuse/config.yaml`, including runtime, model,
Harness, Prometheus, monitoring agent, memory, and telemetry settings. File writes are atomic and
preserve unrelated keys. Model and Harness changes apply on the next turn;
new crawler processes read the updated defaults.

`WEBUSE_CONFIG_PATH` overrides the global file location. Project settings and
schedules live in each project's `webuse.yaml`; execution records remain in SQLite.

## Usage telemetry

Telemetry defaults on when a receiving endpoint is configured. Choose
**Enable telemetry** or **Disable telemetry** in Settings. The preference
also applies to CLI use. **View telemetry payload** shows pending events and the
last attempted batch without sending anything. See [Usage telemetry](../../references/telemetry/)
for collected fields, environment overrides, and the receiving-endpoint contract.

## Memory

Memory is on by default for new and existing installations. Ask Webuse in a
home or project chat to save or correct a preference immediately.

```text
Remember that I prefer JSONL for crawler output.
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

Open **Settings → Memory → Review and edit memory** to edit the three
long-term files or clear a section by saving it empty. You can also edit the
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

In **Settings → Monitoring agent**, pause or resume background checks, adjust the
sweep interval and check budgets, or request a project check. Changes apply
immediately. Advice appears in the workspace chat. See [Monitoring agent](../monitoring-agent/) for triggers
and follow-ups.

## Model configuration

Click the model indicator to open **Settings**. Local OpenAI-compatible services
are discovered automatically when no provider is configured. Select a discovered model, or fill
in the **Model** fields:

- **Base URL**: the API root for the protocol required below.
- **Model**: the model name supplied by that provider.
- **API key**: your provider's key, if required.

Click **Save & Apply**. Check the endpoint against the feature you will use:

### Model compatibility

| Feature | Required API | Model behavior |
| --- | --- | --- |
| Harness, workspace chat, and background monitoring | OpenAI-compatible Responses (`POST /responses`); Gemini models on direct Google endpoints use the native Gemini API. | Streaming responses and function calls. |
| Python/CLI LLM selection and structured extraction | OpenAI-compatible Chat Completions (`POST /chat/completions`). | Complete text responses containing the requested JSON; streaming and function calls are not required. |
| `AgenticSpider` with its default model adapter | OpenAI-compatible Chat Completions (`POST /chat/completions`). | Non-streaming responses with function calls. |
| CSS selection and ordinary crawling | No model API required. | No model calls unless project code explicitly uses a model. |

An endpoint advertised as OpenAI-compatible may support only one of these APIs.
Harness does not fall back to Chat Completions. When sharing one endpoint between
Harness and Python model calls, it must support both protocols. Python calls do
not use the native Gemini adapter; configure a Chat Completions endpoint for them.
An injected `AgentModel` can provide a different transport for agentic crawls.

Known model families automatically enable provider-side web search; the endpoint
must also support the declared search tool. See [Harness tools](../../references/harness/#tools).
Local discovery lists models; it does not verify inference, streaming, function
calls, or search support.

### Configuration and discovery

All global settings are stored in `~/.webuse/config.yaml`. **Save & Apply**
edits this file directly; the Python CLI and Harness share its model settings.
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
models. Listing a model does not verify streaming or tool-call support; Harness
requires both. If its context window is unknown, enter it in Settings.

Set `WEBUSE_LOCAL_MODEL_HOST=host.docker.internal` when the UI runs in Docker and
model servers run on the host. Set `WEBUSE_CONFIG_PATH` to use a different global YAML file.
The indicator shows **Disconnected** if no model is available. Availability checks
list models without generating a response.


## Harness  

### Global agents.md

In **Settings → Harness**, enter shared instructions in **Global agents.md**
and click **Save & Apply**. They apply to all new and existing projects from
the next turn. Leave the field blank to remove them.

For project-specific instructions, add `AGENTS.md` at the project root:

```markdown
# Crawler instructions

- Test changes on two pages before running a full crawl.
- Export prices as numbers and include each record's source URL.
```

Harness reads both sources at the start of each turn. Project instructions take
precedence over global instructions where they conflict. Keep credentials in
runtime configuration rather than instruction text.

### Local service

Use `--no-open` to skip the browser, `--port` or `--host` to change the listener,
and `--data-dir` to change the default `~/.webuse` data directory. The default
database is `~/.webuse/webuse.db`.
`WEBUSE_UI_DATA_DIR` also sets that default. Spiders use the launcher's Python
interpreter. `WEBUSE_PYTHON_COMMAND` can override it.

New Harness projects are stored in `~/webuse-projects`, independently of the
launch directory. Set `WEBUSE_WORKSPACE_DIR` to choose another folder:

```sh
WEBUSE_WORKSPACE_DIR=/path/to/projects webuse serve
```

Each project lives directly in this folder. The database stores relative project
paths, so moving the folder and updating `WEBUSE_WORKSPACE_DIR` preserves access.
CLI `webuse create` still creates projects relative to the current directory.
