"""Create pipeline instances from configuration and Python objects."""

import importlib
import sys
from pathlib import Path
from typing import Any

from ..exceptions import PipelineError
from .dedupe import AsyncDedupePipeline, DedupePipeline
from .base import AsyncItemPipeline, ItemPipeline
from .selection import AsyncSelectedPipeline, SelectedPipeline, item_names
from .builtin import (
    AsyncAssetDownloadPipeline,
    AsyncCsvPipeline,
    AsyncJsonlPipeline,
    AsyncSQLitePipeline,
    AsyncWebhookPipeline,
    AssetDownloadPipeline,
    CsvPipeline,
    JsonlPipeline,
    SQLitePipeline,
    WebhookPipeline,
)


_BUILTIN_PIPELINES = {
    "dedupe": DedupePipeline,
    "assets": AssetDownloadPipeline,
    "jsonl": JsonlPipeline,
    "csv": CsvPipeline,
    "sqlite": SQLitePipeline,
    "webhook": WebhookPipeline,
}

_ASYNC_BUILTIN_PIPELINES = {
    "dedupe": AsyncDedupePipeline,
    "assets": AsyncAssetDownloadPipeline,
    "jsonl": AsyncJsonlPipeline,
    "csv": AsyncCsvPipeline,
    "sqlite": AsyncSQLitePipeline,
    "webhook": AsyncWebhookPipeline,
}


def _import_object(path: str, *, base_dir: str | Path | None = None) -> Any:
    module_name, _, object_name = path.rpartition(".")
    if not module_name or not object_name:
        raise PipelineError(f"ItemPipeline import path must be module.Object: {path!r}")
    inserted = False
    if base_dir is not None:
        search_path = str(Path(base_dir))
        if search_path not in sys.path:
            sys.path.insert(0, search_path)
            inserted = True
    try:
        try:
            module = importlib.import_module(module_name)
            return getattr(module, object_name)
        except (AttributeError, ModuleNotFoundError) as exc:
            raise PipelineError(f"Cannot import pipeline object: {path!r}") from exc
    finally:
        if inserted:
            sys.path.remove(search_path)


def create_pipeline(
    spec: Any, *, base_dir: str | Path | None = None, asynchronous: bool = False
) -> ItemPipeline | AsyncItemPipeline:
    builtins = _ASYNC_BUILTIN_PIPELINES if asynchronous else _BUILTIN_PIPELINES
    if isinstance(spec, (ItemPipeline, AsyncItemPipeline)):
        return spec
    if isinstance(spec, str):
        key = spec.lower()
        if key in builtins:
            return builtins[key](base_dir=base_dir)
        target = _import_object(spec, base_dir=base_dir)
        return target() if isinstance(target, type) else target
    if isinstance(spec, type):
        return spec()
    if isinstance(spec, dict):
        options = dict(spec)
        if "items" in options:
            names = item_names(options.pop("items"))
            pipeline = create_pipeline(
                options, base_dir=base_dir, asynchronous=asynchronous
            )
            wrapper = (
                AsyncSelectedPipeline
                if asynchronous or isinstance(pipeline, AsyncItemPipeline)
                else SelectedPipeline
            )
            return wrapper(pipeline, names)
        pipeline_type = options.pop("type", None)
        pipeline_class = options.pop("class", None)
        if pipeline_type:
            if base_dir is not None and "base_dir" not in options:
                options["base_dir"] = base_dir
            key = str(pipeline_type).lower()
            if key not in builtins:
                raise PipelineError(f"Unknown builtin pipeline type: {pipeline_type!r}")
            return builtins[key](**options)
        if pipeline_class:
            target = _import_object(str(pipeline_class), base_dir=base_dir)
            return target(**options) if isinstance(target, type) else target
    if hasattr(spec, "process_item"):
        return spec
    raise PipelineError(f"Unsupported pipeline spec: {spec!r}")


def create_pipelines(
    specs: Any, *, base_dir: str | Path | None = None, asynchronous: bool = False
) -> list[ItemPipeline | AsyncItemPipeline]:
    if specs is None:
        return []
    if isinstance(specs, (str, dict, ItemPipeline, AsyncItemPipeline)) or hasattr(
        specs, "process_item"
    ):
        specs = [specs]
    return [
        create_pipeline(spec, base_dir=base_dir, asynchronous=asynchronous)
        for spec in specs
    ]


__all__ = ["create_pipeline", "create_pipelines"]
