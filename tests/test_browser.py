import json
import sys
from types import SimpleNamespace

import pytest

from webuse import _browser


@pytest.fixture
def browser(monkeypatch):
    monkeypatch.setattr(_browser.sys, "platform", "darwin")
    calls = []

    class Timeout(Exception):
        pass

    class Page:
        status_code = 200
        url = "https://example.com/redirected"
        html_value = "<main>Rendered by JavaScript</main>"
        title = "Rendered title"
        wait_error = None
        html_error = None

        def wait_for_selector(self, selector, **kwargs):
            calls.append(("selector", selector, kwargs))
            if self.wait_error:
                raise self.wait_error

        def wait_for_network_idle(self, **kwargs):
            calls.append(("idle", kwargs))
            if self.wait_error:
                raise self.wait_error

        def html(self):
            if self.html_error:
                raise self.html_error
            return self.html_value

        def evaluate(self, source):
            assert source == "document.title"
            return self.title

        def current_url(self):
            return "https://example.com/current"

    page = Page()

    class Session:
        def __init__(self, **kwargs):
            calls.append(("session", kwargs))

        def __enter__(self):
            return self

        def __exit__(self, *args):
            calls.append(("close",))

        def get(self, url):
            calls.append(("get", url))
            return page

    monkeypatch.setitem(
        sys.modules, "brimp", SimpleNamespace(Session=Session, Timeout=Timeout)
    )
    return page, calls, Timeout


def test_rendered_html_and_status_keep_their_urls(browser):
    page, calls, _ = browser
    result = _browser.browser_fetch("https://example.com")
    assert calls == [
        ("session", {"engine": "webkit", "timeout": 20}),
        ("get", "https://example.com"),
        ("idle", {"quiet": 0.5, "timeout": 5}),
        ("close",),
    ]
    assert result == {
        "engine": "webkit",
        "status": 200,
        "response_url": page.url,
        "url": "https://example.com/current",
        "title": page.title,
        "html": page.html_value,
        "truncated": False,
        "wait": {"condition": "network_idle", "completed": True},
    }


def test_selector_wait_and_blocked_page_evidence(browser):
    page, calls, _ = browser
    page.status_code = 403
    page.html_value = "<h1>Access denied</h1>"
    result = _browser.browser_fetch("https://example.com", wait_for_selector="h1")
    assert result["status"] == 403
    assert result["html"] == page.html_value
    assert result["wait"] == {"condition": "selector", "completed": True}
    assert ("selector", "h1", {"state": "attached", "timeout": 5}) in calls
    assert not any(call[0] == "idle" for call in calls)


@pytest.mark.parametrize("selector", [None, "#missing"])
def test_readiness_timeout_reports_partial_dom(browser, selector):
    page, calls, Timeout = browser
    page.wait_error = Timeout("still loading")
    result = _browser.browser_fetch("https://example.com", wait_for_selector=selector)
    assert result["wait"]["completed"] is False
    assert "current DOM" in result["warning"]
    assert result["html"] == page.html_value
    assert calls[-1] == ("close",)


@pytest.mark.parametrize("html", ["x" * 30_000, '漢😀"\\' * 8_000])
def test_serialized_output_is_bounded_valid_json(browser, html):
    page, _, _ = browser
    page.html_value = html
    page.title = "t" * 2000
    result = _browser.browser_fetch("https://example.com")
    assert len(json.dumps(result)) <= 22_000
    assert result["truncated"] is True
    assert html.startswith(result["html"])
    assert len(result["title"]) == 512


def test_cleanup_on_failure_and_fresh_session_per_call(browser):
    page, calls, _ = browser
    page.html_error = RuntimeError("browser crashed")
    with pytest.raises(RuntimeError, match="browser crashed"):
        _browser.browser_fetch("https://example.com")
    assert calls[-1] == ("close",)
    page.html_error = None
    _browser.browser_fetch("https://example.com")
    assert sum(call[0] == "session" for call in calls) == 2
    assert sum(call[0] == "close" for call in calls) == 2


@pytest.mark.parametrize(
    "url", ["file:///etc/passwd", "javascript:alert(1)", "https://", "example.com"]
)
def test_invalid_url_does_not_start_browser(browser, url):
    with pytest.raises(ValueError, match="Only HTTP"):
        _browser.browser_fetch(url)
    assert browser[1] == []


def test_missing_dependency_is_actionable(monkeypatch):
    monkeypatch.setattr(_browser.sys, "platform", "darwin")
    monkeypatch.setitem(sys.modules, "brimp", None)
    with pytest.raises(RuntimeError, match="configured Python environment"):
        _browser.browser_fetch("https://example.com")


def test_discovery_does_not_start_browser(monkeypatch):
    monkeypatch.setattr(_browser.sys, "platform", "darwin")

    def installed(name):
        if name == "brimp-webkit":
            raise _browser.PackageNotFoundError(name)
        return "0.1.4"

    monkeypatch.setattr(_browser, "version", installed)
    assert _browser.browser_info() == {
        "engine": "webkit",
        "installed": False,
        "packages": {"brimp": "0.1.4", "brimp-webkit": None},
        "runtime_checked": False,
    }


def test_windows_does_not_require_or_start_webkit(monkeypatch):
    monkeypatch.setattr(_browser.sys, "platform", "win32")
    monkeypatch.setitem(sys.modules, "brimp", None)
    info = _browser.browser_info()
    assert info["installed"] is False
    assert "Windows" in info["unavailable"]
    with pytest.raises(RuntimeError, match="use fetch_page"):
        _browser.browser_fetch("https://example.com")
