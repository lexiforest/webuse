from webuse import Spider
from webuse.cli.project import load_project_config, project_config_path


def test_canonical_yaml_takes_precedence(tmp_path):
    (tmp_path / "webuse.toml").write_text('name = "toml"\n')
    path = tmp_path / "webuse.yaml"
    path.write_text(
        'name: current\ncron: "0 2 * * *"\n'
        "crawl_command: python crawler.py\nspiders: {}\n"
    )
    assert project_config_path(tmp_path) == path
    config = load_project_config(tmp_path)
    assert config.name == "current"
    assert config.crawl_command == "python crawler.py"
    spider = Spider(project_dir=tmp_path)
    assert spider._config_path() == path
