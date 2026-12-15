import asyncio
import json
import sqlite3
from datetime import datetime

import pytest
from pydantic import BaseModel, ValidationError

from webuse import AsyncSpider, CrawlRequest, RequestOptions, Spider, acrawl, crawl
from webuse.dedupe import DedupeConfig, RequestDedupeConfig, Window
from webuse.engine.state import DefaultRequestHasher
from webuse.engine.window_state import SQLiteRequestSeen
from webuse.http import Response
from webuse.pipelines import ItemPipeline


class Item(BaseModel):
    kind: str = "price"
    id: str = "1"
    value: int = 1


class Client:
    def __init__(self, fail=False, status=200):
        self.calls = []
        self.fail = fail
        self.status = status

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        if self.fail:
            raise RuntimeError("download failed")
        return Response(url=url, status_code=self.status, content=b"<h1>ok</h1>")


class AsyncClient(Client):
    async def request(self, method, url, **kwargs):
        await asyncio.sleep(0)
        return super().request(method, url, **kwargs)


def execute(asynchronous, seeds="https://example.com", **kwargs):
    return (
        asyncio.run(acrawl(seeds, **kwargs)) if asynchronous else crawl(seeds, **kwargs)
    )


@pytest.fixture
def clock(monkeypatch):
    value = [datetime.fromisoformat("2026-12-02T12:00:00+00:00").timestamp()]
    monkeypatch.setattr("webuse.engine.window_state.time", lambda: value[0])
    monkeypatch.setattr("webuse.pipelines.dedupe.time", lambda: value[0])
    return value


def test_windows_calendar_duration_and_dst():
    def stamp(value):
        return datetime.fromisoformat(value).timestamp()

    day = Window(DedupeConfig(within="day", timezone="Asia/Taipei"))
    assert day.key(stamp("2026-12-02T15:59:59+00:00")) != day.key(
        stamp("2026-12-02T16:00:00+00:00")
    )
    hour = Window(DedupeConfig(within="hour", timezone="America/New_York"))
    assert hour.key(stamp("2026-11-01T01:30:00-04:00")) != hour.key(
        stamp("2026-11-01T01:30:00-05:00")
    )
    rolling = Window(DedupeConfig(within="24h"))
    assert rolling.active(1, 86400)
    assert not rolling.active(1, 86401)
    assert Window(DedupeConfig()).key(0) != Window(DedupeConfig()).key(0)


@pytest.mark.parametrize("within", ["forever", "0h", "-1h", "1.5h", "", "days"])
def test_invalid_windows(within):
    with pytest.raises(ValidationError):
        DedupeConfig(within=within)


@pytest.mark.parametrize("asynchronous", [False, True])
@pytest.mark.parametrize(
    "within,elapsed", [("day", 43200), ("hour", 3600), ("1h", 3600), ("24h", 86400)]
)
def test_requests_persist_until_window_expires(
    tmp_path, monkeypatch, clock, asynchronous, within, elapsed
):
    monkeypatch.chdir(tmp_path)
    client = (AsyncClient if asynchronous else Client)()
    opts = dict(client=client, dedupe={"within": within})
    assert execute(asynchronous, **opts).stats.fetched == 1
    clock[0] += elapsed - 1
    assert execute(asynchronous, **opts).stats.skipped_duplicates == 1
    clock[0] += 1
    assert execute(asynchronous, **opts).stats.fetched == 1
    with sqlite3.connect(tmp_path / ".webuse/state/request.sqlite") as db:
        assert [row[1] for row in db.execute("PRAGMA table_info(requests)")] == [
            "namespace",
            "hash",
            "request",
            "window",
            "status",
            "fetched_at",
            "run_id",
        ]
        row = db.execute("SELECT request, status FROM requests LIMIT 1").fetchone()
        assert json.loads(row[0])["url"] == "https://example.com/"
        assert row[1] == "succeeded"


