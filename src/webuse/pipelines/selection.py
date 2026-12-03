"""Select pipeline inputs by model name without importing item classes."""

import inspect
from typing import Any

from pydantic import BaseModel

from ..exceptions import PipelineError
from .base import AsyncItemPipeline, ItemPipeline


def item_names(value: Any) -> frozenset[str]:
    if (
        not isinstance(value, list)
        or not value
        or any(
            not isinstance(name, str)
            or not all(part.isidentifier() for part in name.split("."))
            for name in value
        )
    ):
        raise PipelineError("Pipeline items must be a non-empty list of model names")
    return frozenset(value)


class SelectedPipeline(ItemPipeline):
    def __init__(self, pipeline: Any, names: frozenset[str]):
        self.pipeline = pipeline
        self.names = names

    def matches(self, item: BaseModel) -> bool:
        if not isinstance(item, BaseModel):
            raise PipelineError("Pipelines require pydantic BaseModel items")
        cls = type(item)
        return bool(self.names & {cls.__name__, f"{cls.__module__}.{cls.__qualname__}"})

    def open_spider(self) -> Any:
        return getattr(self.pipeline, "open_spider", lambda: None)()

    def process_item(self, item: BaseModel) -> Any:
        return self.pipeline.process_item(item) if self.matches(item) else item

    def close_spider(self) -> Any:
        return getattr(self.pipeline, "close_spider", lambda: None)()


async def _await_result(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


class AsyncSelectedPipeline(SelectedPipeline, AsyncItemPipeline):
    async def open_spider(self) -> None:
        await _await_result(super().open_spider())

    async def process_item(self, item: BaseModel) -> BaseModel | None:
        return await _await_result(super().process_item(item))

    async def close_spider(self) -> None:
        await _await_result(super().close_spider())
