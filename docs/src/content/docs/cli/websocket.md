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
