---
title: "Installation"
description: "Install the Python framework and optional local UI."
---

## Requirements

| Use | Requirements |
| --- | --- |
| Python framework and crawler CLI | Python 3.11.4+; Node.js is not required. |
| Local UI through `webuse serve` | Python package plus Node.js 22.19+ on PATH; npm is not required. |
| Project development through Webuse Agent or the CLI | Git on PATH for project version control. |

Install Git before developing projects and verify it is available in the terminal
where you launch Webuse:

```bash
git --version
```

The Docker image built from `ops/Dockerfile` already includes Git.

On Windows, rendered-page inspection is not available yet. For Webuse Agent and model-backed
extraction, see [Model compatibility](../settings/#model-compatibility).

## Python package (Recommened)

Install the Python package:

```bash
pip install webuse
webuse --help
```

To add the framework to an existing uv project:

```bash
uv add webuse
uv run webuse --help
```

The released Python package includes the compiled local UI. With Node.js on PATH,
start it using `webuse serve` (or `uv run webuse serve` inside your uv project):

```bash
webuse serve
```

Open `http://127.0.0.1:2951/` if the browser does not open automatically.
Choose [Build with the Agent](../webuse-agent/), [Build with code](../build-with-code/),
or [Convert Scrapy to Webuse](../convert-scrapy) for your first project.
To see request and item counts from the first run, [set up Prometheus](../prometheus).

For source development, use the
[UI development instructions](../../advanced/agent-internals/#source-development).

## npm UI server (Optional)

The npm package `@brimp/webuse` provides the `webuse-serve` command. It requires
Node.js 22.19+ and Git on PATH for project development. The UI can start without
Python; crawling and Python-based agent tools require a separate Python
installation with Webuse.

```bash
npm install -g @brimp/webuse
webuse-serve
# Optional server settings:
webuse-serve --host 127.0.0.1 --port 2951
```

Open `http://127.0.0.1:2951/` in a browser. For a one-off run, use `npx @brimp/webuse`.

The first start builds the UI; later starts reuse the build for that package
version. The installed package directory must be writable for the first build.
Run `npm run build` in the installed package if you need to rebuild it manually.

The npm package includes the crawler and Scrapy migration skills. It does not
install the Python framework or `webuse` CLI. The agent reads framework documentation
from the selected Python Webuse installation. Set an absolute interpreter path
when starting the server:

```bash
WEBUSE_PYTHON_COMMAND=/path/to/.venv/bin/python webuse-serve
```

The server runs from the package's `ui/` directory. Without an override,
the UI checks `../.venv` and `.venv` there, then `python3` on PATH (`python` on
Windows). Use `WEBUSE_DB_PATH`, `WEBUSE_CONFIG_PATH`, and `WEBUSE_WORKSPACE_DIR`
to override data paths; their defaults remain under `~/.webuse` and
`~/webuse-projects`. The Python package's `webuse serve` command remains available
separately.