@pytest.mark.parametrize("asynchronous", [False, True])
def test_default_is_sqlite_run_and_false_creates_no_database(
    tmp_path, monkeypatch, asynchronous
):
    monkeypatch.chdir(tmp_path)
    client = (AsyncClient if asynchronous else Client)()
    execute(asynchronous, client=client, dedupe=False)
    assert not (tmp_path / ".webuse/state").exists()
    for _ in range(2):
        result = execute(asynchronous, ["https://example.com"] * 4, client=client)
        assert result.stats.fetched == 1
        assert result.stats.skipped_duplicates == 3
    with sqlite3.connect(tmp_path / ".webuse/state/request.sqlite") as db:
        assert (
            db.execute("SELECT count(DISTINCT window) FROM requests").fetchone()[0] == 2
        )


@pytest.mark.parametrize("asynchronous", [False, True])
def test_failed_request_and_parser_do_not_consume_window(
    tmp_path, monkeypatch, asynchronous
):
    monkeypatch.chdir(tmp_path)
    cls = AsyncClient if asynchronous else Client
    opts = {"dedupe": {"within": "day"}}
    result = execute(asynchronous, client=cls(fail=True), **opts)
    assert len(result.errors) == 1
    execute(asynchronous, client=cls(status=503), **opts)

    def broken(response):
        raise ValueError("parse failed")

    with pytest.raises(ValueError, match="parse failed"):
        execute(asynchronous, client=cls(), extract=broken, **opts)
    with sqlite3.connect(tmp_path / ".webuse/state/request.sqlite") as db:
        assert db.execute("SELECT status, fetched_at FROM requests").fetchone() == (
            "failed",
            None,
        )
    assert execute(asynchronous, client=cls(), **opts).stats.fetched == 1


@pytest.mark.parametrize("asynchronous", [False, True])
def test_post_payloads_and_defaults_in_records(tmp_path, monkeypatch, asynchronous):
    monkeypatch.chdir(tmp_path)
    client = (AsyncClient if asynchronous else Client)()
    requests = [
        CrawlRequest(
            url="https://example.com",
            method="POST",
            options=RequestOptions(json={"page": n}),
        )
        for n in (1, 2, 1)
    ]
    requests.append(
        CrawlRequest(
            url="https://example.com",
            method="POST",
            options=RequestOptions(data=b"\xff\x00"),
        )
    )
    result = execute(
        asynchronous,
        requests,
        client=client,
        request_defaults={"headers": {"X-Test": "yes"}},
    )
    assert result.stats.fetched == 3
    with sqlite3.connect(tmp_path / ".webuse/state/request.sqlite") as db:
        records = [
            json.loads(row[0]) for row in db.execute("SELECT request FROM requests")
        ]
    assert all(record["options"]["headers"] == {"X-Test": "yes"} for record in records)
    assert any(record["options"]["data"] == {"$bytes": "/wA="} for record in records)
    hasher = DefaultRequestHasher()
    a = CrawlRequest(
        url="https://example.com", options=RequestOptions(params={"page": 1})
    )
    b = a.model_copy(update={"options": RequestOptions(params={"page": 2})})
    assert hasher.hash(a) != hasher.hash(b)


@pytest.mark.parametrize("asynchronous", [False, True])
def test_item_ack_after_downstream_success_and_project_defaults(
    tmp_path, clock, asynchronous
):
    cls = AsyncSpider if asynchronous else Spider
    client = (AsyncClient if asynchronous else Client)()

    class Fail(ItemPipeline):
        def process_item(self, item):
            raise ValueError("writer failed")

    config = tmp_path / "webuse.yaml"
    config.write_text("name: test\n")
    items = [Item(), Item(value=2), Item(kind="other")]
    spider = cls(
        project_dir=tmp_path,
        name="registered",
        start_urls=["https://example.com"],
        parse=lambda _: items,
        pipelines=[{"type": "dedupe", "within": "1h"}, Fail()],
    )

    def run():
        result = spider.run(client=client)
        return asyncio.run(result) if asynchronous else result

    with pytest.raises(ValueError, match="writer failed"):
        run()
    with sqlite3.connect(tmp_path / ".webuse/state/item.sqlite") as db:
        assert db.execute("SELECT count(*) FROM items").fetchone()[0] == 0
    spider.pipelines = [
        {"type": "dedupe", "within": "1h"},
        {"type": "jsonl", "path": "items.jsonl"},
    ]
    assert len(run().items) == 2
    clock[0] += 3599
    assert run().items == []
    clock[0] += 1
    assert len(run().items) == 2
    with sqlite3.connect(tmp_path / ".webuse/state/item.sqlite") as db:
        assert [row[1] for row in db.execute("PRAGMA table_info(items)")] == [
            "kind",
            "id",
            "window",
            "fetched_at",
        ]
    with sqlite3.connect(tmp_path / ".webuse/state/request.sqlite") as db:
        assert db.execute("SELECT DISTINCT namespace FROM requests").fetchall() == [
            ("registered",)
        ]
    assert len((tmp_path / "items.jsonl").read_text().splitlines()) == 4


