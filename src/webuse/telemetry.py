"""Optional product events, separate from crawler execution metrics."""

import json
import os
import platform
import re
import sys
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlsplit

try:
    _schema = json.loads(Path(__file__).with_name("telemetry-schema.json").read_text())
except (OSError, ValueError):
    _schema = {"events": {}, "fields": {}}
_queue = []
_lock = threading.Lock()
_worker = None
_last_batch = []
_revision = ""


def _config_path():
    return Path(
        os.environ.get(
            "WEBUSE_TELEMETRY_CONFIG", Path.home() / ".webuse/telemetry.json"
        )
    )


def status():
    global _revision
    consent = None
    revision = ""
    try:
        config = json.loads(_config_path().read_text())
        value = config.get("enabled")
        if isinstance(value, bool):
            consent = value
            revision = str(config.get("revision") or "legacy")
    except (OSError, ValueError, AttributeError):
        pass
    endpoint = os.environ.get("WEBUSE_TELEMETRY_ENDPOINT", "")
    try:
        url = urlsplit(endpoint)
        if (
            url.scheme != "https"
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
        ):
            endpoint = ""
    except ValueError:
        endpoint = ""
    forced_off = os.environ.get("WEBUSE_TELEMETRY") == "0"
    with _lock:
        if revision != _revision or forced_off or consent is not True:
            _queue.clear()
            _last_batch.clear()
            _revision = revision
    return {
        "consent": consent,
        "forcedOff": forced_off,
        "endpoint": endpoint,
        "enabled": consent is True and not forced_off and bool(endpoint),
    }


def set_consent(enabled: bool):
    path = _config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", dir=path.parent, delete=False
        ) as file:
            temporary = Path(file.name)
            json.dump({"enabled": enabled, "revision": str(uuid.uuid4())}, file)
        temporary.replace(path)
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)
    if not enabled:
        with _lock:
            _queue.clear()
            _last_batch.clear()


def preview():
    current = status()
    with _lock:
        if not current["enabled"]:
            _queue.clear()
            _last_batch.clear()
        return {
            **current,
            "payload": {"schema_version": 1, "events": list(_queue)},
            "lastAttempt": {"schema_version": 1, "events": list(_last_batch)},
        }


def duration_bucket(seconds):
    return (
        "lt_1s"
        if seconds < 1
        else "1_10s"
        if seconds < 10
        else "10_60s"
        if seconds < 60
        else "1_5m"
        if seconds < 300
        else "gte_5m"
    )


def error_category(error):
    try:
        text = str(error).lower()
    except Exception:
        return "other"
    if any(value in text for value in ("eperm", "eacces", "permission denied")):
        return "permission_denied"
    if "timeout" in text or "timed out" in text:
        return "timeout"
    if "platform" in text and "unsupported" in text:
        return "unsupported_platform"
    if "no module named" in text or isinstance(error, ImportError):
        return "missing_dependency"
    return "other"


def record(event, properties):
    try:
        if (
            os.environ.get("WEBUSE_TELEMETRY_OWNER") == "node"
            or not status()["enabled"]
        ):
            return
        definition = _schema["events"].get(event)
        if definition is None or set(properties) != set(definition):
            return
        if any(
            properties[key] not in _schema["fields"][field]
            for key, field in definition.items()
        ):
            return
        app_version = version("webuse")
        machine = platform.machine().lower()
        item = {
            "event": event,
            "day": datetime.now(timezone.utc).date().isoformat(),
            "source": "python",
            "version": app_version
            if re.fullmatch(r"\d+\.\d+\.\d+", app_version)
            else "unknown",
            "os": sys.platform
            if sys.platform in ("darwin", "linux", "win32")
            else "other",
            "arch": "arm64"
            if machine in ("arm64", "aarch64")
            else "x64"
            if machine in ("x86_64", "amd64")
            else "other",
            "runtime_major": sys.version_info.major,
            "properties": dict(properties),
        }
        with _lock:
            _queue.append(item)
            del _queue[:-100]
    except Exception:
        pass  # Product commands must work even when telemetry is unavailable.


def flush():
    """Best effort, bounded HTTP; callers run this in a daemon thread."""
    from curl_cffi import requests

    for _ in range(5):
        current = status()
        revision = _revision
        with _lock:
            if not current["enabled"]:
                _queue.clear()
                _last_batch.clear()
                return
            batch = _queue[:20]
            del _queue[:20]
            if batch:
                _last_batch[:] = batch
        if not batch:
            return
        for attempt in range(2):
            if (
                not status()["enabled"]
                or _revision != revision
                or status()["endpoint"] != current["endpoint"]
            ):
                return
            try:
                response = requests.post(
                    current["endpoint"],
                    json={"schema_version": 1, "events": batch},
                    timeout=0.4,
                    allow_redirects=False,
                    stream=True,
                )
                try:
                    retry = response.status_code == 429 or response.status_code >= 500
                finally:
                    response.close()
                if not retry:
                    break
            except Exception:
                pass
            if attempt == 0:
                time.sleep(0.1)


def finish():
    """Allow at most one second for CLI delivery, without delaying product work."""
    global _worker
    try:
        with _lock:
            if not _queue or (_worker and _worker.is_alive()):
                return

            def send():
                try:
                    flush()
                except Exception:
                    pass

            _worker = threading.Thread(target=send, daemon=True)
            _worker.start()
        _worker.join(timeout=1)
    except Exception:
        pass
