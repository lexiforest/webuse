import json
from types import SimpleNamespace
from unittest.mock import Mock

from webuse.preview import PreviewReporter, execution_preview
from webuse.signals import SignalBus
from webuse.execution import execution_context, output_path


def reporter():
    return PreviewReporter("http://127.0.0.1/preview", "test-token")


def test_small_batches_are_bounded_and_snapshots_are_independent():
    preview = reporter()
    item = {"title": "original"}
    preview.capture(item, "books")
    item["title"] = "changed"
    for i in range(500):
        preview.capture({"i": i}, "books")
    assert len(preview.pending) == 10
    assert preview.pending[0]["item"]["title"] == "original"
    assert preview.bytes < 1024 * 1024


def test_retry_preserves_ids_and_server_cap_stops_collection():
    preview = reporter()
    preview.capture({"value": 1}, "books")
    batch_id = preview.pending[0]["id"]
    session = Mock()
    session.post.side_effect = OSError("offline")
    preview.flush(session)
    assert preview.pending[0]["id"] == batch_id
    session.post.side_effect = None
    session.post.return_value = SimpleNamespace(
        status_code=200, json=lambda: {"full": True}
    )
    preview.flush(session)
    assert (
        json.loads(session.post.call_args.kwargs["data"])["samples"][0]["id"]
        == batch_id
    )
    assert session.post.call_args.kwargs["allow_redirects"] is False
    preview.capture({"value": 2}, "books")
    assert preview.pending == []


def test_backoff_and_final_flush(monkeypatch):
    preview = reporter()
    session = Mock()
    session.post.return_value = SimpleNamespace(status_code=200, json=lambda: {})
    session.__enter__ = Mock(return_value=session)
    session.__exit__ = Mock(return_value=False)
    monkeypatch.setattr("webuse.preview.requests.Session", lambda: session)
    intervals = []

    def wait(interval):
        intervals.append(interval)
        preview.capture({"tick": len(intervals)}, "books")
        return len(intervals) == 6

    preview.stopped = SimpleNamespace(wait=wait)
    preview._run()
    assert intervals == [1, 2, 4, 8, 16, 16]
    assert session.post.call_count == 6  # Includes the final flush on shutdown.


def test_serialization_and_optional_reporting_cannot_fail_crawl(monkeypatch):
    monkeypatch.delenv("WEBUSE_PREVIEW_URL", raising=False)
    with execution_preview() as disabled:
        assert disabled is None
    preview = reporter()
    for item in [{"v": object()}, {"v": float("nan")}, {"v": "x" * 65536}, []]:
        preview.capture(item, "books")
    assert not preview.pending
    original = SignalBus()
    spider = SimpleNamespace(signals=original)
    with preview.attach(spider, "books"):
        spider.signals.send("item_processed", item={"v": 1})
    original.send("item_processed", item={"v": 2})
    assert len(preview.pending) == 1
    assert spider.signals is original


def test_output_paths_share_execution_context():
    with execution_context("123"):
        assert (
            str(output_path("data/{execution_id}/books.jsonl"))
            == "data/123/books.jsonl"
        )
        assert str(output_path("custom.jsonl")) == "custom.jsonl"


def test_unicode_batch_stays_within_wire_budget():
    preview = reporter()
    for i in range(10):
        preview.capture({"value": "漢" * 20000}, "books")
    session = Mock()
    session.post.return_value = SimpleNamespace(status_code=200, json=lambda: {})
    preview.flush(session)
    body = session.post.call_args.kwargs["data"]
    assert len(body) < 1024 * 1024
    assert len(json.loads(body)["samples"]) == 10
