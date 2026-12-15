import subprocess

import pytest

from webuse import cli
from webuse.config import load_config_file


def git(project, *args, check=True):
    return subprocess.run(
        ["git", "-C", str(project), *args],
        capture_output=True,
        text=True,
        check=check,
    )


def test_create_command_scaffolds_project(tmp_path, capsys):
    project = tmp_path / "books"

    code = cli.main(["create", str(project)])
    out = capsys.readouterr().out.strip()

    assert code == 0
    assert '"project": "books"' in out
    assert (project / "webuse.yaml").exists()
    assert (project / "README.md").exists()
    assert (project / ".gitignore").exists()
    assert (project / ".git").is_dir()
    assert git(project, "rev-parse", "--verify", "HEAD", check=False).returncode != 0
    assert git(project, "ls-files").stdout == ""
    for path in [
        ".env",
        ".env.local",
        "nested/.env.production",
        ".venv/pyvenv.cfg",
        "__pycache__/crawler.pyc",
        "state/checkpoint",
        ".webuse/state/crawl-test.json",
        ".webuse/logs/1/000000000001.log",
        "data/items.jsonl",
        "logs/run.log",
        "output/items.csv",
        ".webuse/selectors.json",
    ]:
        assert git(project, "check-ignore", path).returncode == 0
    for path in [
        "spiders/books.py",
        "webuse.yaml",
        ".env.example",
        ".env.sample",
        ".env.template",
    ]:
        assert git(project, "check-ignore", path, check=False).returncode == 1
    assert not (project / "items.py").exists()
    assert not (project / "pipelines.py").exists()
    assert (project / "__init__.py").exists()
    assert (project / "spiders" / "__init__.py").exists()
    assert (project / ".webuse").is_dir()
    assert (project / "spiders").is_dir()
    config = load_config_file(project / "webuse.yaml")
    assert config["name"] == "books"
    assert "books.toscrape.com" not in str(config)
    assert "crawl" not in config
    assert config["llm"] == {}
    assert config["concurrency"] == 5
    assert config["per_domain"] == 1


def test_create_command_refuses_non_empty_folder_without_force(tmp_path):
    project = tmp_path / "existing"
    project.mkdir()
    (project / "keep.txt").write_text("mine", encoding="utf-8")

    with pytest.raises(SystemExit) as exc:
        cli.main(["create", str(project)])

    assert "not empty" in str(exc.value)


def test_create_command_force_writes_scaffold_into_existing_folder(tmp_path, capsys):
    project = tmp_path / "existing"
    project.mkdir()
    (project / "keep.txt").write_text("mine", encoding="utf-8")
    (project / "items.py").write_text("# custom item models\n")
    (project / "pipelines.py").write_text("# custom processing\n")

    code = cli.main(["create", str(project), "--force", "--name", "Custom"])
    _ = capsys.readouterr()

    assert code == 0
    assert (project / "keep.txt").read_text(encoding="utf-8") == "mine"
    assert (project / "items.py").read_text() == "# custom item models\n"
    assert (project / "pipelines.py").read_text() == "# custom processing\n"
    assert "# Custom" in (project / "README.md").read_text(encoding="utf-8")


def test_create_preserves_existing_repository_and_ignore_rules(tmp_path, capsys):
    project = tmp_path / "existing"
    project.mkdir()
    git(project, "init", "--quiet")
    (project / "keep.txt").write_text("original")
    git(project, "add", "keep.txt")
    git(
        project,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "Existing history",
    )
    head = git(project, "rev-parse", "HEAD").stdout
    (project / "keep.txt").write_text("staged change")
    git(project, "add", "keep.txt")
    index = (project / ".git/index").read_bytes()
    custom = "private/\n!data/\n"
    (project / ".gitignore").write_text(custom)

    for _ in range(2):
        assert cli.main(["create", str(project), "--force"]) == 0
        capsys.readouterr()
    assert git(project, "rev-parse", "HEAD").stdout == head
    assert (project / ".git/index").read_bytes() == index
    assert (project / "keep.txt").read_text() == "staged change"
    ignore = (project / ".gitignore").read_text()
    assert ignore.endswith(custom)
    assert ignore.count(".venv/\n") == 1
    assert git(project, "check-ignore", "private/file").returncode == 0
    assert git(project, "check-ignore", "data/items.jsonl", check=False).returncode == 1


def test_create_inside_repository_does_not_create_nested_repo(tmp_path, capsys):
    git(tmp_path, "init", "--quiet")
    project = tmp_path / "crawler"
    assert cli.main(["create", str(project)]) == 0
    capsys.readouterr()
    assert not (project / ".git").exists()
    assert git(project, "rev-parse", "--show-toplevel").stdout.strip() == str(
        tmp_path.resolve()
    )


def test_create_inside_worktree_preserves_git_file(tmp_path, capsys):
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "--quiet")
    git(
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-qm",
        "Initial",
    )
    worktree = tmp_path / "worktree"
    git(repo, "worktree", "add", "-b", "crawler", str(worktree))
    marker = (worktree / ".git").read_text()
    assert cli.main(["create", str(worktree), "--force"]) == 0
    capsys.readouterr()
    assert (worktree / ".git").read_text() == marker
    assert git(worktree, "branch", "--show-current").stdout.strip() == "crawler"


def test_create_without_git_leaves_no_project(tmp_path, monkeypatch):
    monkeypatch.setattr("webuse.cli.create.shutil.which", lambda _: None)
    project = tmp_path / "missing_git"
    with pytest.raises(SystemExit, match="Git is required"):
        cli.main(["create", str(project)])
    assert not project.exists()
