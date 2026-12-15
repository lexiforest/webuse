use std::{
    collections::BTreeMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU16, Ordering},
    },
    time::Duration,
};

use anyhow::{Result, bail};
use async_trait::async_trait;
use bytes::Bytes;
use chrono::DateTime;
use rusqlite::Connection;
use serde_json::{Value, json};
use tempfile::tempdir;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use webuse::{
    Crawler, Pipeline, Request, Response, SpiderConfig, Transport,
    dedupe::{Dedupe, RequestDedupeConfig, SqliteHistory, Window},
    engine::RunOptions,
    state::{DefaultRequestHasher, MemoryQueue, MemorySeen, RequestHasher},
};

struct Fake {
    requests: Mutex<Vec<Request>>,
    status: AtomicU16,
}
impl Fake {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            requests: Mutex::new(vec![]),
            status: AtomicU16::new(200),
        })
    }
}
#[async_trait]
impl Transport for Fake {
    async fn execute(&self, request: Request) -> Result<Response> {
        self.requests.lock().unwrap().push(request.clone());
        let status = self.status.load(Ordering::SeqCst);
        if status == 0 {
            bail!("download failed");
        }
        Ok(Response {
            url: request.url.clone(),
            status,
            headers: BTreeMap::new(),
            body: Bytes::from_static(b"<h1 data-id='1'>book</h1><a href='/next'>next</a>"),
            request,
        })
    }
}
fn settings(extra: Value) -> SpiderConfig {
    let mut config = json!({"name":"books", "start_urls":["https://test/"], "concurrency":1,
        "pages":{"default":{"extract":{"book":{"fields":{"kind":"h1","id":{"css":"h1","attr":"data-id"}}}},"follow":"a"}}});
    config
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    serde_json::from_value(config).unwrap()
}
async fn run(crawler: &Crawler, resume: bool) -> Result<webuse::CrawlResult> {
    tokio::time::timeout(
        Duration::from_secs(5),
        crawler.run_with_options(
            CancellationToken::new(),
            RunOptions {
                resume,
                ..Default::default()
            },
        ),
    )
    .await?
}
fn records(path: &std::path::Path) -> Result<Vec<(Value, String)>> {
    let db = Connection::open(path)?;
    let rows = db
        .prepare("SELECT request, status FROM rust_requests ORDER BY rowid")?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    rows.into_iter()
        .map(|(request, status)| Ok((serde_json::from_str(&request)?, status)))
        .collect()
}

#[test]
fn calendar_windows_duration_expiry_and_dst() -> Result<()> {
    let stamp = |s| DateTime::parse_from_rfc3339(s).unwrap().timestamp() as f64;
    let day = Window::new("day", "Asia/Taipei", "one")?;
    assert_ne!(
        day.key(stamp("2026-12-02T15:59:59Z"))?,
        day.key(stamp("2026-12-02T16:00:00Z"))?
    );
    let hour = Window::new("hour", "America/New_York", "one")?;
    assert_ne!(
        hour.key(stamp("2026-11-01T01:30:00-04:00"))?,
        hour.key(stamp("2026-11-01T01:30:00-05:00"))?
    );
    let rolling = Window::new("24h", "UTC", "one")?;
    assert!(rolling.active(Some(1.0), 86400.0));
    assert!(!rolling.active(Some(1.0), 86401.0));
    for value in ["forever", "0h", "-1h", "1.5h", "", "999999999999999999999d"] {
        assert!(Window::new(value, "UTC", "one").is_err());
    }
    assert!(Window::new("run", "Nowhere/Invalid", "one").is_err());
    Ok(())
}

#[test]
fn fingerprints_include_payloads_and_ignore_json_key_order() -> Result<()> {
    let mut request = Request::get("https://test/?utm_source=tracking");
    let plain = DefaultRequestHasher.hash(&request)?;
    request.options.params.insert("page".into(), json!(1));
    assert_ne!(plain, DefaultRequestHasher.hash(&request)?);
    request.method = "POST".into();
    request.options.json = Some(json!({"nested":{"b":2,"a":1}}));
    let first = DefaultRequestHasher.hash(&request)?;
    request.options.json = Some(json!({"nested":{"a":1,"b":2}}));
    assert_eq!(first, DefaultRequestHasher.hash(&request)?);
    request.options.json = Some(json!({"nested":{"a":2,"b":2}}));
    assert_ne!(first, DefaultRequestHasher.hash(&request)?);
    Ok(())
}

