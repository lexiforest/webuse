# webuse GUI

The dashboard uses Solid 2 and Solid Router with Vite. Solid’s Node HTTP
listener serves the compiled dashboard and API routes. Node owns the SQLite database,
scheduler, execution queue, and crawler subprocess lifecycle. Each execution starts an
independent process: `python -m webuse.cli crawl` by default, or the project's configured shell command.

The home screen starts with a crawler prompt, then opens project files beside the
assistant. Executions, logs, records, schedules, and settings remain directly accessible
through the dashboard. This is the implemented local control plane, not yet the
isolated cloud agent runtime.

[HUMAN.md](../HUMAN.md) defines the product direction and must never be edited by
agents.

Use Node.js 22.19 or newer. Node.js 26 is supported.

## Run the packaged UI

Released Python packages include the compiled server and browser assets:

```bash
uv add webuse
uv run webuse serve
```

The launcher requires Node.js 22.19+ on PATH, opens `http://127.0.0.1:2951/`, and
stops with Ctrl+C. npm is not required. Use `--no-open`, `--port`, `--host`, and
`--data-dir` as needed. The default bind address is `127.0.0.1`.

API POST, PUT, and PATCH requests, and other API requests with a body, require
`Content-Type: application/json` (an optional charset is accepted). Requests
without bodies, such as GET and DELETE, do not need a content-type header.

Data defaults to `~/.webuse` (or `WEBUSE_UI_DATA_DIR`): `webuse.db`
stores metadata and UI preferences. Projects default to `~/webuse-projects`.
`WEBUSE_DB_PATH` and `WEBUSE_WORKSPACE_DIR` override these paths. Crawlers use the
launcher's active Python interpreter unless `WEBUSE_PYTHON_COMMAND` is set.

### Execution terminology

An execution is one attempt to run a project. The UI uses `/executions` for the
queue and history; **Run** remains the action that starts an execution.

- `/api/executions` lists `{ executions }`; creation and lookup by `id` return
  `{ execution }`. Delete by `id` cancels a queued or running execution.
- Logs, data, and their UI links filter with `execution_id`.
- The agent inspects stored results with `inspect_execution({ executionId })`.
- Custom crawler commands receive `WEBUSE_EXECUTION_ID`.

Each project stores checkpoints and diagnostics in `.webuse/executions/<id>/`,
output in `data/<id>/`, and logs in `.webuse/logs/<id>/`. SQLite stores execution metadata
and bounded samples; execution statistics stay in Prometheus. Existing global
execution state migrates into each project at server startup.

### Project conversations

The New page creates a project on the first message and opens `/projects/<id>`
in Webuse Agent. The project ID is the conversation's public identifier. The expandable
Projects navigation lists projects by recent activity; All projects opens the
management table. Files, Visual, and Settings remain tabs within the same project.

`POST /api/projects` accepts `{ prompt }` to create a crawler workspace and save
the initial user message before navigation. The agent history endpoint returns
`pendingMessageId` until that message is started. A request with that ID consumes
the saved prompt once, so reloading before the first turn does not lose it or
append it twice. Later messages continue the project's existing Pi session.

## Develop from source

### UI components

