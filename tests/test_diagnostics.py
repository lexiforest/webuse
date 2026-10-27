import asyncio
import json

import pytest
from curl_cffi.requests import Headers

import webuse
from webuse.diagnostics import (
    BODY_LIMIT,
    MAX_FILE_BYTES,
    diagnose_response,
    diagnostic_url,
    execution_diagnostics,
)


def response(status=200, body=b"", headers=None, url="https://example.com/items"):
    value = webuse.Response(url=url, status_code=status, content=body)
    value.headers = Headers(headers or {})
    return value


@pytest.mark.parametrize(
    "status,body,headers,category,confidence",
    [
        (200, b"products", {}, None, None),
        (200, b'<div class="cf-turnstile">products</div>', {}, None, None),
        (200, b'Article: "error": "invalid signature"', {}, None, None),
        (200, b"<title>Just a moment...</title>", {}, "challenge", "medium"),
        (200, b"", {"CF-Mitigated": "challenge"}, "challenge", "high"),
        (429, b"", {"cf-mitigated": "challenge"}, "challenge", "high"),
        (403, b'{"code":"SignatureDoesNotMatch"}', {}, "signature", "medium"),
        (401, b"", {}, "authentication", "high"),
        (407, b"", {}, "proxy_authentication", "high"),
        (429, b"", {}, "rate_limit", "high"),
        (403, b"", {}, "access_denied", "unknown"),
        (503, b"", {}, "http_error", "unknown"),
        (404, b"", {}, "http_error", "unknown"),
    ],
)
def test_classification(status, body, headers, category, confidence):
    value = response(status, body, headers)
    finding = diagnose_response(value, webuse.CrawlRequest(url=value.url))
    assert (finding["category"] if finding else None) == category
    assert (finding["confidence"] if finding else None) == confidence
    assert value._tree is None, "Diagnosis must preserve lazy HTML parsing"


def test_evidence_is_bounded_and_does_not_copy_secrets():
    url = "https://user:password@example.com/items?api_key=query-secret#fragment-secret"
    value = response(
        200,
        b'<title>Just a moment...</title><input value="body-secret">',
        {"Set-Cookie": "session=cookie-secret", "X-Api-Key": "header-secret"},
        url,
    )
    request = webuse.CrawlRequest(
        url=url,
        options=webuse.RequestOptions(
            proxy="http://proxy-user:proxy-secret@proxy.invalid",
            headers={"Authorization": "Bearer request-secret"},
        ),
    )
    finding = diagnose_response(value, request)
    serialized = json.dumps(finding)
    assert "secret" not in serialized
    assert "password" not in serialized
    assert finding["url"] == "https://example.com/items"
    assert finding["headers"] == {}
    assert finding["bodyExcerpt"] == "Just a moment..."
    assert diagnostic_url("https://example.com/" + "x" * 80) == (
        "https://example.com/[redacted]"
    )
    assert diagnostic_url("https://[invalid") == "[unavailable]"
    assert diagnostic_url("https://example.com:invalid") == "[unavailable]"
    # Detection deliberately stops at the body cap.
    value.content = b"x" * BODY_LIMIT + b"<title>Just a moment...</title>"
    assert diagnose_response(value, request) is None


@pytest.mark.parametrize(
    "value,expected",
    [
        ("60", "60"),
        ("Wed, 21 Oct 2015 07:28:00 GMT", "Wed, 21 Oct 2015 07:28:00 GMT"),
        ("secret", None),
    ],
)
def test_retry_after_allowlist(value, expected):
    finding = diagnose_response(
        response(429, headers={"Retry-After": value}),
        webuse.CrawlRequest(url="https://example.com"),
    )
    assert finding["headers"].get("retry-after") == expected


