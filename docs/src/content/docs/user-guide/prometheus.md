---
title: "Set up Prometheus"
description: "Start Prometheus and the StatsD exporter, connect Webuse, and verify request and item counts in the dashboard."
---

Did the crawler fetch fewer pages today, or did it find fewer items on
each page? Compare **Requests completed** and **Items processed** in
**Executions → Monitor**. To collect these numbers, start two services
alongside [`webuse serve`](../installation).

- **StatsD exporter** receives metrics from the crawler on UDP port `8125`.
- **Prometheus** reads those metrics every five seconds and stores them
  for the dashboard.

You can use the charts without a model. The optional
[monitoring agent](../monitoring-agent) can use the same numbers to
investigate a drop and post advice in the home conversation.

## 1. Start the metrics services

You'll need Docker with [Docker Compose](https://docs.docker.com/compose/install/).
If you installed Webuse from PyPI or npm, get the
[Compose files](https://github.com/lexiforest/webuse/tree/main/ops) by
cloning the repository. If you already have a checkout, open its root
directory and skip this step.

```bash
git clone --depth 1 https://github.com/lexiforest/webuse.git
cd webuse
```

Start just the two metrics services. You can leave your existing Webuse
server running.

```bash
docker compose -f ops/compose.yaml up -d prometheus statsd-exporter
docker compose -f ops/compose.yaml ps
```

Both services should be running. Open [Prometheus](http://127.0.0.1:9090)
and execute this query.

```text
up{job="statsd"}
```

After the first scrape, a value of **1** means Prometheus can read the
[exporter](http://127.0.0.1:9102/metrics). A value of **0** means the
[scrape failed](https://prometheus.io/docs/concepts/jobs_instances/#automatically-generated-labels-and-time-series).

## 2. Connect Webuse

1. Start `webuse serve` if needed. Open **Settings → Monitoring** in Webuse.
2. Enter `http://127.0.0.1:9090` in **Prometheus URL**.
3. Click **Save & Apply**, then **Test saved connection**. Look for
   **Prometheus is reachable**.

The test checks the connection from the Webuse server to Prometheus.
Saving the URL updates this entry in `~/.webuse/config.yaml`.

```yaml
monitoring:
  prometheus_url: http://127.0.0.1:9090
```

If you run **all three services** with the repository's `ops/compose.yaml`,
Webuse already uses `http://prometheus:9090` and sends metrics to
`statsd-exporter:8125` on the Compose network. Skip the local URL setting.

## 3. Verify a crawl

Open **Projects**, click **Run** beside a crawler, then open
**Executions → Monitor** for that run. Give Prometheus up to ten seconds
to collect the final counts.

For a repeatable check, [start the sample site](../../examples/#start-the-fixture-site)
and run the [catalog crawler](../../examples/catalog) in a
[dashboard workspace](../dashboard#create-a-dashboard-workspace).
Look for **2 requests completed**, **4 items processed**, and **0 request
errors**. A short run can finish before there are enough measurements to
draw a rate chart.

The dashboard enables metrics automatically for `webuse crawl` and labels
them with the execution ID. Running the command directly in a terminal
doesn't create a dashboard execution.

## If the charts are blank

| Symptom | What to check |
| --- | --- |
| The connection test fails | Check that port `9090` is reachable from the Webuse server. `WEBUSE_PROMETHEUS_URL` overrides the saved URL. |
| The test passes but the exporter is down | Check [Prometheus targets](http://127.0.0.1:9090/targets) for the `statsd` job. The target should be `statsd-exporter:9102`. |
| The exporter is up but the new run has no counts | Check `WEBUSE_STATSD_HOST` and `WEBUSE_STATSD_PORT` (defaults to `127.0.0.1:8125` over UDP). `WEBUSE_METRICS_ENABLED=0` disables metrics. [Custom commands](../../advanced/custom-commands) that bypass Webuse need their own instrumentation. |
| Only older runs show dashes | Prometheus can't reconstruct missed measurements from logs. **Logs** and **Data** work independently. |

For service errors, check the last 50 log lines from the repository root.

```bash
docker compose -f ops/compose.yaml logs --tail 50 prometheus statsd-exporter
```

## Stop and restart

Stop both services without deleting the Prometheus data volume. Run the
`up` command again to resume collection.

```bash
docker compose -f ops/compose.yaml stop prometheus statsd-exporter
```
