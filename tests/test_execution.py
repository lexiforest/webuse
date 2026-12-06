import asyncio
import csv
import json
import sqlite3

import pytest
from pydantic import BaseModel

from crawl_helpers import AsyncFakeClient, FakeClient
from webuse import AsyncSpider, Spider
from webuse.execution import execution_context, execution_id
from webuse.pipelines import create_pipelines


class Item(BaseModel):
    title: str


@pytest.mark.parametrize("asynchronous", [False, True])
@pytest.mark.parametrize("instances", [False, True])
def test_output_identity_across_pipelines_resume_and_new_runs(
    tmp_path, monkeypatch, asynchronous, instances
):
    monkeypatch.delenv("WEBUSE_EXECUTION_ID", raising=False)
    specs = [
        {"type": kind, "path": f"data/{{execution_id}}/items.{suffix}"}
        for kind, suffix in [("jsonl", "jsonl"), ("csv", "csv"), ("sqlite", "sqlite")]
    ]
    pipelines = (
        create_pipelines(specs, base_dir=tmp_path, asynchronous=asynchronous)
        if instances
        else specs
    )
    spider_class = AsyncSpider if asynchronous else Spider
    client = AsyncFakeClient() if asynchronous else FakeClient()

    def parse(response):
        yield Item(title=response.url)
        if response.url == "https://example.com/":
            yield response.follow("/page-1")

    spider = spider_class(
        project_dir=tmp_path,
        start_urls=["https://example.com/"],
        max_depth=1,
        parse=parse,
        pipelines=pipelines,
    )

    def run(**options):
        result = spider.run(client=client, **options)
        return asyncio.run(result) if asynchronous else result

    assert not run(max_requests=1).errors
    directories = list((tmp_path / "data").iterdir())
    assert len(directories) == 1
    directory = directories[0]
    assert {path.name for path in directory.iterdir()} == {
        "items.jsonl",
        "items.csv",
        "items.sqlite",
    }
    assert not run(resume=True).errors
    assert list((tmp_path / "data").iterdir()) == directories
    assert (
        len(
            [
                json.loads(line)
                for line in (directory / "items.jsonl").read_text().splitlines()
            ]
        )
        == 2
    )
    with (directory / "items.csv").open() as file:
        assert len(list(csv.DictReader(file))) == 2
    with sqlite3.connect(directory / "items.sqlite") as db:
        assert db.execute("SELECT COUNT(*) FROM items").fetchone()[0] == 2
    assert not run().errors
    assert len(list((tmp_path / "data").iterdir())) == 2
    assert execution_id("outside") == "outside", "Spider contexts must not leak"
    with execution_context("orchestrated"):
        assert not run().errors
    assert (tmp_path / "data/orchestrated/items.jsonl").is_file()


def test_concurrent_async_runs_keep_separate_output_contexts(tmp_path, monkeypatch):
    monkeypatch.delenv("WEBUSE_EXECUTION_ID", raising=False)

    async def run():
        async def parse(response):
            before = execution_id()
            await asyncio.sleep(0)
            assert execution_id() == before
            return Item(title=before)

        spiders = [
            AsyncSpider(
                project_dir=tmp_path,
                dedupe=False,
                start_urls=["https://example.com/"],
                parse=parse,
                pipelines=[
                    {"type": "jsonl", "path": "data/{execution_id}/items.jsonl"}
                ],
            )
            for _ in range(2)
        ]
        results = await asyncio.gather(
            *(spider.run(client=AsyncFakeClient()) for spider in spiders)
        )
        assert all(not result.errors for result in results)

    asyncio.run(run())
    paths = list((tmp_path / "data").glob("*/items.jsonl"))
    assert len(paths) == 2
    for path in paths:
        assert json.loads(path.read_text())["title"] == path.parent.name
    assert execution_id("outside") == "outside"
