"""Move individual Webuse defaults on first use, leaving project files alone."""

import sqlite3
from contextlib import closing, suppress
from pathlib import Path

STATE_DIR = Path(".webuse/state")
REQUEST_DB = STATE_DIR / "request.sqlite"
ITEM_DB = STATE_DIR / "item.sqlite"


def _prepare_database(path: Path) -> bool:
    # Recover interrupted writes and flush WAL before moving the main file.
    table = "requests" if path.name == REQUEST_DB.name else "items"
    with closing(
        sqlite3.connect(f"{path.absolute().as_uri()}?mode=rw", uri=True, timeout=0)
    ) as db:
        db.execute("BEGIN EXCLUSIVE")
        if not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name IN (?, ?) "
            "AND sql LIKE '%fetched_at%' AND sql LIKE '%window%'",
            (table, f"rust_{table}"),
        ).fetchone():
            return False
        db.commit()
    if any(Path(f"{path}{suffix}").exists() for suffix in ("-wal", "-shm", "-journal")):
        raise RuntimeError(f"Close other crawls before migrating {path}")
    return True


def migrate_state_file(path: Path) -> Path:
    """Resolve a default under .webuse/state without replacing an existing file."""
    legacy = path.parents[2] / "state" / path.name
    if path.exists() or not legacy.is_file():
        return path
    if any(
        p.is_symlink()
        for p in (legacy.parent, legacy, path.parents[1], path.parent, path)
    ):
        raise ValueError(f"Cannot migrate state through a symbolic link: {legacy}")
    if path.suffix == ".sqlite" and not _prepare_database(legacy):
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    # A concurrent startup must never overwrite a database or checkpoint.
    path.hardlink_to(legacy)
    legacy.unlink()
    with suppress(OSError):
        legacy.parent.rmdir()  # Only succeeds if empty.
    return path
