---
title: "webuse websocket"
description: "Use WebSockets."
---

```bash
webuse websocket wss://example.com/socket --send 'ping' --recv 1
webuse websocket wss://example.com/socket --send-json '{"ping":true}' --recv 2
webuse websocket wss://example.com/socket --async --send 'ping'
```

WebSocket commands accept the same request option flags as fetch for headers,
cookies, proxy, TLS, and fingerprint settings.

The CLI uses curl_cffi directly and displays decoded payloads without frame
flags. In Python, use curl_cffi's WebSocket APIs directly; Webuse does not expose
separate socket types or connection helpers:

```python
from curl_cffi import AsyncSession
from curl_cffi.requests.websockets import WebSocket

with WebSocket() as ws:
    ws.connect("wss://example.com/socket")
    ws.send_json({"ping": True})
    print(ws.recv_json())


async def read_socket():
    async with AsyncSession() as session:
        async with session.ws_connect("wss://example.com/socket") as ws:
            await ws.send_str("ping")
            return await ws.recv_str()
```

Malformed `KEY=VALUE` arguments produce explicit errors before a request is
sent.

## Arguments and options

Transport flags are listed in [Shared request options](../request-options/).

| Argument | Default | Meaning |
| --- | --- | --- |
| `url` | YAML `websocket.url` | WebSocket URL; required in one location. |
| `--config PATH` | None | YAML file containing a `websocket` section. |
| `--send TEXT` | YAML `send` | Optional text payload. |
| `--send-json JSON` | YAML `send_json` | Optional JSON payload; cannot combine with `--send`. |
| `--recv N` | YAML `recv`, otherwise `1` | Number of messages to receive; zero or negative receives none. |
| `--async` | Off | Use curl_cffi's async WebSocket transport. |
| `-h`, `--help` | — | Show usage and exit. |

```yaml
websocket:
  url: wss://example.com/socket
  send: ping
  recv: 1
  timeout: 10
```

## Output and exit status

Received messages are collected and printed as compact JSON lines containing
`url` and `message` after receiving finishes. Byte payloads decode as UTF-8 with
replacement; frame flags are omitted. This is not a live per-frame output stream.
Success exits 0; missing URLs, conflicting payloads, transport errors, and
malformed options fail. Parser usage errors exit 2.
