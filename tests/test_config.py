from pathlib import Path

import pytest

from webuse.config import (
    load_webuse_config,
    read_user_config,
    user_config_path,
    write_user_config,
)
from webuse.exceptions import ConfigError


def test_global_file_and_environment(monkeypatch):
    path = user_config_path()
    path.write_text("llm:\n  model: file-model\n  api_key: file-key\n")
    monkeypatch.setenv("WEBUSE_LLM_MODEL", "env-model")
    assert load_webuse_config()["llm"]["model"] == "env-model"
    assert read_user_config()["llm"]["model"] == "file-model"
    assert load_webuse_config()["llm"]["api_key"] == "file-key"


def test_missing_config_read_does_not_create_file():
    path = user_config_path()
    assert read_user_config() == {}
    assert not path.exists()


def test_config_write_preserves_values_and_private_permissions():
    config = {"llm": {"model": "file-model"}, "telemetry": {"enabled": False}}
    write_user_config(config)
    assert read_user_config() == config
    assert user_config_path().stat().st_mode & 0o777 == 0o600


def test_invalid_global_config_is_not_overwritten():
    path = user_config_path()
    path.write_text("- not a mapping\n")
    with pytest.raises(ConfigError):
        read_user_config()
    assert path.read_text() == "- not a mapping\n"


def test_default_global_path(monkeypatch, tmp_path):
    monkeypatch.delenv("WEBUSE_CONFIG_PATH")
    monkeypatch.setenv("HOME", str(tmp_path))
    assert user_config_path() == Path.home() / ".webuse/config.yaml"


def test_explicit_global_path(tmp_path):
    path = tmp_path / "explicit.yaml"
    path.write_text("llm: {model: explicit-model}\n")
    assert load_webuse_config(user_path=path)["llm"]["model"] == "explicit-model"