The [SolidUI](https://www.solid-ui.com/docs) components live in
`src/components/ui/`. They use UI SDK primitives, Tailwind semantic colors from
`src/app.css`, and `cn()` from `src/lib/utils.ts`. Edit these files directly to
preserve Webuse styles and behavior.

Use `Button` with `variant="primary"` for primary actions, `secondary` for secondary
actions, and `destructive` for deletion or cancellation. Use `ButtonLink` for
styled links. Solid Router handles ordinary anchors. Controlled fields put
`value`, `onChange`, `disabled`, and `required` on `TextField`, with `TextFieldLabel`
and `TextFieldInput` inside. The model picker uses `SelectField`. Project tabs and
file folders use `Tabs` and `Collapsible`. The code editor and chat composers keep their specialized controls.
See [third-party notices](public/THIRD_PARTY_NOTICES.md) for component attribution.

### Local development

Install the Python project and UI dependencies, then start one Node process:

```bash
uv sync --extra dev
cd ui
npm ci
npm run dev
```

Vite serves the dashboard and Solid middleware in development.
Vite discovers pages from `.tsx` files in `src/routes/`. The project layout
in `projects/[id].tsx` keeps editor state across the tabs in `projects/[id]/`.
The server discovers HTTP method exports in `src/routes/api/*.ts`. Open `http://localhost:2951/`.
Development, preview, and production start default to port 2951. Override the
development port with `npm run dev -- --port 4000`; use
`PORT=4000 npm run preview` or `PORT=4000 npm run start` for the built server.

Direct Node development also defaults to `~/.webuse/webuse.db`; projects live
in `~/webuse-projects`. Existing databases are not moved automatically; use
`WEBUSE_DB_PATH` to keep using a previous database.

The orchestrator discovers `../.venv/bin/python` automatically. Override it and
the control-plane storage paths when needed:

```bash
WEBUSE_PYTHON_COMMAND=/path/to/python \
WEBUSE_DB_PATH=/data/webuse.db \
WEBUSE_WORKSPACE_DIR=/data/projects \
npm run dev
```

The same interpreter discovers framework resources for Webuse Agent. `workspace_info`
includes `framework.version`, `framework.source`, and `framework.docs` (root and
page index). Editable installs use live Markdown in `docs/src/content/docs`;
installed wheels use their bundled `webuse/_docs`. The skill reads relevant docs
before inspecting framework source. Run `python -m webuse.resources` to inspect
the discovery result directly.

To verify parity with installed users, install the built wheel into a separate
environment and run its Python with `scripts/smoke_ui.py --dev-ui ui` from the
repository root. This tests the dev server with the wheel's Python, docs, and
source. No checkout paths are injected into the agent's framework discovery.

For a direct comparison of both launch modes, run:

```bash
/path/to/wheel-environment/bin/python scripts/smoke_ui.py --compare-dev ui
```

The package CI job runs this comparison after installing the freshly built wheel.
It checks packaged Markdown against the source docs, then captures actual model
requests from `webuse serve` and `npm run dev`. It compares the initial context
and the context after reading the discovered skill and Quick Start: prompts,
tool schemas, model settings, discovery results, skill contents, and documentation.
Only the temporary project workspace and installed skill paths are normalized.
Later crawl logs and execution timestamps are checked for success rather than
compared for equality. All servers, models, pages, and databases are local fixtures.

`WEBUSE_CONCURRENCY` controls the number of simultaneous crawler executions
(default: 4). Concurrency saved through the UI overrides this value.
Cron schedules use UTC. The database path is fixed at process
startup.

The model indicator appears throughout the dashboard. It shows the selected model
or a disconnected state; click it to open model Settings. With no explicit model
settings, Webuse Agent discovers LM Studio, then Ollama, using the framework's Python
helpers. Settings lists discovered models and lets you select one or configure an
OpenAI-compatible endpoint. All global settings live in `~/.webuse/config.yaml`;
Settings edits this file directly. Python and Webuse Agent read the same model fields,
with environment variables taking precedence. Local model discovery is the last
fallback. `WEBUSE_CONFIG_PATH` overrides the global file location.

Global config includes runtime, model, Webuse Agent, Prometheus, monitoring agent,
memory, and telemetry preferences. Availability checks use `/models`. The selected
model must also support streaming tool calls.
Set `WEBUSE_LOCAL_MODEL_HOST` to change the discovery host (default `127.0.0.1`).

## Pi assistant

Webuse Agent embeds `@earendil-works/pi-coding-agent`, with no separate Pi process or
account. The configured OpenAI-compatible endpoint must support streaming and
tool calls. Pi manages the tool loop, context compaction, retries, and cancellation.
Session entries and tool history are stored in the UI's SQLite database; ambient
Pi configuration, extensions, and credentials are not loaded.

Pi's native `read`, `write`, `edit`, `bash`, `grep`, `find`, and `ls` tools operate
in each project's persistent workspace. Webuse adds `workspace_info`,
`fetch_page`, `run_python`, `run_crawl`, and `inspect_execution`. The bundled
[crawler skill](skills/webuse-crawlers/SKILL.md) is installed outside project
source and readable through `read`; its path is provided in the prompt and
discovery. Page fetching uses Python/curl_cffi. Python checks use the same
workspace, so generated files remain available to later calls and local editors.
Sample crawls enter the normal queue, and their logs and records appear in the
dashboard during execution. Partial records remain after failure or cancellation.
**Data** shows a bounded preview and downloads original files from the execution's
`data/<id>/` directory. `browser_fetch` uses local Brimp/WebKit on supported
platforms; it is unavailable on Windows. Known model families enable provider-side
web search when their configured endpoint supports it.

### Working files and Git

The Files view displays the workspace path for opening it in an external editor.
The agent’s edits persist immediately. Save files writes editor buffers to disk; Save
project also saves project settings in `webuse.yaml`. SQLite's project registry
contains `id`, `project_name`, `workspace_path`, and editor/panel preferences. Cron
and crawl command are read from YAML, including external edits. Project Settings
contains only the project name. New projects derive a snake_case workspace folder
from that name: `My Crawler` creates `my_crawler`. Renaming changes only the display
name; existing workspace paths, executions, and conversation directories stay fixed.
Names that produce an occupied workspace folder are rejected.
Manual, scheduled, and sample jobs execute
those working files directly. Webuse does not publish, copy, or restore source
snapshots. Use Git yourself for code history and rollback. Changes made after
queueing are visible when a job starts; edits during an execution can affect that execution.
Projects are workspaces of files with an optional crawl command, without a project
type setting. YAML and Python starters only choose the initial files. Built-in Git
import is currently unavailable; previously imported workspaces remain editable
and executable. You can still use Git directly for code history.

The editor polls for disk changes, reloads clean buffers, and preserves dirty
buffers with a conflict notice. Saves and agent submissions carry a content
revision; stale submissions return HTTP 409. Reload files discards editor buffers
after confirmation. API writes are blocked during an agent turn.

Storage layout beneath `WEBUSE_WORKSPACE_DIR`:

```text
<project-name>/                # editable project files; executions execute here
  data/<execution-id>/         # original output files
  .webuse/logs/<execution-id>/ # rotated text logs
  .webuse/state/               # crawl databases and CLI checkpoints
  .webuse/executions/<id>/     # checkpoints and diagnostics
```

Bundled skills live in `skills/` beside the SQLite database.

The file explorer shows the project's `.webuse/` directory, including empty folders.
Files in `.webuse/state/`, `.webuse/executions/`, `.webuse/logs/` and custom `logs/`
folders, along with `.webuse/selectors.json`, are read-only. Text previews load on
demand. Binary files show their size. Runtime files stay outside editor limits and
save conflict checks. Other files such as `.webuse/notes.md` remain editable.

The editor scans up to 100 MB and 10,000 files and excludes `.git`, `.venv`,
`venv`, `node_modules`, Python/tool caches, `.DS_Store`, and `data/`. `.env` and `.env.*` files
are editable; do not copy their values into chat. These exclusions apply to
editor access, not execution. Large and binary files are preserved by editor saves;
symlinks and special files are not supported in the editor. Supply credentials
through runtime configuration. Back up SQLite and your code. Deleting a project
removes its database records but retains source directories for recovery.

### Worker shutdown

The manager stops accepting work on SIGINT or SIGTERM, forwards the signal to
active crawler process groups, and waits for their exit and final job status.
Workers that do not stop within 1.5 seconds receive SIGKILL, including descendants
left behind after the crawler exits. Pending jobs remain queued for the next start.
The Compose service runs Node directly with `init: true` to reap orphaned children
and allows 15 seconds for shutdown. Forced manager termination (SIGKILL) cannot
run cleanup hooks.

The UI streams text/tool activity and offers Stop. Turns have no tool-count or
elapsed-time limit by default. Settings → Agent optionally sets maximum tool
calls and a turn time limit in seconds; blank or 0 means unlimited. These settings
are stored in `~/.webuse/config.yaml` as `harness.max_tool_calls` and `harness.turn_timeout_seconds`
and apply to the next turn. With either limit enabled, tools execute sequentially
and a reached limit lets the current tool finish before stopping. The assistant
saves a continuation note with the last tool's status; send “continue” to resume
with a fresh budget. Stop still cancels immediately. Python checks retain their
30-second limit and bounded output. Each turn can request three sample crawls,
each limited to 60 seconds including queue time. The default Webuse command
also enforces a 10-request maximum; custom commands must honor the supplied
request budget themselves. The browser editor previews at most 100 text
files, 256 KB per file and 2 MB total; native tools can access larger files on disk.
The editor is read-only during an agent turn. Shell and Python execute with the UI
user's access and are not sandboxed. Cloud isolation,
resource accounting, and managed crawling services remain separate work.

Run `npm test` for workspace/version behavior, orchestration, and mocked Pi native
tool-loop checks. The installed
wheel test in `scripts/smoke_ui.py` exercises Pi with a local mock model and real
HTTP/Python/crawl tools; no external model calls are needed.

## Python release packaging

Run `uv build` from the repository root with Node.js 22.19+ and npm installed. The
setuptools build runs `npm ci` and `npm run build` to bundle the Node server,
then packages `.output/server` and `.output/public` under `webuse/_ui`. This
generated directory is ignored by Git. Editable Python installs skip this build;
use the development server above, or run `uv build` to populate the local bundle.

Both the wheel and source distribution carry the compiled UI. Building a wheel
from the published source distribution requires no Node/npm build tools. Node is
still required to run the UI. SQLite uses Node's built-in `node:sqlite`, so the
bundle has no platform-specific SQLite addon.

## Local and cloud roadmap

- Accept existing Scrapy projects, external-agent code, and built-in agent output;
  custom commands support Scrapy and arbitrary scripts with the output contract below.
- Offer Run locally and Deploy to cloud using one project/deployment contract.
- Have the LLM monitor crawlers and provide evidence-based advice.
- Generate agentic crawlers whose execution schedules are dynamically controlled
  by an LLM; this is distinct from code generation and monitoring advice.
- Preserve portable code/providers and make all user data downloadable at any time.

The dashboard polls text logs, queries Prometheus, displays response diagnostics
and bounded data previews, and shows advice from the monitoring agent.
Push-based crawler log streaming and cloud export remain separate work.
Managed proxies, CAPTCHA solving, browser rendering, Defuddle extraction, and an
integrated LLM API for agentic crawlers and analysis will be configured in cloud
environments and described through preloaded skills.

The current scheduler uses fixed cron expressions. Agentic scheduling remains to
be implemented: the model determines execution timing and the orchestrator enacts
it within configured limits, independently of an open agent session. Local mode
uses configured model access; the cloud LLM service provides managed access.
Scheduling policy, decision cadence, and model-failure behavior remain open.

## Run the control plane on a server

```bash
npm run build
npm run start
```

Docker Compose starts the control plane, StatsD exporter, and Prometheus:

```bash
cd ..
docker compose -f ops/compose.yaml up --build
```

The Compose command above runs from the repository root after the preceding
commands in `ui/`. This image packages the control plane. A separate Docker image
for the isolated agent environment is required by the cloud plan and is not yet
provided by this deployment.

The UI is published on port `2951`. The image and Compose set
`WEBUSE_DB_PATH=/opt/webuse/webuse.db`,
`WEBUSE_WORKSPACE_DIR=/opt/webuse/projects`, and
`WEBUSE_CONFIG_PATH=/opt/webuse/config.yaml`. The named `webuse-data` volume mounts
at `/opt/webuse`, preserving projects, outputs, logs, settings, and bundled skills
across container replacement. The image includes the framework's Markdown docs.

## Custom crawl commands

Set `crawl_command` in the project's `webuse.yaml`. Omit it or leave it empty for
the default Webuse runner. For example:

```yaml
crawl_command: scrapy crawl books -o "$WEBUSE_DATA_DIR/books.jsonl"
```

The command runs from the persistent project directory through `/bin/sh` (or
`cmd.exe` on Windows; use `%WEBUSE_DATA_DIR%\books.jsonl` there). Dependencies must already
be installed. The configured Python's directory is added to PATH.
Manual, scheduled, and agent sample executions all use this setting.

- `WEBUSE_DATA_DIR`: absolute per-execution output directory. Files written here
  are available for streaming download.
- `WEBUSE_PREVIEW_URL`, `WEBUSE_PREVIEW_TOKEN`: optional authenticated endpoint
  for bounded item previews; output files remain the complete dataset.
- `WEBUSE_PYTHON_COMMAND`: configured Python interpreter.
- `WEBUSE_PROJECT_ID`, `WEBUSE_EXECUTION_ID`: identifiers for logs/metrics.
- `WEBUSE_MAX_REQUESTS`: sample request budget; empty for normal executions. Custom code
  must apply it. The orchestrator still enforces the sample's 60-second deadline.

Exit code zero means success; other codes mean failure. Cancellation is tracked
separately. Logs and emitted records remain inspectable in all cases.

## Compose monitoring

The monitoring services are adapted from `ustats/deploy`, with valid mapping names,
the current exporter configuration flag, and the corrected Prometheus scrape target.
Prometheus is at `http://127.0.0.1:9090`; exporter metrics are at
`http://127.0.0.1:9102/metrics`. Prometheus data has its own named volume.

Send StatsD metrics to `statsd-exporter:8125` from a container, or
`127.0.0.1:8125` from the host. The default Webuse runner emits execution metrics
automatically; custom commands must initialize `webuse.metrics` and attach the
metrics adapter to their signal bus. Stats uses Prometheus for item estimates.
See the [signals guide](../docs/src/content/docs/references/signals.md).

Compose discovers local models through `host.docker.internal`. The host model
server must listen on an address reachable from Docker; alternatively configure
its reachable endpoint explicitly in Settings.
