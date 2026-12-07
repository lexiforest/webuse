use std::{path::Path, sync::Arc};

use anyhow::Result;
use tempfile::tempdir;
use webuse::{Crawler, HyperTransport, Project, SpiderConfig};

#[tokio::test]
async fn yaml_projects_apply_project_and_spider_precedence() -> Result<()> {
    let directory = tempdir()?;
    tokio::fs::create_dir(directory.path().join("spiders")).await?;
    tokio::fs::write(
        directory.path().join("webuse.yaml"),
        r#"
name: demo
cron: ""
crawl_command: ""
llm: {}
log: {level: info, file: stderr, append: true}
concurrency: 8
per_domain: 2
robots_txt: true
user_agent: example
spiders:
  inline:
    start_urls: [https://test/]
    concurrency: 3
  file:
    path: spiders/file.yaml
    max_depth: 2
    per_domain: 1
  configured:
    config: spiders/file.yaml
    path: ignored.py
  inherited:
    concurrency: null
    per_domain: null
"#,
    )
    .await?;
    tokio::fs::write(
        directory.path().join("spiders/file.yaml"),
        "start_urls: https://test/\nmax_depth: 1\n",
    )
    .await?;
    let project = Project::load(directory.path()).await?;
    let inline = project.spider("inline", directory.path()).await?;
    assert_eq!(inline.concurrency, 3);
    assert_eq!(inline.per_domain, Some(2));
    assert!(inline.robots_txt);
    assert_eq!(inline.user_agent, "example");
    let file = project.spider("file", directory.path()).await?;
    assert_eq!(file.concurrency, 8);
    assert_eq!(file.per_domain, Some(2));
    assert_eq!(file.max_depth, 1);
    assert_eq!(file.start_urls.requests().len(), 1);
    assert_eq!(
        project
            .spider("configured", directory.path())
            .await?
            .max_depth,
        1
    );
    assert_eq!(
        project
            .spider("inherited", directory.path())
            .await?
            .concurrency,
        8
    );
    assert!(project.spider("missing", directory.path()).await.is_err());
    Ok(())
}

#[test]
fn two_url_seeds_are_not_deserialized_as_a_request_tuple() -> Result<()> {
    for value in [
        r#"{"start_urls":["https://test/","https://test/next"]}"#,
        r#"{"start_urls":[{"url":"https://test/","method":"POST"},{"url":"https://test/next"}]}"#,
    ] {
        let config: SpiderConfig = serde_json::from_str(value)?;
        config.validate()?;
        assert_eq!(config.start_urls.requests().len(), 2);
    }
    Ok(())
}

#[test]
fn example_compiles_without_network_access() -> Result<()> {
    let project: Project = serde_saphyr::from_str(include_str!("../examples/books/webuse.yaml"))?;
    let config: SpiderConfig = serde_json::from_value(project.spiders["books"].clone())?;
    Crawler::new(config, Path::new("."), Arc::new(HyperTransport::default()))?;
    Ok(())
}

#[test]
fn invalid_page_patterns_fail_validation() -> Result<()> {
    for pages in [
        serde_json::json!({"detail": {"url_patterns": ["["]}}),
        serde_json::json!({"detail": {"exclude_patterns": ["["]}}),
        serde_json::json!({"detail": {"url_patterns": [""]}}),
        serde_json::json!({"": {"url_patterns": ["."]}}),
        serde_json::json!({"*": {"url_patterns": ["."]}}),
    ] {
        let config: SpiderConfig = serde_json::from_value(serde_json::json!({"pages": pages}))?;
        assert!(config.validate().is_err());
    }
    for pages in [
        serde_json::json!({"detail": {"url_patterns": "/products/"}}),
        serde_json::json!({"detail": {"exclude_patterns": [3]}}),
    ] {
        assert!(
            serde_json::from_value::<SpiderConfig>(serde_json::json!({"pages": pages})).is_err()
        );
    }
    Ok(())
}
