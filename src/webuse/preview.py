"""Best-effort, bounded item previews for an orchestrated execution."""

import json
import os
import threading
from contextlib import contextmanager
from uuid import uuid4

from curl_cffi import requests
from pydantic import BaseModel

from .signals import SignalBus

MAX_SAMPLES = 100
MAX_BYTES = 1024 * 1024
MAX_ITEM_BYTES = 64 * 1024
BATCH_SIZE = 10


class PreviewReporter:
    def __init__(self, url: str, token: str):
        self.url = url
        self.token = token
        self.pending = []
        self.count = 0
        self.bytes = 0
        self.lock = threading.Lock()
        self.stopped = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True)

    def capture(self, item, spider: str):
        try:
            with self.lock:
                if self.count >= MAX_SAMPLES or len(self.pending) >= BATCH_SIZE:
                    return
                value = (
                    item.model_dump(mode="json")
                    if isinstance(item, BaseModel)
                    else item
                )
                if not isinstance(value, dict):
                    return
                encoded = json.dumps(value, ensure_ascii=False, allow_nan=False)
                size = len(encoded.encode())
                if size > MAX_ITEM_BYTES or self.bytes + size > MAX_BYTES:
                    return
                # Keep an independent snapshot; later pipelines cannot mutate it.
                self.pending.append(
                    {"id": uuid4().hex, "spider": spider, "item": json.loads(encoded)}
                )
                self.count += 1
                self.bytes += size
        except Exception:
            pass  # Preview serialization must never affect the crawl.

    def flush(self, session):
        with self.lock:
            batch = list(self.pending)
        if not batch:
            return
        try:
            response = session.post(
                self.url,
                headers={
                    "Authorization": f"Bearer {self.token}",
                    "Content-Type": "application/json",
                },
                data=json.dumps({"samples": batch}, ensure_ascii=False).encode(),
                timeout=2,
                allow_redirects=False,
            )
            if response.status_code != 200:
                return
            full = response.json().get("full", False)
            with self.lock:
                del self.pending[: len(batch)]
                if full:
                    self.count = MAX_SAMPLES
        except Exception:
            pass  # Retry the same sample IDs at the next bounded interval.

    def _run(self):
        interval = 1
        try:
            with requests.Session() as session:
                while not self.stopped.wait(interval):
                    self.flush(session)
                    interval = min(interval * 2, 16)
                self.flush(session)
        except Exception:
            pass  # Transport setup is also best effort.

    def __enter__(self):
        try:
            self.thread.start()
        except RuntimeError:
            self.count = MAX_SAMPLES
        return self

    def __exit__(self, *_):
        self.stopped.set()
        if self.thread.ident is not None:
            self.thread.join(timeout=5)

    @contextmanager
    def attach(self, spider, name):
        original = spider.signals
        signals = original or SignalBus()
        spider.signals = signals

        def sample(item, **_):
            self.capture(item, name)

        signals.connect("item_processed", sample)
        try:
            yield
        finally:
            signals.disconnect("item_processed", sample)
            spider.signals = original


@contextmanager
def execution_preview():
    url = os.environ.get("WEBUSE_PREVIEW_URL")
    token = os.environ.get("WEBUSE_PREVIEW_TOKEN")
    if not url or not token:
        yield None
    else:
        with PreviewReporter(url, token) as reporter:
            yield reporter
