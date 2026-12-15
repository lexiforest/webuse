"""Shared time windows for request and item deduplication."""

import os
import re
import sqlite3
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, field_validator

from .state_paths import REQUEST_DB, migrate_state_file

run_id: ContextVar[str | None] = ContextVar("webuse_run_id", default=None)


class DedupeConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    within: str = "run"
    timezone: str = "UTC"

    @field_validator("within")
    @classmethod
    def validate_within(cls, value: str) -> str:
        if value in {"run", "hour", "day"}:
            return value
        if not re.fullmatch(r"[1-9][0-9]*[smhd]", value):
            raise ValueError(
                "within must be run, hour, day, or a duration such as 1h or 24h"
            )
        return value

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("timezone must be an IANA timezone name") from exc
        return value


class RequestDedupeConfig(DedupeConfig):
    path: str = REQUEST_DB.as_posix()
    namespace: str = "default"

    def resolve_path(self, base_dir: Path = Path(".")) -> Path:
        if "path" not in self.model_fields_set:
            return migrate_state_file(base_dir / REQUEST_DB)
        return base_dir / Path(self.path).expanduser()


class Window:
    def __init__(self, config: DedupeConfig):
        self.config = config
        self.run = run_id.get() or uuid4().hex
        self.zone = ZoneInfo(config.timezone)
        within = config.within
        self.seconds = (
            int(within[:-1]) * {"s": 1, "m": 60, "h": 3600, "d": 86400}[within[-1]]
            if within not in {"run", "hour", "day"}
            else None
        )

    def key(self, now: float) -> str:
        if self.config.within == "run":
            return f"run:{self.run}"
        if self.seconds is not None:
            return f"rolling:{self.seconds}"
        local = datetime.fromtimestamp(now, timezone.utc).astimezone(self.zone)
        stamp = (
            local.date().isoformat()
            if self.config.within == "day"
            else local.replace(minute=0, second=0, microsecond=0).isoformat()
        )
        return f"{self.config.within}:{self.config.timezone}:{stamp}"

    def active(self, fetched_at: float | None, now: float) -> bool:
        return fetched_at is not None and (
            self.seconds is None or now < fetched_at + self.seconds
        )


def connect(path: str | Path) -> sqlite3.Connection:
    path = Path(path).expanduser()
    path.parent.mkdir(parents=True, exist_ok=True)
    # Request records can contain private headers and bodies.
    descriptor = os.open(path, os.O_CREAT | os.O_WRONLY, 0o600)
    os.close(descriptor)
    connection = sqlite3.connect(path, timeout=10)
    connection.execute("PRAGMA journal_mode=WAL")
    return connection
