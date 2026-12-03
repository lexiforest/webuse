"""Opt-in local WebKit check: WEBUSE_TEST_BROWSER=1 uv run pytest -q tests/test_browser_live.py."""

import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from webuse._browser import browser_fetch

pytestmark = pytest.mark.skipif(
    os.environ.get("WEBUSE_TEST_BROWSER") != "1",
    reason="Set WEBUSE_TEST_BROWSER=1 with a working brimp/WebKit installation",
)


@pytest.fixture(scope="module")
def site():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/redirect":
                self.send_response(302)
                self.send_header("Location", "/page")
                self.end_headers()
                return
            status = 200
            content_type = "text/html; charset=utf-8"
            if self.path == "/data":
                content_type = "application/json"
                body = '{"text":"Loaded via JavaScript"}'
            elif self.path == "/blocked":
                status = 403
                body = "<h1>Access denied</h1>"
            elif self.path == "/cookie":
                body = """<body><script>
                document.body.append(document.cookie || 'fresh session');
                document.cookie = 'browser_test=present; path=/';
                </script></body>"""
            elif self.path == "/navigate":
                body = "<script>setTimeout(() => location.href='/page', 20)</script>"
            else:
                body = """<html><head><title>Loading</title></head><body>
                <script>setTimeout(async () => {
                  const data = await (await fetch('/data')).json();
                  const main = document.createElement('main');
                  main.className = 'ready'; main.textContent = data.text;
                  document.body.append(main); document.title = 'Ready';
                }, 30);</script></body></html>"""
            data = body.encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_webkit_renders_scripts_fetch_and_http_redirects(site):
    result = browser_fetch(f"{site}/redirect", wait_for_selector=".ready")
    assert result["status"] == 200
    assert result["response_url"] == f"{site}/page"
    assert result["url"] == f"{site}/page"
    assert result["title"] == "Ready"
    assert '<main class="ready">Loaded via JavaScript</main>' in result["html"]
    assert result["wait"]["completed"] is True


def test_webkit_preserves_blocked_page_evidence(site):
    result = browser_fetch(f"{site}/blocked")
    assert result["status"] == 403
    assert "<h1>Access denied</h1>" in result["html"]


def test_webkit_fresh_sessions_do_not_reuse_cookies(site):
    for _ in range(2):
        result = browser_fetch(f"{site}/cookie")
        assert "</script>fresh session" in result["html"]


def test_webkit_reports_current_url_after_script_navigation(site):
    result = browser_fetch(f"{site}/navigate", wait_for_selector=".ready")
    assert result["response_url"] == f"{site}/navigate"
    assert result["url"] == f"{site}/page"
    assert result["title"] == "Ready"
