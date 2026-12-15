import asyncio
import json
import sys
import threading
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit

import pytest

from webuse.cli.app import build_parser, main


def test_mcp_optional_sdk(monkeypatch):
    args = build_parser().parse_args(["mcp"])
    assert args.port == 2951 and not args.read_only
    with pytest.raises(SystemExit):
        build_parser().parse_args(["mcp", "--port", "0"])
    monkeypatch.delitem(sys.modules, "webuse.mcp_server", raising=False)
    monkeypatch.setitem(sys.modules, "mcp.server.fastmcp", None)
    monkeypatch.setattr(
        "webuse.cli.app.configure_openai_defaults",
        lambda: pytest.fail("model discovery"),
    )
    with pytest.raises(SystemExit, match=r"webuse\[mcp\]"):
        main(["mcp"])


@asynccontextmanager
async def client(*flags):
    mcp = pytest.importorskip("mcp")
    from mcp.client.stdio import stdio_client

    params = mcp.StdioServerParameters(
        command=sys.executable,
        args=["-m", "webuse.cli", "mcp", *flags],
        env={"WEBUSE_TELEMETRY": "0"},
    )
    async with stdio_client(params) as streams, mcp.ClientSession(*streams) as session:
        assert (await session.initialize()).serverInfo.name == "Webuse"
        yield session


def test_read_only_stdio():
    async def check():
        async with client("--read-only") as session:
            tools = (await session.list_tools()).tools
            assert {t.name for t in tools} == {
                "list_projects",
                "list_executions",
                "get_execution",
                "get_logs",
                "preview_data",
                "list_output_files",
            }
            assert all(t.annotations.readOnlyHint for t in tools)
            result = await session.call_tool("run_project", {"project_id": 1})
            assert result.isError

    asyncio.run(check())


@pytest.fixture
def dashboard():
    requests = []
    responses = []

    class Handler(BaseHTTPRequestHandler):
        def handle_request(self):
            url = urlsplit(self.path)
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            requests.append(
                (
                    self.command,
                    url.path,
                    parse_qs(url.query),
                    json.loads(body) if body else None,
                )
            )
            status, payload = responses.pop(0)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(payload).encode())

        do_GET = do_POST = do_PATCH = do_DELETE = handle_request

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield server.server_port, requests, responses
        finally:
            server.shutdown()
            worker.join()


def test_dashboard_stdio(dashboard):
    port, requests, responses = dashboard
    project = {
        "id": 3,
        "workspacePath": "/example",
        "files": ["secret"],
        "crawlCommand": "secret",
    }
    execution = {
        "id": 7,
        "projectId": 3,
        "status": "queued",
        "command": "secret",
        "metadata": {"secret": 1},
    }

    async def check():
        async with client("--port", str(port)) as session:

            async def call(tool, payload, **args):
                responses.append((200, payload))
                result = await session.call_tool(tool, args)
                assert not result.isError, result.content
                assert "secret" not in str(result)
                return result.structuredContent

            for tool, args in [
                ("run_project", {"project_id": 0}),
                ("control_execution", {"execution_id": 7, "action": "delete"}),
                ("preview_data", {"execution_id": 7, "page_size": 101}),
            ]:
                assert (await session.call_tool(tool, args)).isError
            assert requests == []

            created = await call("create_project", {"project": project}, name="Books")
            assert created == {
                "id": 3,
                "workspacePath": "/example",
                "customCommand": True,
            }
            assert requests.pop() == (
                "POST",
                "/api/projects",
                {},
                {"name": "Books", "files": []},
            )
            listed = await call(
                "list_projects", {"projects": [project], "pagination": {}}, page=2
            )
            assert listed["projects"] == [created]
            assert requests.pop() == (
                "GET",
                "/api/projects",
                {"page": ["2"], "page_size": ["10"]},
                None,
            )

            job = await call("run_project", {"execution": execution}, project_id=3)
            assert job["id"] == 7
            assert requests.pop() == ("POST", "/api/executions", {}, {"projectId": 3})
            assert (
                await call("get_execution", {"execution": execution}, execution_id=7)
                == job
            )
            assert requests.pop() == ("GET", "/api/executions", {"id": ["7"]}, None)
            recent = await call(
                "list_executions",
                {"executions": [execution], "pagination": {}},
                project_id=3,
            )
            assert recent["executions"] == [job]
            assert requests.pop()[2]["project_id"] == ["3"]

            logs = await call(
                "get_logs",
                {"logs": [], "cursor": "1:0"},
                execution_id=7,
                query="a & b",
                cursor="1:5",
            )
            assert logs["cursor"] == "1:0"
            assert requests.pop()[2] == {
                "execution_id": ["7"],
                "q": ["a & b"],
                "cursor": ["1:5"],
                "limit": ["20"],
                "direction": ["backward"],
            }
            await call("preview_data", {"samples": []}, execution_id=7)
            assert requests.pop()[1:3] == (
                "/api/data",
                {"execution_id": ["7"], "page": ["1"], "page_size": ["5"]},
            )
            await call("list_output_files", {"files": []}, execution_id=7)
            assert requests.pop() == (
                "GET",
                "/api/data-files",
                {"execution_id": ["7"]},
                None,
            )

            for action in ("pause", "resume"):
                await call(
                    "control_execution",
                    {"execution": execution},
                    execution_id=7,
                    action=action,
                )
                assert requests.pop() == (
                    "PATCH",
                    "/api/executions",
                    {"id": ["7"]},
                    {"action": action},
                )
            await call(
                "control_execution", {"ok": True}, execution_id=7, action="cancel"
            )
            assert requests.pop() == ("DELETE", "/api/executions", {"id": ["7"]}, None)

            responses.append((404, {"error": "Execution not found."}))
            result = await session.call_tool("get_execution", {"execution_id": 9})
            assert result.isError and "Execution not found." in result.content[0].text

    asyncio.run(check())
