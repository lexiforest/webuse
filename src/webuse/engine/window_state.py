"""SQLite request history with execution-local in-flight suppression."""

from time import time

from ..dedupe import RequestDedupeConfig, Window, connect
from .request_record import request_json


class SQLiteRequestSeen:
    def __init__(self, config: RequestDedupeConfig):
        self.config = config
        self.window = Window(config)
        self.db = connect(config.path)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS requests ("
            "namespace TEXT NOT NULL, hash TEXT NOT NULL, request JSON NOT NULL, "
            "window TEXT NOT NULL, status TEXT NOT NULL, fetched_at REAL, "
            "PRIMARY KEY (namespace, hash, window))"
        )
        self.pending = {}
        self.excluded = set()

    def contains(self, request_hash):
        if request_hash in self.pending or request_hash in self.excluded:
            return True
        now = time()
        row = self.db.execute(
            "SELECT status, fetched_at FROM requests "
            "WHERE namespace=? AND hash=? AND window=?",
            (self.config.namespace, request_hash, self.window.key(now)),
        ).fetchone()
        return bool(row and row[0] == "succeeded" and self.window.active(row[1], now))

    def add(self, request_hash):
        if self.contains(request_hash):
            return False
        self.excluded.add(request_hash)
        return True

    def begin(self, request_hash, request):
        if self.contains(request_hash):
            return False
        window, record = self.window.key(time()), request_json(request)
        with self.db:
            self.db.execute(
                "INSERT INTO requests VALUES (?, ?, ?, ?, 'pending', NULL) "
                "ON CONFLICT(namespace, hash, window) DO UPDATE SET "
                "request=excluded.request, status='pending', fetched_at=NULL",
                (self.config.namespace, request_hash, record, window),
            )
        self.pending[request_hash] = (window, record)
        return True

    def finish(self, request_hash, success):
        pending = self.pending.pop(request_hash, None)
        if pending is None:
            return
        window, record = pending
        with self.db:
            self.db.execute(
                "INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(namespace, hash, window) DO UPDATE SET "
                "request=excluded.request, status=excluded.status, fetched_at=excluded.fetched_at "
                "WHERE excluded.status='succeeded' OR requests.status!='succeeded'",
                (
                    self.config.namespace,
                    request_hash,
                    record,
                    window,
                    "succeeded" if success else "failed",
                    time() if success else None,
                ),
            )

    def close(self):
        try:
            for key in list(self.pending):
                self.finish(key, False)
        finally:
            self.db.close()

    def __len__(self):
        return self.db.execute(
            "SELECT count(*) FROM requests WHERE namespace=?",
            (self.config.namespace,),
        ).fetchone()[0]


def request_state(dedupe, custom=None):
    if custom is not None:
        if isinstance(dedupe, (dict, RequestDedupeConfig)):
            raise ValueError("Window dedupe cannot be combined with request_seen")
        return custom, None
    if dedupe is False:
        return None, None
    config = RequestDedupeConfig.model_validate({} if dedupe is True else dedupe)
    store = SQLiteRequestSeen(config)
    return store, store


class AsyncSeenView:
    def __init__(self, store):
        self.store = store

    async def contains(self, key):
        return self.store.contains(key)

    async def size(self):
        return len(self.store)