def test_namespaces_and_failed_retry_in_same_run(tmp_path):
    request = CrawlRequest(url="https://example.com/")
    config = {"path": str(tmp_path / "request.sqlite"), "within": "day"}
    store = SQLiteRequestSeen(RequestDedupeConfig(**config, namespace="one"))
    assert store.begin("hash", request)
    assert not store.begin("hash", request)
    store.finish("hash", False)
    assert store.begin("hash", request)
    store.finish("hash", True)
    store.close()
    store = SQLiteRequestSeen(RequestDedupeConfig(**config, namespace="two"))
    assert store.begin("hash", request)
    store.close()


def test_async_cancellation_releases_item_and_request(tmp_path):
    async def scenario():
        started = asyncio.Event()

        class Wait(ItemPipeline):
            async def process_item(self, item):
                started.set()
                await asyncio.Event().wait()

        spider = AsyncSpider(
            project_dir=tmp_path,
            start_urls=["https://example.com"],
            parse=lambda _: Item(),
            dedupe={"within": "day"},
            pipelines=[{"type": "dedupe", "within": "day"}, Wait()],
        )
        task = asyncio.create_task(spider.run(client=AsyncClient()))
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        spider.pipelines = [{"type": "dedupe", "within": "day"}]
        assert len((await spider.run(client=AsyncClient())).items) == 1

    asyncio.run(scenario())


@pytest.mark.parametrize("asynchronous", [False, True])
def test_empty_mapping_and_unserializable_options_disabled(
    tmp_path, monkeypatch, asynchronous
):
    monkeypatch.chdir(tmp_path)
    client = (AsyncClient if asynchronous else Client)()
    result = execute(
        asynchronous, ["https://example.com"] * 2, client=client, dedupe={}
    )
    assert result.stats.fetched == 1
    request = CrawlRequest(
        url="https://example.com", options=RequestOptions(data=object())
    )
    assert (
        execute(asynchronous, [request], client=client, dedupe=False).stats.fetched == 1
    )
    with pytest.raises(ValueError, match="Cannot persist"):
        execute(asynchronous, [request], client=client)


@pytest.mark.parametrize("asynchronous", [False, True])
def test_item_run_window_matches_request_and_concurrent_workers(tmp_path, asynchronous):
    spider = (AsyncSpider if asynchronous else Spider)(
        project_dir=tmp_path,
        start_urls=[f"https://example.com/{n}" for n in range(8)],
        parse=lambda _: Item(),
        pipelines=[{"type": "dedupe"}, {"type": "jsonl", "path": "items.jsonl"}],
    )
    client = (AsyncClient if asynchronous else Client)()
    for _ in range(2):
        result = spider.run(client=client)
        result = asyncio.run(result) if asynchronous else result
        assert len(result.items) == 1
    with sqlite3.connect(tmp_path / ".webuse/state/request.sqlite") as db:
        requests = {
            row[0] for row in db.execute("SELECT DISTINCT window FROM requests")
        }
    with sqlite3.connect(tmp_path / ".webuse/state/item.sqlite") as db:
        items = {row[0] for row in db.execute("SELECT DISTINCT window FROM items")}
    assert requests == items
    assert len(items) == 2


