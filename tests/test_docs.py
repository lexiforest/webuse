"""Guard public reference coverage and runnable documentation against drift."""

import argparse
import inspect
import json
import re
import subprocess
import sys
import tomllib
from pathlib import Path
from urllib.parse import urlsplit

import pytest

import webuse
from webuse import exceptions
from webuse.cli.app import build_parser
from webuse.models import (
    CrawlRequest,
    CrawlResult,
    CrawlStats,
    FollowRule,
    RequestOptions,
)
from webuse.pipelines.factory import _BUILTIN_PIPELINES


ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs/src/content/docs"


def read(path):
    return (DOCS / path).read_text(encoding="utf-8")


def test_cli_flags_have_reference_entries():
    parser = build_parser()
    commands = next(
        action.choices
        for action in parser._actions
        if isinstance(action, argparse._SubParsersAction)
    )
    # AGENTS.md requires YAML-only documentation while this legacy flag stays supported.
    excluded = {("gen", "--toml")}
    shared = read("cli/request-options.md")
    for name, command in commands.items():
        content = read(f"cli/{name}.md")
        if name in {"fetch", "websocket"}:
            content += shared
        for action in command._actions:
            for flag in action.option_strings:
                if (name, flag) not in excluded:
                    assert flag in content, f"Missing {name} {flag} reference"


def test_crawl_signature_and_defaults_are_documented():
    content = read("references/crawling.md")
    rows = [
        line.split("|")[1:-1] for line in content.splitlines() if line.startswith("| `")
    ]
    for function in (webuse.crawl, webuse.acrawl):
        for name, parameter in inspect.signature(function).parameters.items():
            assert name in content
            if parameter.default is inspect.Parameter.empty:
                continue
            row = next(row for row in rows if f"`{name}`" in row[0])
            documented = row[1].strip().strip('`"')
            assert documented == str(parameter.default), (
                name,
                documented,
                parameter.default,
            )


def test_models_pipelines_and_exceptions_have_reference_entries():
    models = read("references/models.md")
    for cls in (CrawlRequest, RequestOptions, FollowRule, CrawlResult, CrawlStats):
        for name in cls.model_fields:
            assert name in models, (cls.__name__, name)
    pipelines = read("references/pipelines.md")
    for name, cls in _BUILTIN_PIPELINES.items():
        assert f"`{name}`" in pipelines
        for field, parameter in inspect.signature(cls).parameters.items():
            if parameter.kind != parameter.VAR_KEYWORD:
                assert field in pipelines, (name, field)
    errors = read("references/errors.md")
    for name, cls in vars(exceptions).items():
        if isinstance(cls, type) and issubclass(cls, exceptions.WebuseError):
            assert name in errors


def test_skill_document_references_exist():
    for name in ("webuse-crawlers", "webuse-scrapy-migration"):
        skill = ROOT / "ui/skills" / name / "SKILL.md"
        content = skill.read_text(encoding="utf-8")
        paths = re.findall(
            r"`((?:user-guide|references|advanced|cli|examples)/[^`]+\.md)`", content
        )
        assert paths
        for path in paths:
            assert (DOCS / path).is_file(), (name, path)
        for target in re.findall(r"\]\((\.\./[^)]+/SKILL\.md)\)", content):
            assert (skill.parent / target).is_file(), (name, target)


def test_package_versions_match():
    metadata = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    assert metadata["project"]["version"] == webuse.__version__


@pytest.mark.parametrize(
    "name,identities",
    [("catalog", {"p1", "p2", "p3", "p4"}), ("articles", {"a1", "a2"})],
)
def test_cookbook_yaml_projects_against_saved_pages(
    tmp_path, monkeypatch, name, identities
):
    cookbook = ROOT / "examples/cookbook"

    class FixtureClient:
        def request(self, method, url, **kwargs):
            assert method == "GET"
            location = urlsplit(url)
            assert location.netloc == "127.0.0.1:8765"
            path = cookbook / "site" / location.path.lstrip("/")
            if path.is_dir():
                path /= "index.html"
            return webuse.Response(url=url, content=path.read_bytes())

    monkeypatch.chdir(tmp_path)
    project = cookbook / name
    spider = webuse.Spider(
        project_dir=project, spider_config_path=project / "spiders" / f"{name}.yaml"
    )
    result = spider.run(client=FixtureClient(), dedupe=False)
    assert not result.errors
    assert len(result.items) == len(identities)
    assert {item["id"] for item in result.items} == identities
    if name == "catalog":
        assert (
            next(item for item in result.items if item["id"] == "p1")["price"]
            == "12.50"
        )
    else:
        assert all(len(item["paragraphs"]) == 2 for item in result.items)


@pytest.mark.parametrize(
    "price,success", [("12.50", True), ("NaN", False), ("-1", False)]
)
def test_documented_validator_rejects_invalid_prices(tmp_path, price, success):
    source = re.search(
        r"```python\n(.*?)```", read("user-guide/validate-data.md"), re.S
    )[1]
    script = tmp_path / "check_products.py"
    script.write_text(source, encoding="utf-8")
    data = tmp_path / "products.jsonl"
    data.write_text(
        json.dumps({"id": "p1", "title": "Notebook", "price": price}), encoding="utf-8"
    )
    result = subprocess.run(
        [sys.executable, str(script), str(data), "1"], capture_output=True, text=True
    )
    assert (result.returncode == 0) is success, result.stdout + result.stderr
