---
title: "webuse crawl"
description: "Run a crawler."
---

```bash
webuse crawl --spider books -o books.jsonl
webuse crawl --max-requests 3
```

The positional argument is a project directory and defaults to `.`.
`--spider` selects a registered name from its root config; omitting it runs
all entries. Root config files, individual spider files, import paths, and URLs
are not crawl targets. The built-in agent uses this same directory entry point.

`-o` writes records during the crawl through a built-in item pipeline selected
by extension: `.jsonl`, `.csv`, `.sqlite`, `.sqlite3`, or `.db`.
Configured spider pipelines run first, so dropped records are excluded and
transformed records are saved. JSONL and CSV flush each record; SQLite commits
each record. One output file covers all selected spiders, and records already
written remain available if a crawl stops early. The file is replaced at the
start of each command unless `--resume` is supplied, which appends instead.

Use repeated `--attribute KEY=VALUE` or `-a KEY=VALUE` to set extra spider
attributes before execution. Values are strings. Use `--async` for async
execution of declarative spiders; Python spiders keep their class's sync or
async behavior.

Use `--max-requests N` for a small sample. The request budget is shared across
spiders; later spiders are skipped when it is exhausted, including with
`--async`. It counts crawl requests, not every HTTP exchange (such as redirects
or robots.txt fetches), and is not a sandbox for arbitrary Python code.

Use `--resume` to finish queued and interrupted requests from the latest SQLite
checkpoint, without re-adding seeds or re-fetching successful requests:

```bash
cd books_project
webuse crawl --spider books --resume -o books.jsonl
```

Use the same spider settings and output path. `--resume` requires SQLite request
dedupe and cannot be combined with `--state`. It preserves the run's dedupe
identity; a completed checkpoint does no new work. Requests interrupted before
acknowledgement may emit records again. See [Crawl State](../../advanced/state/).

Use `--state redis://localhost:6379/0` for Redis queue and seen-hash state in
sync or async crawls. Async spiders use async Redis clients, which the CLI closes
after the execution. This persists scheduler state, not a full process checkpoint.

Set extraction/follow rules in spider config and request options in
`request_defaults`. Use `fetch` for one-page inspection.

## Arguments and options

| Argument | Default | Meaning |
| --- | --- | --- |
| `directory` | `.` | Project containing registered spiders. |
| `--spider NAME` | All registered spiders | Select one registry entry. |
| `-a`, `--attribute KEY=VALUE` | None | Repeatable spider attributes; values remain strings. |
| `-o`, `--output PATH` | None | Additional output selected by filename extension. |
| `--max-requests N` | Spider configuration | Positive request budget shared across selected spiders. |
| `--async` | Off | Use async execution for declarative spiders; Python classes keep their own execution style. |
| `--state REDIS_URL` | SQLite defaults | Redis queue/seen backend. |
| `--resume` | Off | Continue the latest SQLite checkpoint; incompatible with `--state`. |
| `-h`, `--help` | — | Show usage and exit. |

## Output and exit status

The command does not emit a default record stream to stdout. Use `-o` or
configured pipelines to save records. Logs follow the project's logging settings.
User callbacks can separately print their own output.

Exit 0 means no recorded crawl errors and, for agentic execution, a finished
agent run. Recorded errors or an incomplete agent run produce exit 1; other
uncaught configuration or runtime exceptions also fail. Validate record contents
and coverage separately. Parser usage errors exit 2; see
[CLI exit behavior](../../references/cli/#exit-behavior).