#[tokio::test]
async fn default_state_is_durable_but_new_runs_are_fresh() -> Result<()> {
    let directory = tempdir()?;
    let transport = Fake::new();
    let crawler = Crawler::new(
        settings(
            json!({"start_urls":["https://test/","https://test/#duplicate"],"pipelines":["jsonl"]}),
        ),
        directory.path(),
        transport,
    )?;
    let first = run(&crawler, false).await?;
    let second = run(&crawler, false).await?;
    assert_eq!((first.stats.fetched, second.stats.fetched), (1, 1));
    assert_ne!(first.run_id, second.run_id);
    for result in [&first, &second] {
        assert_eq!(
            std::fs::read_to_string(
                directory
                    .path()
                    .join(format!("data/{}/items.jsonl", result.execution_id))
            )?
            .lines()
            .count(),
            1
        );
    }
    let rows = records(&directory.path().join(".webuse/state/request.sqlite"))?;
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|(_, status)| status == "succeeded"));
    let db = Connection::open(directory.path().join(".webuse/state/request.sqlite"))?;
    assert_eq!(
        db.query_row("SELECT DISTINCT namespace FROM rust_requests", [], |r| {
            r.get::<_, String>(0)
        })?,
        "books"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(directory.path().join(".webuse/state/request.sqlite"))?
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    let disabled = tempdir()?;
    run(
        &Crawler::new(
            settings(json!({"dedupe":false})),
            disabled.path(),
            Fake::new(),
        )?,
        false,
    )
    .await?;
    assert!(!disabled.path().join(".webuse/state").exists());
    Ok(())
}

#[tokio::test]
async fn failed_requests_do_not_consume_a_persistent_window() -> Result<()> {
    let directory = tempdir()?;
    let transport = Fake::new();
    let crawler = Crawler::new(
        settings(json!({"dedupe":{"within":"day"}})),
        directory.path(),
        transport.clone(),
    )?;
    for status in [0, 503] {
        transport.status.store(status, Ordering::SeqCst);
        let result = run(&crawler, false).await?;
        assert_eq!(result.stats.queued, 1);
        assert_eq!(
            records(&directory.path().join(".webuse/state/request.sqlite"))?[0].1,
            "failed"
        );
    }
    transport.status.store(200, Ordering::SeqCst);
    assert_eq!(run(&crawler, false).await?.stats.fetched, 1);
    assert_eq!(run(&crawler, false).await?.stats.skipped_duplicates, 1);
    Ok(())
}

#[tokio::test]
async fn resume_retains_followups_metadata_defaults_and_output_identity() -> Result<()> {
    let directory = tempdir()?;
    let transport = Fake::new();
    let config = settings(json!({"max_depth":1,"max_requests":1,
        "request_defaults":{"headers":{"X-Test":"yes"}},
        "pipelines":[{"type":"jsonl","path":"data/{execution_id}/items.jsonl"}]}));
    let first = run(
        &Crawler::new(config.clone(), directory.path(), transport.clone())?,
        false,
    )
    .await?;
    assert_eq!(first.stats.fetched, 1);
    assert!(first.checkpoint_pending);
    let rows = records(&directory.path().join(".webuse/state/request.sqlite"))?;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[1].1, "enqueued");
    assert_eq!(rows[1].0["depth"], 1);
    assert_eq!(rows[1].0["parent_url"], "https://test/");
    assert_eq!(rows[1].0["options"]["headers"]["X-Test"], "yes");
    let mut config = config;
    config.start_urls = serde_json::from_value(json!(["https://never-seed/"]))?;
    config.max_requests = None;
    let crawler = Crawler::new(config, directory.path(), transport.clone())?;
    let second = run(&crawler, true).await?;
    assert_eq!(second.stats.fetched, 1);
    assert_eq!(first.run_id, second.run_id);
    assert_eq!(first.execution_id, second.execution_id);
    assert!(!second.checkpoint_pending);
    assert_eq!(run(&crawler, true).await?.stats.fetched, 0);
    assert_eq!(transport.requests.lock().unwrap().len(), 2);
    assert_eq!(
        std::fs::read_to_string(
            directory
                .path()
                .join(format!("data/{}/items.jsonl", first.execution_id))
        )?
        .lines()
        .count(),
        2
    );
    Ok(())
}

#[tokio::test]
async fn interrupted_post_and_namespaces_are_restored() -> Result<()> {
    let directory = tempdir()?;
    let config = RequestDedupeConfig {
        path: directory.path().join("requests.sqlite"),
        namespace: Some("books".into()),
        ..Default::default()
    };
    let history = SqliteHistory::open(config.clone(), false, "original".into()).await?;
    let mut request = Request::get("https://test/");
    request.method = "POST".into();
    request.options.data = Some("payload".into());
    request.meta.insert("index".into(), json!(3));
    let hash = DefaultRequestHasher.hash(&request)?;
    assert!(history.begin(hash.clone(), request.clone()).await?);
    drop(history);
    let foreign = SqliteHistory::open(
        RequestDedupeConfig {
            namespace: Some("other".into()),
            ..config.clone()
        },
        false,
        "other".into(),
    )
    .await?;
    foreign
        .enqueue("foreign".into(), Request::get("https://other/"))
        .await?;
    let restored = SqliteHistory::open(config.clone(), true, "unused".into()).await?;
    let requests = restored.restore().await?;
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].options.data.as_deref(), Some("payload"));
    assert_eq!(requests[0].meta["index"], 3);
    assert_eq!(restored.run_id, "original");
    assert!(restored.begin(hash.clone(), request).await?);
    restored.finish(hash, true).await?;
    assert!(restored.restore().await?.is_empty());
    assert!(foreign.unfinished().await?);
    assert!(
        SqliteHistory::open(
            RequestDedupeConfig {
                within: "day".into(),
                ..config
            },
            true,
            "unused".into()
        )
        .await
        .is_err()
    );
    Ok(())
}

