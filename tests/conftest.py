import sys
from pathlib import Path
import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"

if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))


@pytest.fixture(autouse=True)
def disable_product_telemetry(monkeypatch, tmp_path):
    monkeypatch.setenv("WEBUSE_CONFIG_PATH", str(tmp_path / "global-config.yaml"))
    monkeypatch.setenv("WEBUSE_TELEMETRY", "0")
