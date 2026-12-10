---
title: "Sessions and proxies"
description: "Reuse cookies and configure your own proxy without embedding credentials in crawler source."
---

Webuse's HTTP clients extend curl_cffi sessions. Reuse a client when requests
must share cookies, connection settings, or a proxy. Separate sessions when
working with different accounts or identities.

## Start with ordinary request settings

Put nonsecret defaults in the spider YAML:

```yaml
concurrency: 2
per_domain: 1
request_defaults:
  timeout: 30
  impersonate: chrome
  headers:
    Accept-Language: en-US
```

`per_domain` limits simultaneous requests, not requests per second. The
`user_agent` setting controls robots matching; the actual HTTP profile is set
through `impersonate` or HTTP headers. See
[Request defaults](../../references/config/#request_defaults) for precedence.

## Load a cookie jar and optional proxy

The following standalone script reads a Netscape-format cookie file and an
optional proxy URL from runtime configuration. Use an existing, valid session
for the target site. Set `CRAWLER_COOKIE_FILE` to its local path and, if needed,
`CRAWLER_PROXY_URL` to your provider's connection URL.

```python
import os
from http.cookiejar import MozillaCookieJar

import webuse

target = os.environ["CRAWLER_URL"]
cookies = MozillaCookieJar()
if cookie_file := os.environ.get("CRAWLER_COOKIE_FILE"):
    cookies.load(cookie_file, ignore_discard=True, ignore_expires=False)

options = {"timeout": 30}
if proxy_url := os.environ.get("CRAWLER_PROXY_URL"):
    options["proxy"] = proxy_url

with webuse.Client(cookies=cookies, **options) as client:
    response = client.get(target)
    response.raise_for_status()
    print("Status:", response.status_code)
    title = response.find(css="title")
    print("Page title:", title.text() if title is not None else "(none)")
    # Reuse client for subsequent requests belonging to this session.
```

Save it as `inspect_session.py`. With neither optional variable set, test a
direct request against the [fixture site](../../examples/#start-the-fixture-site):

```bash
CRAWLER_URL=http://127.0.0.1:8765/catalog/ uv run python3 inspect_session.py
```

`CRAWLER_*` variables here are conventions implemented by this script, not
built-in Webuse settings. Supply credentials through your execution environment
or secret store. Keep cookie files outside Git, and avoid putting cookie or
proxy credential values into prompts, CLI arguments, or logs. The cookie jar
retains domain and path scope; this example does not save refreshed cookies back
to disk.

## Use the session in a crawl

Pass the configured client as `client=client` to `webuse.crawl(...)` or
`Spider.run(...)` inside the same context manager. The caller owns and closes
an injected client. Configure its transport directly: engine `request_defaults`
do not reconfigure an existing client. Use `AsyncClient` and an async context
manager for the corresponding async APIs.

For a project launched through the CLI, load credentials in project code or
your own launcher. YAML values such as `${CRAWLER_PROXY_URL}` are not expanded
automatically. Do not write resolved secrets into generated YAML. Request state
can persist explicitly supplied headers and cookies; treat state files as
private runtime data too.

## Keep identity consistent

| Situation | Check before retrying |
| --- | --- |
| Login works once, then fails | Confirm cookies are still valid, the session is reused, and the site is not binding it to an IP or browser identity. |
| Proxy works for a request but not a crawl | Compare the crawler's actual client, proxy route, credentials, and target region with the successful request. |
| Browser login works but HTTP fails | Browser cookies are not automatically transferred to curl_cffi; preserve domain/path and any required session context explicitly. |
| HTTP 429 | Honor `Retry-After`, reduce load, and bound retries. Changing IPs may not change an account-level allowance. |
| HTTP 403 | Inspect the response and redirects. A 403 alone does not identify an IP block or a particular protection provider. |

Keep each cookie set with its intended account and any required sticky proxy
session. Rotate a complete session deliberately; do not randomly combine cookies
from multiple accounts. Test one change at a time and verify actual records.

Hosted browsers, managed proxies, and CAPTCHA solving have their own availability
and setup requirements. A provider listed in the catalog is not automatically
connected. See [Webuse Cloud](../cloud/), [Protection detection](../../references/protection-detection/),
and [Signing & CAPTCHAs](../../advanced/request-hooks/) for the relevant boundaries.
