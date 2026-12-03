import asyncio
import json

import pytest
from pydantic import BaseModel, create_model

from crawl_helpers import AsyncFakeClient, FakeClient
from webuse import AsyncSpider, PipelineError, Spider
from webuse.pipelines import ItemPipeline, create_pipeline
from webuse.pipelines.utils import _apipeline_lifecycle, _pipeline_lifecycle
from webuse.signals import SignalBus


class QuestionItem(BaseModel):
    id: int


class AnswerItem(BaseModel):
    id: int


class OtherItem(BaseModel):
    id: int


def run(asynchronous, items, pipelines=None, **options):
    spider = (AsyncSpider if asynchronous else Spider)(
        start_urls=["https://example.com"],
        parse=lambda response: items,
        pipelines=pipelines,
        **options,
    )
    return (
        asyncio.run(spider.run(client=AsyncFakeClient()))
        if asynchronous
        else spider.run(client=FakeClient())
    )


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


@pytest.mark.parametrize("asynchronous", [False, True])
def test_yaml_outputs_split_items_without_dropping_or_duplicating(
    tmp_path, asynchronous
):
    config = tmp_path / "spider.yaml"
    config.write_text("""pipelines:
  - type: jsonl
    path: questions.jsonl
    items: [QuestionItem]
  - type: jsonl
    path: answers.jsonl
    items: [AnswerItem]
  - type: jsonl
    path: all.jsonl
""")
    started, dropped = [], []
    signals = SignalBus()
    signals.connect(
        "pipeline_started",
        lambda pipeline, item: started.append((type(pipeline).__name__, item.id)),
    )
    signals.connect("item_dropped", lambda **kwargs: dropped.append(kwargs))
    items = [QuestionItem(id=1), AnswerItem(id=2), OtherItem(id=3)]
    result = run(asynchronous, items, spider_config_path=config, signals=signals)
    assert result.items == items
    assert rows(tmp_path / "questions.jsonl") == [{"id": 1}]
    assert rows(tmp_path / "answers.jsonl") == [{"id": 2}]
    assert rows(tmp_path / "all.jsonl") == [{"id": 1}, {"id": 2}, {"id": 3}]
    assert dropped == []
    pipeline_name = "AsyncJsonlPipeline" if asynchronous else "JsonlPipeline"
    assert started == [(pipeline_name, id) for id in [1, 1, 2, 2, 3]]


@pytest.mark.parametrize("asynchronous", [False, True])
def test_qualified_names_disambiguate_and_short_names_match_exact_classes(
    tmp_path, asynchronous
):
    duplicate = create_model("QuestionItem", __module__="other_items", id=(int, ...))

    class SpecialQuestion(QuestionItem):
        pass

    items = [QuestionItem(id=1), duplicate(id=2), SpecialQuestion(id=3)]
    result = run(
        asynchronous,
        items,
        [
            {
                "type": "jsonl",
                "path": tmp_path / "short.jsonl",
                "items": ["QuestionItem"],
            },
            {
                "type": "jsonl",
                "path": tmp_path / "qualified.jsonl",
                "items": [f"{QuestionItem.__module__}.QuestionItem"],
            },
        ],
    )
    assert result.items == items
    assert rows(tmp_path / "short.jsonl") == [{"id": 1}, {"id": 2}]
    assert rows(tmp_path / "qualified.jsonl") == [{"id": 1}]


class RetypePipeline(ItemPipeline):
    def process_item(self, item):
        return AnswerItem(id=item.id)


class DropPipeline(ItemPipeline):
    def process_item(self, item):
        return None


@pytest.mark.parametrize("asynchronous", [False, True])
def test_custom_selection_uses_current_type_and_preserves_drop_semantics(
    tmp_path, asynchronous
):
    result = run(
        asynchronous,
        [QuestionItem(id=1), AnswerItem(id=2), OtherItem(id=3)],
        [
            {"class": f"{__name__}.RetypePipeline", "items": ["QuestionItem"]},
            {"class": f"{__name__}.DropPipeline", "items": ["OtherItem"]},
            {
                "type": "jsonl",
                "path": tmp_path / "answers.jsonl",
                "items": ["AnswerItem"],
            },
        ],
    )
    assert result.items == [AnswerItem(id=1), AnswerItem(id=2)]
    assert rows(tmp_path / "answers.jsonl") == [{"id": 1}, {"id": 2}]


@pytest.mark.parametrize("asynchronous", [False, True])
def test_selected_pipeline_direct_lifecycle_and_reopen(tmp_path, asynchronous):
    pipeline = create_pipeline(
        {
            "type": "jsonl",
            "path": tmp_path / "selected.jsonl",
            "items": ["QuestionItem", "AnswerItem"],
        },
        asynchronous=asynchronous,
    )
    question, other = QuestionItem(id=1), OtherItem(id=2)

    async def arun():
        async with _apipeline_lifecycle([pipeline]):
            assert await pipeline.process_item(question) is question
            assert await pipeline.process_item(other) is other

    for _ in range(2):
        if asynchronous:
            asyncio.run(arun())
        else:
            with _pipeline_lifecycle([pipeline]):
                assert pipeline.process_item(question) is question
                assert pipeline.process_item(other) is other
        assert pipeline.pipeline._file is None
    assert rows(tmp_path / "selected.jsonl") == [{"id": 1}, {"id": 1}]


@pytest.mark.parametrize(
    "selection",
    [
        None,
        [],
        "QuestionItem",
        {},
        [1],
        [""],
        [" QuestionItem"],
        ["items..QuestionItem"],
        ["items.*"],
    ],
)
def test_invalid_item_selection_is_rejected_before_opening(tmp_path, selection):
    with pytest.raises(PipelineError, match="non-empty list of model names"):
        create_pipeline(
            {"type": "jsonl", "path": tmp_path / "never.jsonl", "items": selection}
        )
    assert not (tmp_path / "never.jsonl").exists()