struct Blocking {
    started: Notify,
}
#[async_trait]
impl Transport for Blocking {
    async fn execute(&self, _: Request) -> Result<Response> {
        self.started.notify_one();
        std::future::pending().await
    }
}
#[tokio::test]
async fn cancellation_preserves_in_flight_and_queued_requests() -> Result<()> {
    let directory = tempdir()?;
    let blocking = Arc::new(Blocking {
        started: Notify::new(),
    });
    let config = settings(json!({"start_urls":["https://test/1","https://test/2"]}));
    let crawler = Arc::new(Crawler::new(
        config.clone(),
        directory.path(),
        blocking.clone(),
    )?);
    let token = CancellationToken::new();
    let cancel = token.clone();
    let task = tokio::spawn(async move { crawler.run(token).await });
    tokio::time::timeout(Duration::from_secs(5), blocking.started.notified()).await?;
    cancel.cancel();
    assert_eq!(task.await??.close_reason.as_deref(), Some("cancelled"));
    let statuses: Vec<_> = records(&directory.path().join(".webuse/state/request.sqlite"))?
        .into_iter()
        .map(|(_, status)| status)
        .collect();
    assert_eq!(statuses, ["in_flight", "enqueued"]);
    assert_eq!(
        run(&Crawler::new(config, directory.path(), Fake::new())?, true)
            .await?
            .stats
            .fetched,
        2
    );
    Ok(())
}

#[tokio::test]
async fn resume_rejects_missing_checkpoint_disabled_and_custom_state() -> Result<()> {
    let directory = tempdir()?;
    let config = settings(json!({}));
    assert!(
        run(
            &Crawler::new(config.clone(), directory.path(), Fake::new())?,
            true
        )
        .await
        .unwrap_err()
        .to_string()
        .contains("checkpoint")
    );
    for which in 0..3 {
        let mut crawler = Crawler::new(
            if which == 0 {
                settings(json!({"dedupe":false}))
            } else {
                config.clone()
            },
            directory.path(),
            Fake::new(),
        )?;
        if which == 1 {
            crawler.queue = Some(Arc::new(MemoryQueue::default()));
        }
        if which == 2 {
            crawler.seen = Some(Arc::new(MemorySeen::default()));
        }
        assert!(
            run(&crawler, true)
                .await
                .unwrap_err()
                .to_string()
                .contains("SQLite")
        );
    }
    Ok(())
}

struct Fail;
#[async_trait]
impl Pipeline for Fail {
    async fn process(&self, _: Value) -> Result<Option<Value>> {
        bail!("writer failed")
    }
}
#[tokio::test]
async fn item_dedupe_commits_only_after_downstream_success() -> Result<()> {
    let directory = tempdir()?;
    let config =
        settings(json!({"dedupe":{"within":"day"}, "pipelines":[{"type":"dedupe","within":"1h"}]}));
    let mut crawler = Crawler::new(config.clone(), directory.path(), Fake::new())?;
    crawler.pipelines.push(Arc::new(Fail));
    assert!(
        run(&crawler, false)
            .await
            .unwrap_err()
            .to_string()
            .contains("writer failed")
    );
    let db = Connection::open(directory.path().join(".webuse/state/item.sqlite"))?;
    assert_eq!(
        db.query_row("SELECT count(*) FROM rust_items", [], |r| r
            .get::<_, usize>(0))?,
        0
    );
    assert_eq!(
        records(&directory.path().join(".webuse/state/request.sqlite"))?[0].1,
        "failed"
    );
    let mut config = config;
    config.dedupe = Dedupe::Enabled(true);
    let crawler = Crawler::new(config, directory.path(), Fake::new())?;
    assert_eq!(run(&crawler, false).await?.items.len(), 1);
    assert_eq!(run(&crawler, false).await?.items.len(), 0);
    Ok(())
}

