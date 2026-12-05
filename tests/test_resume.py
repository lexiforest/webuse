import asyncio
import json
import sqlite3

import pytest

from webuse import AsyncSpider, CrawlRequest, RequestOptions, Spider, acrawl, crawl
from webuse.dedupe import RequestDedupeConfig
from webuse.engine.state import DefaultRequestHasher, MemoryRequestQueue
from webuse.engine.window_state import SQLiteRequestSeen
from webuse.http import Response
from webuse.signals import SignalBus


class Client:
    def __init__(self):
        self.calls = []

    def request(self, method, url, **options):
        self.calls.append((method, url, options))
        return Response(url=url, status_code=200, content=b"<h1>ok</h1>")


class AsyncClient(Client):
    async def request(self, *args, **kwargs):
        await asyncio.sleep(0)
        return super().request(*args, **kwargs)


def execute(asynchronous, seeds, **kwargs):
    return (
        asyncio.run(acrawl(seeds, **kwargs)) if asynchronous else crawl(seeds, **kwargs)
    )


def statuses(path):
    with sqlite3.connect(path) as db:
        return {
            json.loads(record)["url"]: state
            for record, state in db.execute("SELECT request, status FROM requests")
        }


@pytest.mark.parametrize("asynchronous", [False, True])
def test_resume_queue_limit_followups_and_run_identity(tmp_path, asynchronous):
    path = tmp_path / "request.sqlite"
    client = (AsyncClient if asynchronous else Client)()
    root = "https://example.com/"
    children = [
        CrawlRequest(url=root + str(i), depth=1, meta={"index": i}) for i in range(3)
    ]
    signals = SignalBus()
    observed = []
    signals.connect(
        "request_before_downloader",
        lambda request: observed.append(statuses(path)[request.url]),
    )
    options = dict(
        client=client,
        dedupe={"path": str(path)},
        concurrency=1,
        max_depth=1,
        signals=signals,
    )

    def parse(response):
        return children if response.url == root else {"url": response.url}

    first = execute(asynchronous, [root], extract=parse, max_requests=1, **options)
    assert first.stats.fetched == 1
    assert statuses(path) == {
        root: "succeeded",
        **{child.url: "enqueued" for child in children},
    }
    with sqlite3.connect(path) as db:
        original_run = db.execute("SELECT run_id FROM crawl_runs").fetchone()[0]
    restored = []

    def parse_restored(response):
        restored.append(response.crawl_request)
        return {"url": response.url}

    second = execute(
        asynchronous,
        [root + "never-seed"],
        extract=parse_restored,
        resume=True,
        **options,
    )
    assert second.stats.fetched == 3
    assert [(r.depth, r.meta) for r in restored] == [
        (1, {"index": i}) for i in range(3)
    ]
    assert observed == ["in_flight"] * 4
    assert all(value == "succeeded" for value in statuses(path).values())
    assert execute(asynchronous, [root], resume=True, **options).stats.fetched == 0
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT DISTINCT run_id FROM requests").fetchall() == [
            (original_run,)
        ]
    # A normal run starts again with a new dedupe run window.
    assert execute(asynchronous, [root], **options).stats.fetched == 1


@pytest.mark.parametrize("asynchronous", [False, True])
def test_restore_interrupted_post_and_namespace(tmp_path, asynchronous):
    path = tmp_path / "request.sqlite"
    config = RequestDedupeConfig(path=str(path), namespace="books")
    store = SQLiteRequestSeen(config)
    requests = [
        CrawlRequest(
            url=f"https://example.com/{i}",
            method="POST",
            options=RequestOptions(data=b"\xff\x00", headers={"X-Test": "value"}),
            depth=2,
            parent_url="https://example.com/",
        )
        for i in range(2)
    ]
    hasher = DefaultRequestHasher()
    for request in requests:
        assert store.enqueue(hasher.hash(request), request)
    assert store.begin(hasher.hash(requests[0]), requests[0])
    store.close()
    foreign = SQLiteRequestSeen(config.model_copy(update={"namespace": "other"}))
    foreign.enqueue("other", CrawlRequest(url="https://other.example/"))
    foreign.close()
    client = (AsyncClient if asynchronous else Client)()
    result = execute(asynchronous, [], dedupe=config, client=client, resume=True)
    assert result.stats.fetched == 2
    assert [call[0] for call in client.calls] == ["POST", "POST"]
    assert all(call[2]["data"] == b"\xff\x00" for call in client.calls)
    assert statuses(path)["https://other.example/"] == "enqueued"


def test_async_cancel_preserves_claim_and_queue(tmp_path):
    async def scenario():
        path = tmp_path / "request.sqlite"
        started = asyncio.Event()

        class Blocking(AsyncClient):
            async def request(self, *args, **kwargs):
                started.set()
                await asyncio.Event().wait()

        urls = [f"https://example.com/{i}" for i in range(3)]
        task = asyncio.create_task(
            acrawl(urls, client=Blocking(), concurrency=1, dedupe={"path": str(path)})
        )
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert statuses(path) == dict(zip(urls, ["in_flight", "enqueued", "enqueued"]))
        result = await acrawl(
            [], client=AsyncClient(), resume=True, dedupe={"path": str(path)}
        )
        assert result.stats.fetched == 3

    asyncio.run(scenario())


@pytest.mark.parametrize("asynchronous", [False, True])
def test_resume_retains_item_dedupe_window(tmp_path, asynchronous):
    from pydantic import BaseModel

    class Item(BaseModel):
        kind: str = "book"
        id: str = "same"

    spider = (AsyncSpider if asynchronous else Spider)(
        project_dir=tmp_path,
        start_urls=[f"https://example.com/{i}" for i in range(2)],
        concurrency=1,
        parse=lambda _: Item(),
        pipelines=[{"type": "dedupe"}, {"type": "jsonl", "path": "items.jsonl"}],
    )
    client = (AsyncClient if asynchronous else Client)()

    def run(**options):
        value = spider.run(client=client, **options)
        return asyncio.run(value) if asynchronous else value

    assert len(run(max_requests=1).items) == 1
    assert len(run(resume=True).items) == 0
    assert len((tmp_path / "items.jsonl").read_text().splitlines()) == 1


@pytest.mark.parametrize("asynchronous", [False, True])
def test_resume_requires_checkpoint_and_sqlite(tmp_path, monkeypatch, asynchronous):
    monkeypatch.chdir(tmp_path)
    with pytest.raises(ValueError, match="checkpoint"):
        execute(
            asynchronous,
            [],
            client=(AsyncClient if asynchronous else Client)(),
            resume=True,
        )
    with pytest.raises(ValueError, match="SQLite"):
        execute(asynchronous, [], resume=True, dedupe=False)
    with pytest.raises(ValueError, match="SQLite"):
        execute(asynchronous, [], resume=True, request_queue=MemoryRequestQueue())
