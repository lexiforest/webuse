"""Accept (kind, id) once per window, acknowledging after the pipeline chain."""

import asyncio

from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from time import time

from ..dedupe import DedupeConfig, Window, connect
from ..exceptions import DropItem, PipelineError
from ..state_paths import ITEM_DB, migrate_state_file
from .base import AsyncItemPipeline, ItemPipeline

_receipts: ContextVar[list | None] = ContextVar("dedupe_receipts", default=None)


@contextmanager
def item_transaction():
    receipts = []
    token = _receipts.set(receipts)
    accepted = [False]
    try:
        yield accepted
        if accepted[0]:
            for pipeline, key in receipts:
                pipeline._commit(key)
    finally:
        for pipeline, key in receipts:
            pipeline._release(key)
        _receipts.reset(token)


class DedupePipeline(ItemPipeline):
    def __init__(self, *, within="run", path=None, timezone="UTC", base_dir=None):
        self.config = DedupeConfig(within=within, timezone=timezone)
        self._default_path = path is None
        self.path = ITEM_DB if path is None else Path(path).expanduser()
        if not self.path.is_absolute() and base_dir is not None:
            self.path = Path(base_dir) / self.path
        self.db = None
        self.pending = set()

    def open_spider(self):
        self.window = Window(self.config)
        if self._default_path:
            migrate_state_file(self.path)
        self.db = connect(self.path)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS items (kind TEXT NOT NULL, id TEXT NOT NULL, "
            "window TEXT NOT NULL, fetched_at REAL NOT NULL, PRIMARY KEY(kind, id, window))"
        )

    def _key(self, item):
        if self.db is None or _receipts.get() is None:
            raise PipelineError("DedupePipeline requires a Spider pipeline chain")
        kind, identity = getattr(item, "kind", None), getattr(item, "id", None)
        if (
            not isinstance(kind, str)
            or not kind
            or not isinstance(identity, (str, int))
            or isinstance(identity, bool)
            or identity == ""
        ):
            raise PipelineError(
                "DedupePipeline requires nonempty item.kind and a string/integer item.id"
            )
        return (kind, str(identity), self.window.key(time()))

    def process_item(self, item):
        key = self._key(item)
        now = time()
        row = self.db.execute(
            "SELECT fetched_at FROM items WHERE kind=? AND id=? AND window=?", key
        ).fetchone()
        if key in self.pending or (row and self.window.active(row[0], now)):
            raise DropItem("Duplicate item within " + self.config.within)
        self.pending.add(key)
        _receipts.get().append((self, key))
        return item

    def _release(self, key):
        self.pending.discard(key)

    def _commit(self, key):
        with self.db:
            self.db.execute(
                "INSERT INTO items VALUES (?, ?, ?, ?) "
                "ON CONFLICT(kind, id, window) DO UPDATE SET fetched_at=excluded.fetched_at",
                (*key, time()),
            )

    def close_spider(self):
        if self.db is not None:
            self.db.close()
            self.db = None
        self.pending.clear()


class AsyncDedupePipeline(DedupePipeline, AsyncItemPipeline):
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.waiters = {}

    async def process_item(self, item):
        while (key := self._key(item)) in self.pending:
            event = self.waiters.setdefault(key, asyncio.Event())
            await event.wait()
        return super().process_item(item)

    def _release(self, key):
        super()._release(key)
        event = self.waiters.pop(key, None)
        if event is not None:
            event.set()
