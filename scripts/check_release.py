"""Check the Webuse release version across packages and print it for CI."""

import json
import os
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read_toml(path):
    return tomllib.loads((ROOT / path).read_text())


def read_json(path):
    return json.loads((ROOT / path).read_text())


def main():
    version = read_toml("pyproject.toml")["project"]["version"]

    def check(path, actual):
        if actual != version:
            raise SystemExit(f"{path}: expected Webuse {version}, found {actual!r}")

    init = "src/webuse/__init__.py"
    match = re.search(r'^__version__ = "([^"]+)"', (ROOT / init).read_text(), re.M)
    check(init, match and match[1])
    check(
        "crates/webuse/Cargo.toml",
        read_toml("crates/webuse/Cargo.toml")["package"]["version"],
    )
    for path in ("uv.lock", "Cargo.lock"):
        packages = read_toml(path)["package"]
        check(
            path, next((p["version"] for p in packages if p["name"] == "webuse"), None)
        )

    for path in (
        "package.json",
        "ui/package.json",
        "ui/shared/package.json",
        "docs/package.json",
    ):
        check(path, read_json(path)["version"])
    for path in ("ui/package-lock.json", "docs/package-lock.json"):
        lock = read_json(path)
        check(path, lock["version"])
        check(path, lock["packages"][""]["version"])

    if os.getenv("GITHUB_REF_TYPE") == "tag":
        tag = os.environ["GITHUB_REF_NAME"]
        if tag != f"v{version}":
            raise SystemExit(f"Tag {tag!r} must match package version v{version}")
    print(version)


if __name__ == "__main__":
    main()
