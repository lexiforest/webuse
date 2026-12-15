---
title: "Webuse Cloud"
description: "Managed service scope, local capabilities, and portability."
---

Webuse Cloud is the managed offering for running crawlers with prepared scraping
infrastructure. Its implementation is maintained separately from this repository.
Visit [Webuse Cloud](https://impersonate.pro/webuse) for hosted service information.

## Available locally

The open-source package provides the Python framework, Webuse Agent, the dashboard,
fixed schedules, execution logs and output downloads, and background monitoring.
Local use does not require a Cloud account. You can supply your own model
credentials, proxy settings, browser code, and other service integrations.

The local agent reports Cloud deployment, managed proxies, hosted browsers,
CAPTCHA solving, and hosted extraction as unavailable built-in services.
Its `browser_fetch` tool uses local Brimp/WebKit. A provider recommendation in
the catalog does not configure or enable that provider.

## Cloud services — coming soon

The following managed services are **coming soon**:

- Residential proxies with rotation, geographic routing, and sticky sessions.
- Integrated CAPTCHA solving.
- Hosted browser rendering and interaction.
- Automatic HTML-to-Markdown content extraction with Defuddle.
- Integrated monitoring and streaming logs.
- Failure diagnosis from logs and failed responses.
- Data sanity checks and alerts.
- Isolated workspaces for Webuse Agent, external coding agents, and crawler execution.
- An integrated LLM API for agentic crawlers and analysis, with replaceable providers.

Deployment instructions, service APIs, pricing, and paid-service allowances will
be documented as these services become available.

## No vendor lock-in

Our commitment is **no vendor lock-in**. You can download your code and all your
data at any time, run your crawlers with the open-source framework, and choose
your own infrastructure providers.

Local and cloud share the same project and execution model: bring existing code
or generate a crawler, validate it locally, and deploy it with the services it needs.

Local projects already use files you can manage with Git and portable output
formats. Moving a crawler to another environment requires its dependencies,
credentials, and service connections. Cloud deployment and export procedures will
be documented when their public contracts are available.

For current self-managed execution, see [Deployment](../deployment/).

## Quota

Planned Cloud allocations — **coming soon**:

| Tier | CPU | RAM | Runtime |
| --- | --- | --- | --- |
| Pro | 1 vCPU | 2 GiB | Monthly plan; runtime hours unspecified. |
| Free | 1 vCPU | 2 GiB | Four hours; renewal period unspecified. |

Allocation scope, concurrency, and paid-service allowances remain to be specified.
