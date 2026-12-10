---
title: "HTTP clients"
description: "Sync and async HTTP helpers, reusable clients, and transport ownership."
---

Import HTTP APIs from `webuse`. They use curl_cffi directly and return Webuse's
[Response](../documents/#response), a native curl_cffi response with lazy parsing.

## Functions

| API | Result |
| --- | --- |
| `request(method, url, **kwargs)` | `Response`. Creates and closes a client for this call. |
| `get`, `post`, `put`, `delete` | Convenience forms with the corresponding HTTP method. |
| `await arequest(method, url, **kwargs)` | `Response` using a temporary async client. |
| `await aget`, `apost`, `aput`, `adelete` | Async convenience forms. |

Use `request("HEAD", url)` or another method string for methods without a named
helper. Options are passed to curl_cffi; Webuse does not maintain a separate
transport implementation.

## Reusable clients

```python
import webuse

with webuse.Client(timeout=15, impersonate="chrome") as client:
    response = client.get("https://example.com/")
    response.raise_for_status()
    title = response.find(css="title")
    print(title.text() if title is not None else None)
```

`Client(**kwargs)` subclasses `curl_cffi.Session`; `AsyncClient(**kwargs)`
subclasses `curl_cffi.AsyncSession`. Both default `impersonate` to `"chrome"`
and `response_class` to `webuse.Response`. Other defaults come from the installed
curl_cffi version. Supplying another response class can remove Webuse's parsing
and crawler helpers.

Use `async with webuse.AsyncClient(...) as client` and `await client.get(...)`
for async calls. A client retains cookies and connections for its lifetime.
See [Sessions and proxies](../../user-guide/sessions-and-proxies/) for credentials
and cookie jars.

## Request options

| Options | Use |
| --- | --- |
| `params`, `headers`, `cookies` | Query parameters, request headers, and cookies. |
| `data`, `json`, `files` | Form/raw payload, JSON payload, and uploads. |
| `auth`, `proxy_auth` | Username/password tuples. |
| `timeout`, `allow_redirects`, `max_redirects` | Timeouts and redirect policy. |
| `proxy`, `proxies` | Single proxy URL or a proxy mapping. |
| `verify`, `cert` | TLS verification and client certificate configuration. |
| `impersonate`, `ja3`, `akamai`, `extra_fp`, `default_headers` | Browser/transport fingerprint options. |
| `http_version`, `interface`, `referer` | Protocol version, outgoing interface, and Referer. |

Client methods also retain curl_cffi's advanced options. For queued crawl
requests, use [RequestOptions](../models/#requestoptions) and its `extra_kwargs`
escape hatch. Configure an injected client's defaults on that client; crawler
`request_defaults` apply when the engine creates its own client.

## Response and error behavior

Read `.status_code`, `.headers`, `.url`, `.content`, `.text`, or `.json()` using
the native response API. HTTP error status codes do not automatically raise;
call `.raise_for_status()` when required. Transport failures remain curl_cffi
exceptions, not subclasses of `WebuseError`.

Keep a reusable client open while consuming streamed responses; use its native
streaming methods. A one-shot helper closes its temporary client before returning.
WebSockets use curl_cffi directly or the [WebSocket CLI](../../cli/websocket/);
Webuse adds no separate Python WebSocket wrapper.
