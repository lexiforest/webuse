import os
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from .exceptions import ConfigError


USER_CONFIG_PATH = Path("~/.webuse/config.yaml")


def load_config_file(path: str | Path) -> dict[str, Any]:
    config_path = Path(path)
    if not config_path.exists():
        raise ConfigError(f"Config file not found: {config_path}")
    if config_path.suffix == ".toml":
        import tomllib

        value = tomllib.loads(config_path.read_text(encoding="utf-8"))
    elif config_path.suffix in {".yaml", ".yml"}:
        import yaml

        value = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    else:
        raise ConfigError(f"Unsupported config format: {config_path.suffix}")
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ConfigError(f"Config file must contain a mapping: {config_path}")
    return value


def user_config_path() -> Path:
    return Path(os.environ.get("WEBUSE_CONFIG_PATH") or USER_CONFIG_PATH).expanduser()


def write_user_config(config: dict[str, Any], path: Path | None = None) -> None:
    import yaml

    path = path or user_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as file:
            temporary = Path(file.name)
            yaml.safe_dump(config, file, sort_keys=False, allow_unicode=True)
        temporary.replace(path)
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)


def read_user_config(path: Path | None = None) -> dict[str, Any]:
    return _read_yaml(path or user_config_path())


def _read_yaml(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return load_config_file(path)


def _deep_merge(base: dict[str, Any], override: Mapping[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for key, value in override.items():
        if isinstance(value, Mapping) and isinstance(merged.get(key), Mapping):
            merged[key] = _deep_merge(dict(merged[key]), value)
        else:
            merged[key] = value
    return merged


def _env_first(*names: str) -> str | None:
    for name in names:
        value = os.environ.get(name)
        if value:
            return value
    return None


def env_config() -> dict[str, Any]:
    llm = {
        key: value
        for key, value in {
            "api_key": _env_first("WEBUSE_LLM_API_KEY", "OPENAI_API_KEY"),
            "base_url": _env_first("WEBUSE_LLM_BASE_URL", "OPENAI_BASE_URL"),
            "model": _env_first("WEBUSE_LLM_MODEL", "OPENAI_MODEL"),
            "provider": _env_first("WEBUSE_LLM_PROVIDER", "OPENAI_PROVIDER"),
        }.items()
        if value is not None
    }
    config: dict[str, Any] = {}
    if llm:
        config["llm"] = llm
    return config


def load_webuse_config(*, user_path: Path | None = None) -> dict[str, Any]:
    return _deep_merge(read_user_config(user_path), env_config())


__all__ = [
    "USER_CONFIG_PATH",
    "env_config",
    "load_config_file",
    "load_webuse_config",
    "read_user_config",
    "user_config_path",
]
