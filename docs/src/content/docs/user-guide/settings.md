---
title: "Settings"
---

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

Use `--no-open` to skip the browser, `--port` or `--host` to change the listener,
and `--data-dir` to change the default `~/.webuse` data directory. The default
database is `~/.webuse/webuse.db`.
`WEBUSE_UI_DATA_DIR` also sets that default. Spiders use the launcher's Python
interpreter. `WEBUSE_PYTHON_COMMAND` can override it.
