---
title: "Settings"
---

## Usage telemetry

Choose **Allow telemetry** or **Disable telemetry** in Settings. The preference
also applies to CLI use. **View telemetry payload** shows pending events and the
last attempted batch without sending anything. See [Usage telemetry](../../references/telemetry/)
for collected fields, environment overrides, and the receiving-endpoint contract.

## Webie monitoring

In **Settings → Webie monitoring**, pause or resume background checks, adjust the
sweep interval and check budgets, or request a project check. Changes apply
immediately. Advice appears in Webie. See [Webie monitoring](../webie/) for triggers
and follow-ups.

## Model configuration

Click the model indicator to open **Settings**. LM Studio and Ollama are discovered
automatically when no provider is configured. Select a discovered model, or fill
in the **Model** fields:

- **Base URL**: your provider's OpenAI-compatible API endpoint.
- **Model**: the model name supplied by that provider.
- **API key**: your provider's key, if required.

Click **Save & Apply**. Choose a model and endpoint that support streaming and
tool calls so the assistant can inspect pages, edit files, and test your crawler.
Saved model settings in SQLite override framework configuration. Otherwise Harness
loads environment variables over the nearest `.webuserc.yaml`, over
`~/.config/webuse/config.yaml`. Lookup starts in the launch directory and walks
up through home, or the filesystem root when outside home. Only the nearest
file is loaded. With no configured model, discovery tries LM Studio,
then Ollama. Set `WEBUSE_CONFIG_DIR` to override the config lookup directory.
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