def test_collection_persists_while_running_and_aggregates_spiders(
    monkeypatch, tmp_path
):
    path = tmp_path / "diagnostics.json"
    monkeypatch.setenv("WEBUSE_DIAGNOSTICS_PATH", str(path))
    spider = webuse.Spider()
    original = webuse.SignalBus()
    spider.signals = original
    request = webuse.CrawlRequest(url="https://example.com/items")
    with execution_diagnostics(spider, "first"):
        for _ in range(50):
            spider.signals.send(
                "response_received", response=response(403), request=request
            )
        # An early repeated category must not crowd out later distinct diagnoses.
        spider.signals.send(
            "response_received", response=response(429), request=request
        )
        saved = json.loads(path.read_text())
        assert saved["counts"] == {"access_denied": 50, "rate_limit": 1}
        assert [sample["category"] for sample in saved["samples"]] == [
            "access_denied",
            "rate_limit",
        ]
        assert saved["omittedSamples"] == 49
    assert spider.signals is original
    assert original.handlers("response_received") == []
    with pytest.raises(RuntimeError), execution_diagnostics(spider, "second"):
        spider.signals.send("response_received", response=response(), request=request)
        raise RuntimeError("crawler failure")
    assert json.loads(path.read_text())["responses"] == 52
    assert path.stat().st_size < MAX_FILE_BYTES
    assert spider.signals is original


@pytest.mark.parametrize("asynchronous", [False, True])
def test_spider_behavior_is_unchanged(monkeypatch, tmp_path, asynchronous):
    path = tmp_path / "diagnostics.json"
    monkeypatch.setenv("WEBUSE_DIAGNOSTICS_PATH", str(path))

    class Example(webuse.AsyncSpider if asynchronous else webuse.Spider):
        start_urls = ["https://example.com/items"]
        robots_txt = False

        def parse(self, response):
            assert response.status_code == 403
            return None

    class Client:
        def request(self, method, url, **kwargs):
            return response(403, url=url)

    class AsyncClient:
        async def request(self, *args, **kwargs):
            return Client().request(*args, **kwargs)

    spider = Example()
    with execution_diagnostics(spider, "example"):
        result = (
            asyncio.run(spider.run(client=AsyncClient()))
            if asynchronous
            else spider.run(client=Client())
        )
    assert result.stats.fetched == 1
    assert not result.errors
    assert result.items == []
    assert json.loads(path.read_text())["counts"] == {"access_denied": 1}
    assert spider.signals is None


def test_disabled_and_unwritable_diagnostics(monkeypatch, tmp_path):
    spider = webuse.Spider()
    monkeypatch.delenv("WEBUSE_DIAGNOSTICS_PATH", raising=False)
    with execution_diagnostics(spider, "example"):
        assert spider.signals is None
    monkeypatch.setenv(
        "WEBUSE_DIAGNOSTICS_PATH", str(tmp_path / "missing" / "file.json")
    )
    with execution_diagnostics(spider, "example"):
        spider.signals.send(
            "response_received",
            response=response(403),
            request=webuse.CrawlRequest(url="https://example.com"),
        )
    assert spider.signals is None


@pytest.mark.parametrize("asynchronous", [False, True])
def test_cli_collects_diagnostics_without_metrics(monkeypatch, tmp_path, asynchronous):
    from webuse import cli

    path = tmp_path / "diagnostics.json"
    monkeypatch.setenv("WEBUSE_DIAGNOSTICS_PATH", str(path))
    monkeypatch.setenv("WEBUSE_METRICS_ENABLED", "0")
    (tmp_path / "webuse.yaml").write_text("spiders:\n  example:\n    path: spider.py\n")
    prefix = "async " if asynchronous else ""
    wait = "await " if asynchronous else ""
    base = "AsyncSpider" if asynchronous else "Spider"
    (tmp_path / "spider.py").write_text(
        f"""import webuse
class Client:
    {prefix}def request(self, method, url, **kwargs):
        return webuse.Response(url=url, status_code=429, content=b'Rate limited')
class Example(webuse.{base}):
    start_urls = ['https://example.com/items']
    robots_txt = False
    {prefix}def run(self, **options):
        return {wait}super().run(client=Client(), **options)
    def parse(self, response):
        return None
"""
    )
    assert cli.main(["crawl", str(tmp_path)]) == 0
    saved = json.loads(path.read_text())
    assert saved["responses"] == 1
    assert saved["counts"] == {"rate_limit": 1}
