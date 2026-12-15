"""Command progress alongside request checkpoints, also read by the orchestrator."""

import hashlib
import json
import os
import sqlite3
from contextlib import closing
from copy import deepcopy
from pathlib import Path
from ..execution import execution_id
from ..state_paths import REQUEST_DB, STATE_DIR, migrate_state_file


def update_checkpoint_paths(value: dict, project_dir: Path) -> None:
    legacy = project_dir / "state" / REQUEST_DB.name
    current = project_dir / REQUEST_DB
    if legacy.exists() or not current.is_file():
        return
    for entry in (value, *value["checkpoints"].values()):
        if entry.get("path") == str(legacy):
            entry["path"] = str(current)


class ExecutionCheckpoint:
    def __init__(self, project_dir: Path, names: list[str], *, resume: bool):
        value = os.environ.get("WEBUSE_CHECKPOINT_PATH")
        key = hashlib.sha256(json.dumps(names).encode()).hexdigest()[:16]
        self.project_dir = project_dir
        self.path = (
            Path(value)
            if value
            else migrate_state_file(project_dir / STATE_DIR / f"crawl-{key}.json")
        )
        self.expected = None
        self.value = {
            "spiders": names,
            "execution_id": execution_id(),
            "completed": [],
            "ready": False,
            "failed": False,
            "checkpoints": {},
        }
        if resume and (value or self.path.exists()):
            self.value = json.loads(self.path.read_text())
            if self.value["spiders"] != names:
                raise ValueError(
                    "Restore the original registered spiders before resuming"
                )
            self.expected = deepcopy(self.value)
        elif not resume:
            self.write()

    def write(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.value))
        temporary.replace(self.path)

    def completed(self, name):
        return name in self.value["completed"]

    def should_resume(self, name, resume):
        return resume and (
            self.expected is None or name in self.expected["checkpoints"]
        )

    def ready(self, name, **state):
        # The spider opens (and may migrate) its database after we load the manifest.
        if self.expected and state.get("path") == str(self.project_dir / REQUEST_DB):
            update_checkpoint_paths(self.expected, self.project_dir)
            update_checkpoint_paths(self.value, self.project_dir)
        previous = self.expected["checkpoints"].get(name) if self.expected else None
        if previous:
            for key in ("run_id", "path", "namespace"):
                if previous.get(key) != state.get(key):
                    raise ValueError(
                        "The execution checkpoint was replaced; cannot resume this execution"
                    )
        self.value["checkpoints"][name] = state
        self.value.update(state, current=name, ready=True)
        self.write()

    def finish(self, name, *, failed):
        unfinished = False
        state = self.value["checkpoints"].get(name)
        if state:
            with closing(sqlite3.connect(state["path"])) as db:
                statuses = {
                    row[0]
                    for row in db.execute(
                        "SELECT DISTINCT status FROM requests WHERE namespace=? AND run_id=?",
                        (state["namespace"], state["run_id"]),
                    )
                }
            unfinished = bool(statuses & {"pending", "enqueued", "in_flight"})
        if not unfinished:
            self.value["completed"].append(name)
            self.value["failed"] = self.value["failed"] or failed
        self.value["ready"] = False
        self.write()
