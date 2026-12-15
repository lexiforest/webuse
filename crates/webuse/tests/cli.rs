use std::{
    path::Path,
    process::{Command, Output},
    sync::{Arc, Mutex},
};

use anyhow::Result;
use serde_json::{Value, json};
use tempfile::tempdir;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    task::JoinHandle,
};

struct Server {
    url: String,
    requests: Arc<Mutex<Vec<String>>>,
    task: JoinHandle<()>,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}
impl Server {
    async fn start() -> Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?);
        let requests = Arc::new(Mutex::new(Vec::new()));
        let received = requests.clone();
        let task = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let requests = received.clone();
                tokio::spawn(async move {
                    let mut buffer = Vec::new();
                    let mut chunk = [0; 1024];
                    while !buffer.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                        let length = stream.read(&mut chunk).await.unwrap();
                        if length == 0 {
                            return;
                        }
                        buffer.extend_from_slice(&chunk[..length]);
                    }
                    let text = String::from_utf8_lossy(&buffer);
                    let path = text.split_whitespace().nth(1).unwrap();
                    requests.lock().unwrap().push(path.to_owned());
                    let body = format!("<h1>{path}</h1>");
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    stream.write_all(response.as_bytes()).await.unwrap();
                });
            }
        });
        Ok(Self {
            url,
            requests,
            task,
        })
    }
}
async fn cli(project: &Path, args: &[&str]) -> Result<Output> {
    let project = project.to_owned();
    let args: Vec<String> = args.iter().map(|s| (*s).into()).collect();
    Ok(tokio::task::spawn_blocking(move || {
        Command::new(env!("CARGO_BIN_EXE_webuse-rs"))
            .current_dir(project)
            .arg("crawl")
            .args(args)
            .env_remove("WEBUSE_EXECUTION_ID")
            .env_remove("WEBUSE_CHECKPOINT_PATH")
            .output()
    })
    .await??)
}
fn successful(output: &Output) {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}
fn output_items(path: &Path, extension: &str) -> Result<Vec<String>> {
    Ok(match extension {
        "jsonl" => std::fs::read_to_string(path)?
            .lines()
            .map(|s| {
                serde_json::from_str::<Value>(s).unwrap()["title"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect(),
        "csv" => csv::Reader::from_path(path)?
            .deserialize::<std::collections::BTreeMap<String, String>>()
            .map(|row| row.unwrap()["title"].clone())
            .collect(),
        _ => {
            let db = rusqlite::Connection::open(path)?;
            db.prepare("SELECT data FROM items ORDER BY id")?
                .query_map([], |r| r.get::<_, String>(0))?
                .map(|r| {
                    serde_json::from_str::<Value>(&r.unwrap()).unwrap()["title"]
                        .as_str()
                        .unwrap()
                        .to_owned()
                })
                .collect()
        }
    })
}
fn checkpoint(project: &Path) -> Result<Value> {
    let path = std::fs::read_dir(project.join(".webuse/state"))?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .find(|path| path.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    Ok(serde_json::from_slice(&std::fs::read(path)?)?)
}

#[tokio::test]
async fn all_spiders_share_budget_output_and_resume_progress() -> Result<()> {
    let server = Server::start().await?;
    for extension in ["jsonl", "csv", "sqlite3"] {
        let directory = tempdir()?;
        let page = json!({"default":{"extract":{"page":{"fields":{"title":"h1"}}}}});
        // Registration order is significant: z must execute before a.
        let project = json!({"name":"demo","cron":"","crawl_command":"","llm":{},
        "log":{"file":"logs/crawl.log","append":true},
        "spiders":{
            "z":{"start_urls":[format!("{}/1",server.url),format!("{}/2",server.url)],"concurrency":1,"pages":page,
                "pipelines":[{"type":"jsonl","path":"data/{execution_id}/z.jsonl"}]},
            "a":{"start_urls":[format!("{}/3",server.url)],"pages":page}
        }});
        std::fs::write(
            directory.path().join("webuse.yaml"),
            serde_json::to_vec(&project)?,
        )?;
        let output = format!("items.{extension}");
        if extension != "sqlite3" {
            std::fs::write(directory.path().join(&output), "old contents")?;
        }
        let count = server.requests.lock().unwrap().len();
        let first = cli(directory.path(), &["--max-requests", "1", "-o", &output]).await?;
        successful(&first);
        assert_eq!(
            output_items(&directory.path().join(&output), extension)?,
            ["/1"]
        );
        let initial = checkpoint(directory.path())?;
        let id = initial["execution_id"].as_str().unwrap();
        assert!(directory.path().join(format!("data/{id}/z.jsonl")).exists());
        if extension == "jsonl" {
            let legacy = directory.path().join("state");
            std::fs::rename(directory.path().join(".webuse/state"), &legacy)?;
            for entry in std::fs::read_dir(&legacy)? {
                let path = entry?.path();
                if path.extension().is_some_and(|ext| ext == "json") {
                    let data = std::fs::read_to_string(&path)?;
                    std::fs::write(path, data.replace(".webuse/state/", "state/"))?;
                }
            }
        }
        for _ in 0..2 {
            successful(
                &cli(
                    directory.path(),
                    &["--max-requests", "1", "--resume", "-o", &output],
                )
                .await?,
            );
        }
        successful(&cli(directory.path(), &["--resume", "-o", &output]).await?);
        assert_eq!(
            output_items(&directory.path().join(&output), extension)?,
            ["/1", "/2", "/3"]
        );
        assert_eq!(
            &server.requests.lock().unwrap()[count..],
            ["/1", "/2", "/3"]
        );
        let saved = checkpoint(directory.path())?;
        assert_eq!(saved["execution_id"], initial["execution_id"]);
        assert_eq!(saved["completed"], json!(["z", "a"]));
        assert_eq!(
            std::fs::read_to_string(directory.path().join(format!("data/{id}/z.jsonl")))?
                .lines()
                .count(),
            2
        );
        assert!(
            std::fs::read_to_string(directory.path().join("logs/crawl.log"))?
                .contains("request_before_downloader")
        );
        // A normal run resets -o rather than appending to the previous execution.
        successful(&cli(directory.path(), &["--max-requests", "1", "-o", &output]).await?);
        assert_eq!(
            output_items(&directory.path().join(&output), extension)?,
            ["/1"]
        );
        assert_ne!(
            checkpoint(directory.path())?["execution_id"],
            initial["execution_id"]
        );
    }
    Ok(())
}

#[tokio::test]
async fn invalid_cli_options_fail_without_fetching_or_touching_output() -> Result<()> {
    let directory = tempdir()?;
    std::fs::write(
        directory.path().join("webuse.yaml"),
        "spiders:\n  books:\n    start_urls: https://never-fetch.test/\n",
    )?;
    let output = directory.path().join("keep.txt");
    std::fs::write(&output, "keep")?;
    for (args, message) in [
        (vec!["-o", "keep.txt"], "unsupported output extension"),
        (vec!["--max-requests", "0"], "positive"),
        (vec!["--resume", "--state", "redis://localhost"], "SQLite"),
        (vec!["--spider", "missing"], "unknown spider"),
    ] {
        let result = cli(directory.path(), &args).await?;
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains(message));
        assert_eq!(std::fs::read_to_string(&output)?, "keep");
        assert!(!directory.path().join(".webuse/state").exists());
    }
    Ok(())
}

#[tokio::test]
async fn resume_detects_replaced_request_checkpoint() -> Result<()> {
    let server = Server::start().await?;
    let directory = tempdir()?;
    std::fs::write(
        directory.path().join("webuse.yaml"),
        serde_json::to_vec(
            &json!({"spiders":{"books":{"start_urls":[format!("{}/1",server.url),format!("{}/2",server.url)],"concurrency":1}}}),
        )?,
    )?;
    successful(&cli(directory.path(), &["--max-requests", "1"]).await?);
    let db = rusqlite::Connection::open(directory.path().join(".webuse/state/request.sqlite"))?;
    db.execute("UPDATE rust_crawl_runs SET run_id='replaced'", [])?;
    let result = cli(directory.path(), &["--resume"]).await?;
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("checkpoint was replaced"));
    assert_eq!(server.requests.lock().unwrap().len(), 1);
    Ok(())
}
