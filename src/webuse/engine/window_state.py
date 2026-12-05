"""Durable request lifecycle and the latest crawl checkpoint per namespace."""

from time import time

from ..dedupe import RequestDedupeConfig, Window, connect
from .request_record import request_from_json, request_json


class SQLiteRequestSeen:
    def __init__(self, config: RequestDedupeConfig, *, resume=False):
        self.config = config
        self.window = Window(config)
        self.db = connect(config.path)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS requests ("
            "namespace TEXT NOT NULL, hash TEXT NOT NULL, request JSON NOT NULL, "
            "window TEXT NOT NULL, status TEXT NOT NULL, fetched_at REAL, run_id TEXT, "
            "PRIMARY KEY (namespace, hash, window))"
        )
        columns = {row[1] for row in self.db.execute("PRAGMA table_info(requests)")}
        if "run_id" not in columns:
            self.db.execute("ALTER TABLE requests ADD COLUMN run_id TEXT")
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS crawl_runs ("
            "namespace TEXT PRIMARY KEY, run_id TEXT NOT NULL, "
            "within TEXT NOT NULL, timezone TEXT NOT NULL)"
        )
        self.resuming = resume
        if resume:
            try:
                self.window.run = checkpoint_run(config, self.db)
            except Exception:
                self.db.close()
                raise
        else:
            with self.db:
                self.db.execute(
                    "INSERT OR REPLACE INTO crawl_runs VALUES (?, ?, ?, ?)",
                    (config.namespace, self.window.run, config.within, config.timezone),
                )
        self.pending = {}
        self.enqueued = {}
        self.excluded = set()

    def contains(self, request_hash):
        if request_hash in self.pending or request_hash in self.excluded:
            return True
        if (
            self.resuming
            and self.db.execute(
                "SELECT 1 FROM requests WHERE namespace=? AND hash=? AND run_id=? AND status='succeeded'",
                (self.config.namespace, request_hash, self.window.run),
            ).fetchone()
        ):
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

    def enqueue(self, request_hash, request):
        if self.contains(request_hash):
            return False
        if request_hash in self.enqueued:
            return True
        window, record = self.window.key(time()), request_json(request)
        with self.db:
            self.db.execute(
                "INSERT INTO requests VALUES (?, ?, ?, ?, 'enqueued', NULL, ?) "
                "ON CONFLICT(namespace, hash, window) DO UPDATE SET "
                "request=excluded.request, status='enqueued', fetched_at=NULL, run_id=excluded.run_id",
                (self.config.namespace, request_hash, record, window, self.window.run),
            )
        self.enqueued[request_hash] = (window, record)
        return True

    def restore(self):
        rows = self.db.execute(
            "SELECT hash, window, request FROM requests WHERE namespace=? AND run_id=? "
            "AND status IN ('pending', 'enqueued', 'in_flight') ORDER BY rowid",
            (self.config.namespace, self.window.run),
        ).fetchall()
        # Decode everything before changing state, so corrupt records fail clearly.
        requests = [request_from_json(row[2]) for row in rows]
        with self.db:
            self.db.execute(
                "UPDATE requests SET status='enqueued' WHERE namespace=? AND run_id=? "
                "AND status IN ('pending', 'in_flight')",
                (self.config.namespace, self.window.run),
            )
        self.enqueued.update({key: (window, record) for key, window, record in rows})
        return requests

    def begin(self, request_hash, request):
        if request_hash in self.pending or request_hash in self.excluded:
            return False
        queued = self.enqueued.pop(request_hash, None)
        if queued is None:
            if not self.enqueue(request_hash, request):
                return False
            queued = self.enqueued.pop(request_hash)
        window, record = queued
        with self.db:
            self.db.execute(
                "UPDATE requests SET status='in_flight' WHERE namespace=? AND hash=? AND window=?",
                (self.config.namespace, request_hash, window),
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
                "INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(namespace, hash, window) DO UPDATE SET "
                "request=excluded.request, status=excluded.status, fetched_at=excluded.fetched_at, run_id=excluded.run_id "
                "WHERE excluded.status='succeeded' OR requests.status!='succeeded'",
                (
                    self.config.namespace,
                    request_hash,
                    record,
                    window,
                    "succeeded" if success else "failed",
                    time() if success else None,
                    self.window.run,
                ),
            )

    def close(self):
        # Unacknowledged work remains recoverable after cancellation or shutdown.
        self.db.close()

    def __len__(self):
        return self.db.execute(
            "SELECT count(*) FROM requests WHERE namespace=?",
            (self.config.namespace,),
        ).fetchone()[0]


def checkpoint_run(config, db=None):
    owned = db is None
    db = db if db is not None else connect(config.path)
    try:
        if not db.execute(
            "SELECT 1 FROM sqlite_master WHERE name='crawl_runs'"
        ).fetchone():
            raise ValueError(
                "No crawl checkpoint exists; run a crawl before using --resume"
            )
        row = db.execute(
            "SELECT run_id, within, timezone FROM crawl_runs WHERE namespace=?",
            (config.namespace,),
        ).fetchone()
        if row is None:
            raise ValueError(f"No crawl checkpoint exists for {config.namespace!r}")
        if (config.within, config.timezone) != (row[1], row[2]):
            raise ValueError(
                "Resume requires the original request dedupe window and timezone"
            )
        return row[0]
    finally:
        if owned:
            db.close()


def request_state(dedupe, custom=None, *, resume=False):
    if resume and (custom is not None or dedupe is False):
        raise ValueError(
            "Resume requires SQLite request state; custom state and dedupe=False are unsupported"
        )
    if custom is not None:
        if isinstance(dedupe, (dict, RequestDedupeConfig)):
            raise ValueError("Window dedupe cannot be combined with request_seen")
        return custom, None
    if dedupe is False:
        return None, None
    config = RequestDedupeConfig.model_validate({} if dedupe is True else dedupe)
    store = SQLiteRequestSeen(config, resume=resume)
    return store, store


class AsyncSeenView:
    def __init__(self, store):
        self.store = store

    async def contains(self, key):
        return self.store.contains(key)

    async def size(self):
        return len(self.store)
