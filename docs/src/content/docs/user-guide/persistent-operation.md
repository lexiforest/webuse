---
title: "Keep crawlers running"
description: "Keep the local control plane available, preserve its data, and verify schedules after restarts."
---

The dashboard's scheduler runs inside the Webuse service. Closing the browser
does not stop it; stopping the service or sleeping the host prevents execution.
For ongoing operation, use a machine that stays awake and a process supervisor
or container restart policy.

## Choose stable storage

For a native installation, set explicit paths before starting:

```bash
WEBUSE_WORKSPACE_DIR="$HOME/webuse-projects" \
WEBUSE_CONFIG_PATH="$HOME/.webuse/config.yaml" \
webuse serve --no-open --data-dir "$HOME/.webuse"
```

This stays in the foreground. Configure your host's service manager to launch
the same command, interpreter, environment, and paths if it must survive logout
or reboot. Node.js 22.19+ must be on that service's PATH. A terminal's environment
is not automatically the environment of a supervised process.

| Data | Default native location | Preserve it for |
| --- | --- | --- |
| SQLite database | `~/.webuse/webuse.db` | Projects, executions, conversations, and metadata. |
| Global configuration | `~/.webuse/config.yaml` | Model, Webuse Agent, and monitoring settings. |
| Memory | `~/.webuse/memory/` | Shared preferences, expertise, and techniques in Markdown. |
| Project workspaces | `~/webuse-projects/` | Code, project configuration, state, logs, and output. |
| External metrics storage | Your Prometheus storage | Historical charts, when configured. |

`--data-dir` changes the database default, not the independent workspace or
global configuration paths. Keep their overrides consistent across restarts.
Git preserves crawler source; it is not a backup of execution data or SQLite.

## Run as a persistent container

From a repository checkout, save the following as `compose.local.yaml`. It uses
the existing control-plane Dockerfile, keeps the UI on loopback, and persists
its state in one named volume:

```yaml
services:
  webuse:
    platform: linux/amd64
    build:
      context: .
      dockerfile: ops/Dockerfile
    init: true
    restart: unless-stopped
    stop_grace_period: 15s
    ports:
      - "127.0.0.1:2951:2951"
    environment:
      HOST: 0.0.0.0
      PORT: 2951
      WEBUSE_DB_PATH: /opt/webuse/webuse.db
      WEBUSE_CONFIG_PATH: /opt/webuse/config.yaml
      WEBUSE_WORKSPACE_DIR: /opt/webuse/projects
      WEBUSE_PYTHON_COMMAND: /app/.venv/bin/python
    volumes:
      - webuse-data:/opt/webuse
volumes:
  webuse-data:
```

Start and inspect it:

```bash
docker compose -f compose.local.yaml up -d --build
docker compose -f compose.local.yaml ps
docker compose -f compose.local.yaml logs --tail 50 webuse
```

Open `http://127.0.0.1:2951/`. The Linux browser dependency requires AMD64;
other architectures need emulation. Docker must itself start after a host
reboot, and Docker Desktop still depends on the host being awake.

This example omits Prometheus. For metrics, the repository's `ops/compose.yaml`
connects Webuse to the exporter and Prometheus on the same network.
See [Set up Prometheus](../prometheus) to verify the connection.
The local control plane runs with the container's permissions; it is not a
tenant isolation boundary or a public authenticated service.

## Verify a schedule and restart

First run a project manually and validate its output. Add a five-field UTC
schedule to its `webuse.yaml`, for example `cron: "0 * * * *"` for hourly runs.
Use execution-specific output paths as in
[Repeat and recover](../../examples/repeat-and-recover/#repeat-on-a-schedule).

After a planned restart, confirm the same projects, files, execution history,
and next scheduled time appear. Run a small sample to check dependencies,
credentials, and output downloads in the restarted environment.

| Event | Behavior to plan for |
| --- | --- |
| Browser tab closes | The running service continues managing jobs. |
| Service stops | Active crawler processes are interrupted. |
| Service restarts after a crash | Executions left running or pausing are marked failed; inspect partial data and recovery options. |
| Host was offline at a scheduled time | Missed ticks are not backfilled; scheduling resumes from a future time. |
| Project already has a queued, running, pausing, or paused execution | A due scheduled tick is skipped for that project. |
| An execution is paused | It stays paused across restarts and blocks new managed runs until resumed or cancelled. |

Do not assume restart means automatic crawl recovery. Review
[Crawl State](../../advanced/state/#recovery-and-concurrency) before resuming.

## Back up and maintain

For a consistent snapshot, stop the service before copying its SQLite database,
configuration, and workspaces together. For the Compose example, create a backup
of the complete mounted volume while the service is stopped:

```bash
docker compose -f compose.local.yaml stop webuse
mkdir -p backups
docker compose -f compose.local.yaml run --rm --no-deps \
  -v "$PWD/backups:/backup" --entrypoint tar webuse \
  -czf /backup/webuse-backup.tar.gz -C /opt/webuse .
docker compose -f compose.local.yaml start webuse
```

Use a new backup filename for each snapshot. Backups may contain credentials
and private records. Test restoration into a separate volume with the same
application version; verify projects, outputs, and a small run before replacing
the active installation. Keep the Compose project name consistent when reusing
an existing named volume. Avoid `down -v` when retaining data.

Review disk use and your retention needs. Log rotation bounds each execution's
logs, not the total number of executions or all output data. Export needed
results and back up before cleanup or upgrades. Pause schedules during planned
maintenance by clearing `cron`; this does not cancel jobs already queued or running.