#[tokio::test]
async fn item_and_request_run_windows_match_and_resume_reuses_them() -> Result<()> {
    let directory = tempdir()?;
    let config = settings(
        json!({"start_urls":["https://test/1","https://test/2"],"max_requests":1,
        "pipelines":[{"type":"dedupe"},{"type":"jsonl","path":"items.jsonl"}]}),
    );
    let crawler = Crawler::new(config, directory.path(), Fake::new())?;
    let first = run(&crawler, false).await?;
    assert_eq!(first.items.len(), 1);
    assert!(run(&crawler, true).await?.items.is_empty());
    let db = Connection::open(directory.path().join(".webuse/state/item.sqlite"))?;
    assert_eq!(
        db.query_row("SELECT window FROM rust_items", [], |r| r
            .get::<_, String>(0))?,
        format!("run:{}", first.run_id)
    );
    assert_eq!(
        std::fs::read_to_string(directory.path().join("items.jsonl"))?
            .lines()
            .count(),
        1
    );
    assert_eq!(run(&crawler, false).await?.items.len(), 1);
    Ok(())
}

#[tokio::test]
async fn concurrent_item_waiters_retry_after_rollback_and_drop_after_commit() -> Result<()> {
    use webuse::pipeline::{ItemTransaction, create_for_run};
    let directory = tempdir()?;
    let spec = serde_json::from_value(json!({"type":"dedupe"}))?;
    let pipeline = create_for_run(&spec, directory.path(), Fake::new(), "run", "execution")?;
    pipeline.open().await?;
    for committed in [false, true] {
        let item = json!({"kind":"book","id":if committed {"commit"} else {"rollback"}});
        let mut first = ItemTransaction::default();
        assert!(
            pipeline
                .process_in(item.clone(), &mut first)
                .await?
                .is_some()
        );
        let entered = Arc::new(Notify::new());
        let ready = entered.clone();
        let second_pipeline = pipeline.clone();
        let mut second = tokio::spawn(async move {
            let mut transaction = ItemTransaction::default();
            ready.notify_one();
            let result = second_pipeline.process_in(item, &mut transaction).await?;
            if result.is_some() {
                transaction.commit().await?;
            }
            Ok::<_, anyhow::Error>(result)
        });
        entered.notified().await;
        assert!(
            tokio::time::timeout(Duration::from_millis(20), &mut second)
                .await
                .is_err()
        );
        if committed {
            first.commit().await?;
        }
        drop(first);
        let result = tokio::time::timeout(Duration::from_secs(2), second).await???;
        assert_eq!(result.is_none(), committed);
    }
    pipeline.close().await?;
    Ok(())
}

#[tokio::test]
async fn invalid_item_identity_and_pipeline_windows_fail_clearly() -> Result<()> {
    use webuse::pipeline::{ItemTransaction, create_for_run};
    let directory = tempdir()?;
    let spec = serde_json::from_value(json!({"type":"dedupe"}))?;
    let pipeline = create_for_run(&spec, directory.path(), Fake::new(), "run", "execution")?;
    pipeline.open().await?;
    for item in [
        json!({"id":1}),
        json!({"kind":"book","id":true}),
        json!({"kind":"book","id":1.5}),
        json!({"kind":"book","id":""}),
    ] {
        assert!(
            pipeline
                .process_in(item, &mut ItemTransaction::default())
                .await
                .is_err()
        );
    }
    pipeline.close().await?;
    for extra in [
        json!({"within":"forever"}),
        json!({"timezone":"Nowhere/Invalid"}),
    ] {
        let mut spec = json!({"type":"dedupe"});
        spec.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        assert!(
            Crawler::new(
                settings(json!({"pipelines":[spec]})),
                directory.path(),
                Fake::new()
            )
            .is_err()
        );
    }
    Ok(())
}

#[tokio::test]
async fn rolling_request_window_expires_without_losing_namespace_isolation() -> Result<()> {
    let directory = tempdir()?;
    let config = RequestDedupeConfig {
        within: "1h".into(),
        path: directory.path().join("requests.sqlite"),
        namespace: Some("one".into()),
        ..Default::default()
    };
    let first = SqliteHistory::open(config.clone(), false, "first".into()).await?;
    assert!(
        first
            .begin("hash".into(), Request::get("https://test/"))
            .await?
    );
    first.finish("hash".into(), true).await?;
    let second = SqliteHistory::open(config.clone(), false, "second".into()).await?;
    assert!(second.contains("hash".into()).await?);
    let db = Connection::open(&config.path)?;
    db.execute("UPDATE rust_requests SET fetched_at=0", [])?;
    assert!(!second.contains("hash".into()).await?);
    assert!(
        second
            .begin("hash".into(), Request::get("https://test/"))
            .await?
    );
    second.finish("hash".into(), true).await?;
    let foreign = SqliteHistory::open(
        RequestDedupeConfig {
            namespace: Some("two".into()),
            ..config
        },
        false,
        "third".into(),
    )
    .await?;
    assert!(!foreign.contains("hash".into()).await?);
    Ok(())
}
