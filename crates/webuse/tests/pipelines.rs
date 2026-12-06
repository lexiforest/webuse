use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use anyhow::{Result, bail};
use async_trait::async_trait;
use bytes::Bytes;
use serde_json::{Value, json};
use tempfile::tempdir;
use tokio::sync::Barrier;
use webuse::{
    Request, Response, Transport,
    pipeline::{PipelineSpec, create},
};

struct Session {
    requests: Mutex<Vec<Request>>,
    barrier: Option<Barrier>,
    status: u16,
}
#[async_trait]
impl Transport for Session {
    async fn execute(&self, request: Request) -> Result<Response> {
        self.requests.lock().unwrap().push(request.clone());
        if let Some(barrier) = &self.barrier {
            barrier.wait().await;
        }
        tokio::task::yield_now().await;
        Ok(Response {
            url: request.url.clone(),
            status: self.status,
            headers: BTreeMap::new(),
            body: Bytes::from_static(b"asset"),
            request,
        })
    }
}
fn session(status: u16) -> Arc<Session> {
    Arc::new(Session {
        requests: Mutex::new(vec![]),
        barrier: None,
        status,
    })
}

#[tokio::test]
async fn concurrent_file_writes_append_and_preserve_every_item() -> Result<()> {
    let directory = tempdir()?;
    for kind in ["jsonl", "csv", "sqlite"] {
        let path = directory.path().join(format!("items.{kind}"));
        let spec: PipelineSpec = serde_json::from_value(json!({"type":kind,"path":path}))?;
        let pipeline = create(&spec, directory.path(), session(200))?;
        for batch in 0..2 {
            pipeline.open().await?;
            let mut tasks = tokio::task::JoinSet::new();
            for index in 0..30 {
                let pipeline = pipeline.clone();
                tasks.spawn(async move {
                    pipeline.process(json!({"title":format!("{batch}:{index}: \"quote\", newline\n"),"nested":{"x":index},"_type":"row"})).await
                });
            }
            while let Some(result) = tasks.join_next().await {
                result??;
            }
            pipeline.close().await?;
        }
        let rows: Vec<Value> = match kind {
            "jsonl" => tokio::fs::read_to_string(&path)
                .await?
                .lines()
                .map(serde_json::from_str)
                .collect::<Result<_, _>>()?,
            "csv" => csv::Reader::from_path(&path)?
                .deserialize::<BTreeMap<String, String>>()
                .map(|row| row.map(|r| json!(r)))
                .collect::<Result<_, _>>()?,
            "sqlite" => {
                let connection = rusqlite::Connection::open(&path)?;
                let mut statement = connection.prepare("SELECT data FROM items")?;
                let texts = statement
                    .query_map([], |row| row.get::<_, String>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                texts
                    .iter()
                    .map(|row| serde_json::from_str(row))
                    .collect::<Result<_, _>>()?
            }
            _ => unreachable!(),
        };
        assert_eq!(rows.len(), 60, "{kind}");
        let titles = rows
            .iter()
            .map(|row| row["title"].as_str().unwrap())
            .collect::<std::collections::HashSet<_>>();
        assert_eq!(titles.len(), 60);
    }
    Ok(())
}

#[tokio::test]
async fn webhook_requests_overlap_and_keep_their_payloads() -> Result<()> {
    let session = Arc::new(Session {
        requests: Mutex::new(vec![]),
        barrier: Some(Barrier::new(2)),
        status: 201,
    });
    let spec = serde_json::from_value(
        json!({"type":"webhook","url":"https://sink.test/","success_statuses":[201]}),
    )?;
    let pipeline = create(&spec, std::path::Path::new("."), session.clone())?;
    let (a, b) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(
            pipeline.process(json!({"title":"a"})),
            pipeline.process(json!({"title":"b"}))
        )
    })
    .await?;
    assert!(a?.is_some() && b?.is_some());
    assert_eq!(session.requests.lock().unwrap().len(), 2);
    assert!(
        session
            .requests
            .lock()
            .unwrap()
            .iter()
            .all(|r| r.options.json.is_some())
    );
    Ok(())
}

#[tokio::test]
async fn duplicate_assets_share_complete_files_and_distinct_assets_overlap() -> Result<()> {
    let directory = tempdir()?;
    let session = session(200);
    let spec = serde_json::from_value(json!({"type":"assets","directory":directory.path()}))?;
    let pipeline = create(&spec, directory.path(), session.clone())?;
    pipeline.open().await?;
    let mut tasks = tokio::task::JoinSet::new();
    for _ in 0..20 {
        let pipeline = pipeline.clone();
        tasks.spawn(async move {
            pipeline
                .process(json!({"asset_urls":["https://asset.test/image.png"]}))
                .await
        });
    }
    let mut downloaded = 0;
    while let Some(result) = tasks.join_next().await {
        let item = result??.unwrap();
        if item["assets"][0]["status"] == "downloaded" {
            downloaded += 1;
        }
        assert_eq!(item["assets"][0]["size"], 5);
        let path = item["assets"][0]["path"].as_str().unwrap();
        assert_eq!(
            tokio::fs::read(directory.path().join(path)).await?,
            b"asset"
        );
    }
    assert_eq!(downloaded, 1);
    assert_eq!(session.requests.lock().unwrap().len(), 1);
    pipeline.close().await?;

    let session = Arc::new(Session {
        requests: Mutex::new(vec![]),
        barrier: Some(Barrier::new(2)),
        status: 200,
    });
    let pipeline = create(&spec, directory.path(), session)?;
    pipeline.open().await?;
    let (a, b) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(
            pipeline.process(json!({"asset_urls":["https://asset.test/a"]})),
            pipeline.process(json!({"asset_urls":["https://asset.test/b"]}))
        )
    })
    .await?;
    a?;
    b?;
    pipeline.close().await?;
    Ok(())
}

#[tokio::test]
async fn http_pipeline_status_failures_are_fatal_unless_configured_otherwise() -> Result<()> {
    let directory = tempdir()?;
    for kind in ["webhook", "assets"] {
        for fail in [true, false] {
            let spec = if kind == "webhook" {
                json!({"type":kind,"url":"https://sink.test/","fail_on_error":fail})
            } else {
                json!({"type":kind,"directory":directory.path(),"fail_on_error":fail})
            };
            let pipeline = create(
                &serde_json::from_value(spec)?,
                directory.path(),
                session(500),
            )?;
            pipeline.open().await?;
            let result = pipeline
                .process(json!({"asset_urls":["https://asset.test/a"]}))
                .await;
            assert_eq!(result.is_err(), fail);
            pipeline.close().await?;
        }
    }
    Ok(())
}

struct Never;
#[async_trait]
impl Transport for Never {
    async fn execute(&self, _: Request) -> Result<Response> {
        bail!("must not download")
    }
}
#[tokio::test]
async fn pipeline_configuration_is_checked_before_opening_destinations() -> Result<()> {
    let directory = tempdir()?;
    for spec in [
        json!({"type":"sqlite","table":"items; DROP TABLE items"}),
        json!({"type":"webhook","url":"file:///tmp/no"}),
        json!({"type":"webhook","url":"https://sink.test","timeout":-1}),
    ] {
        assert!(
            create(
                &serde_json::from_value(spec)?,
                directory.path(),
                Arc::new(Never)
            )
            .is_err()
        );
    }
    assert_eq!(std::fs::read_dir(directory.path())?.count(), 0);
    Ok(())
}
