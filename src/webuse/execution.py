"""Execution identity shared by file destinations and the CLI."""

import os
import re
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from uuid import uuid4

_execution_id: ContextVar[str | None] = ContextVar("webuse_execution_id", default=None)


def execution_id(fallback: str | None = None) -> str:
    value = (
        _execution_id.get()
        or os.environ.get("WEBUSE_EXECUTION_ID")
        or fallback
        or uuid4().hex
    )
    if not re.fullmatch(r"[A-Za-z0-9_-]+", value):
        raise ValueError("Invalid execution ID")
    return value


@contextmanager
def execution_context(value: str):
    token = _execution_id.set(value)
    try:
        execution_id()  # Validate before using the identity in a path.
        yield
    finally:
        _execution_id.reset(token)


def output_path(path: str | Path) -> Path:
    value = str(path)
    if "{execution_id}" in value:
        value = value.replace("{execution_id}", execution_id())
    return Path(value)