def test_recover_pending_after_interruption(tmp_path):
    config = RequestDedupeConfig(path=str(tmp_path / "request.sqlite"), within="day")
    first = SQLiteRequestSeen(config)
    request = CrawlRequest(url="https://example.com")
    assert first.begin("hash", request)
    first.db.close()  # Simulate interruption before acknowledgement/cleanup.
    second = SQLiteRequestSeen(config)
    assert second.begin("hash", request)
    second.finish("hash", True)
    second.close()


def test_invalid_timezone():
    with pytest.raises(ValidationError, match="IANA"):
        DedupeConfig(timezone="Nowhere/Invalid")


def test_async_duplicate_waits_for_failed_or_dropped_writer(tmp_path):
    from webuse import AsyncDedupePipeline, DropItem
    from webuse.pipelines.utils import _apipeline_lifecycle, _aprocess_items

    async def scenario():
        entered = asyncio.Event()
        release = asyncio.Event()
        writes = []

        class Writer(ItemPipeline):
            async def process_item(self, item):
                if item.value == 1:
                    entered.set()
                    await release.wait()
                    raise DropItem("rejected by downstream")
                writes.append(item.value)
                return item

        async def items(value):
            yield Item(value=value)

        async def emit(*args, **kwargs):
            pass

        pipelines = [AsyncDedupePipeline(base_dir=tmp_path), Writer()]

        async def process(value):
            return [
                item
                async for item in _aprocess_items(
                    items(value), pipelines, coerce_item=lambda item: item, emit=emit
                )
            ]

        async with _apipeline_lifecycle(pipelines):
            first = asyncio.create_task(process(1))
            await entered.wait()
            second = asyncio.create_task(process(2))
            await asyncio.sleep(0)
            assert not second.done()
            release.set()
            assert await first == []
            assert len(await second) == 1
            assert writes == [2]

    asyncio.run(scenario())


def test_migrate_default_databases_only(tmp_path, monkeypatch, clock):
    monkeypatch.chdir(tmp_path)
    legacy = tmp_path / "state"
    current = tmp_path / ".webuse/state"
    client = Client()
    spider = Spider(
        project_dir=tmp_path,
        start_urls=["https://example.com"],
        parse=lambda _: Item(),
        dedupe={"within": "1h", "path": "state/request.sqlite"},
        pipelines=[{"type": "dedupe", "within": "1h", "path": "state/item.sqlite"}],
    )
    assert len(spider.run(client=client).items) == 1
    assert spider.run(client=client).stats.skipped_duplicates == 1
    assert not current.exists()
    (legacy / "notes.txt").write_text("keep")
    spider.dedupe = {"within": "1h"}
    spider.pipelines = [{"type": "dedupe", "within": "1h"}]
    assert spider.run(client=client).stats.skipped_duplicates == 1
    spider.start_urls = ["https://example.com/other"]
    assert spider.run(client=client).items == []
    assert (current / "request.sqlite").is_file()
    assert (current / "item.sqlite").is_file()
    assert list(legacy.iterdir()) == [legacy / "notes.txt"]


def test_migration_keeps_current_state_and_unrelated_files(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    legacy = tmp_path / "state"
    legacy.mkdir()
    db = sqlite3.connect(legacy / "request.sqlite")
    db.execute("CREATE TABLE unrelated (id INTEGER)")
    db.close()
    client = Client()
    execute(False, client=client, dedupe={"within": "1h"})
    assert (legacy / "request.sqlite").is_file()
    execute(False, client=client, dedupe={"path": "state/request.sqlite"})
    assert (
        execute(False, client=client, dedupe={"within": "1h"}).stats.skipped_duplicates
        == 1
    )
    assert (legacy / "request.sqlite").is_file()


def test_migrate_standalone_database_after_writer_closes(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    legacy = tmp_path / "state/request.sqlite"
    store = SQLiteRequestSeen(RequestDedupeConfig(path=str(legacy)))
    store.db.execute("BEGIN IMMEDIATE")
    try:
        with pytest.raises(sqlite3.OperationalError, match="locked"):
            execute(False, client=Client())
        assert legacy.exists()
        assert not (tmp_path / ".webuse/state/request.sqlite").exists()
    finally:
        store.close()
    execute(False, client=Client())
    assert not legacy.exists()
