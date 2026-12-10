---
title: "Shared request options"
description: "Transport flags shared by fetch and websocket."
---

These flags are accepted by [`fetch`](../fetch/) and
[`websocket`](../websocket/). They are not `crawl` flags; configure crawler
transport in spider YAML or Python instead.

| Flag | Value and behavior |
| --- | --- |
| `--header` | Repeatable `KEY=VALUE` HTTP header. |
| `--cookie` | Repeatable `KEY=VALUE` cookie. |
| `--param` | Repeatable `KEY=VALUE` query parameter. |
| `--auth` | `USER:PASS` authentication tuple. |
| `--proxy` | Proxy URL. |
| `--proxy-auth` | `USER:PASS` proxy authentication. |
| `--impersonate` | curl_cffi impersonation profile. Fetch defaults to Chrome through Webuse's client; WebSocket transport uses curl_cffi directly. |
| `--timeout` | Timeout as a floating-point number. |
| `--verify`, `--no-verify` | Explicitly enable or disable TLS verification. |
| `--allow-redirects`, `--no-allow-redirects` | Explicit redirect policy. |
| `--max-redirects` | Integer redirect limit. |
| `--ja3`, `--akamai` | Transport fingerprint strings. |
| `--extra-fp` | Repeatable `KEY=JSON` fingerprint setting. |
| `--default-headers`, `--no-default-headers` | Enable or disable curl_cffi's default headers. |
| `--http-version` | curl_cffi HTTP version value. |
| `--interface` | Outgoing interface. |
| `--cert` | Client certificate path. |
| `--referer` | Referer value. |

Unspecified flags delegate to the relevant curl_cffi transport or WebSocket
configuration. For repeated key/value flags, later entries with the same key
win. Malformed pairs, authentication values, and JSON arguments fail before the
request. Both commands also accept `-h` / `--help`.

WebSocket CLI values override its `websocket` YAML section; header, cookie,
query, and extra-fingerprint mappings merge by key. `fetch` does not accept a
`--config` argument. For secrets, prefer a configured client in project code
over command-line values visible to process listings or shell history.
