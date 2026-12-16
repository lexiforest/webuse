---
title: Monitoring agent
description: Background crawler checks, useful advice, and follow-ups.
---

The monitoring agent checks projects while the local server is running.
It uses the configured model and posts advice in the home conversation when it finds a new actionable
issue, a higher-severity problem, or evidence of recovery. It does not edit files,
run crawlers, or change crawl schedules.

For request and item counts, [set up Prometheus](../prometheus). The agent
can still investigate failed runs and logs without metrics.
The model must meet the [monitoring compatibility requirements](../settings/#model-compatibility).

In **Settings → Monitoring agent**, use **Enable monitoring** to turn checks
on or off. Select a project and choose **Check now** or **Check after next run**.
The latter waits for a new
execution to finish, with a 24-hour fallback deadline. You can cancel that follow-up.
You can also ask Webuse:

```prompt
Check the books project now.
```

```prompt
Check books after its next run, or in two hours if it has not finished.
```

```prompt
Cancel the follow-up for books.
```

## Workspace conversations

The homepage is labeled **Overview · Home(Not In Project)** and uses a subtly different gray background.
Project conversations show the project path in the menu bar. Use the theme switch beside the model indicator to choose
light or dark mode; your browser remembers the choice.
Use **New conversation** for fresh context and **History** to return to an earlier
Webuse conversation. Each keeps its own messages and thinking level; switching
does not stop a response, and **Stop** affects only the selected conversation.
Webuse handles queued requests one at a time across its conversations.

Home and project chats share [Memory](../settings/#memory) by
default. Each conversation keeps its own message history. Review the shared
Markdown notes or disable memory in **Settings**.

Existing history is preserved in the original **Webuse** conversation, which also
continues to receive background monitoring updates. Find it in **History**.

## Create a project in chat

Describe a new crawler in the home conversation:

```prompt
Create a books crawler for https://books.toscrape.com/ that saves titles and prices to JSONL.
```

Webuse creates the project and opens its first conversation with your requirements
queued for the coding agent. The new conversation uses Webuse's selected thinking
level. A link stays in the home conversation so you can return to the project later.
The **New project** button remains available for creating a project manually.
Background monitoring cannot create projects.

## Global settings in chat

Webuse can read and change global runtime, model, Webuse Agent, Prometheus,
background-monitor, and telemetry settings when you ask. For example:

```prompt
Set crawler concurrency to 3.
```

```prompt
Pause background monitoring.
```

```prompt
Set the monitor's token budget to 16000.
```

```prompt
Limit coding agent turns to 20 tool calls.
```

Unspecified settings stay unchanged. Model and agent changes apply to subsequent
turns. Changing the model or endpoint clears old token-limit overrides unless you
provide new ones. Changing the endpoint also clears its saved API key; enter keys
in **Settings**, not chat. Webuse sees only whether a key is configured.

The background monitor has no settings-mutation tools. Browser notification
permissions require the browser UI, and the database path is fixed at startup.

## When checks run

| Trigger | Default behavior |
| --- | --- |
| Execution completion or changed access diagnostics | Combine changes for 20 seconds per project |
| Workspace sweep | Every 60 seconds, check for failures, empty output, record drops, overdue schedules, inactivity, and coding agent errors |
| Follow-up | Check at its deadline, or sooner after a new run completes when requested |
| Check now | Queue an immediate investigation, including unchanged evidence |

A timer tick does not call the model. Unchanged evidence is skipped unless a
follow-up or explicit check is due. Automatic checks have a 15-minute interval
per project after a completed investigation. Only one background investigation
runs at a time; pending interactive work takes priority when starting one.

Inactivity defaults to 30 minutes without recorded logs or items. This is evidence
to investigate, not proof that a crawl is stuck. Record-drop checks compare the
latest full run with recent successful full runs; sample runs are excluded from
that comparison. Missing diagnostics never mean that data is correct.

## Limits and recovery

Each investigation defaults to 90 seconds, six read-only tool calls, and a
24,000-token reservation budget. Input tokens are estimated, and the full output
allowance is reserved before each model request; this is an application budget,
not an exact provider billing count. The controls expose the sweep interval,
inactivity threshold, time limit, and token budget.

SQLite stores pending checks, follow-ups, findings, and concise investigation
notes separately from interactive chat context. A restart repeats interrupted
read-only investigations using current evidence. Failed checks retry after one
minute, doubling to at most one hour. Advice and successful completion are saved
together, so a retry does not duplicate a saved notification. Repeated wording
changes do not produce new notifications.

Pausing cancels an active investigation and retains pending work. Nothing runs
while the server is stopped; overdue follow-ups are checked when it starts again.

## Monitor API

`GET /api/monitor` returns configuration and per-project check/follow-up status.
`PATCH /api/monitor` updates configuration, for example:

```json
{"enabled": true, "pollSeconds": 60, "maxTokens": 24000}
```

Queue a check with `POST /api/monitor`:

```json
{"projectId": 1, "action": "now"}
```

Schedule a follow-up, replacing the project's previous follow-up:

```json
{"projectId": 1, "action": "follow_up", "minutes": 120, "afterNextRun": true, "reason": "Verify recovery after the fix"}
```

Use `{"projectId": 1, "action": "cancel_follow_up"}` to cancel it. User deadlines
range from one minute to seven days; model-proposed follow-ups have a 15-minute
minimum. Settings also accept `debounceSeconds` (10–30), `staleMinutes` (1–1440),
`timeoutSeconds` (10–300), `maxToolCalls` (1–20), `pollSeconds` (10–3600), and
`maxTokens` (4096–200000).
