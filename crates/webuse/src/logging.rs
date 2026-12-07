use std::{collections::BTreeMap, path::Path};

use anyhow::{Context, Result, bail};
use serde_json::Value;
use tokio::{
    io::{AsyncWrite, AsyncWriteExt},
    sync::Mutex,
};

use crate::{Event, config::resolve_path};

/// Plain execution logs; never serialize request options or credentials.
pub struct Logger {
    writer: Mutex<Box<dyn AsyncWrite + Unpin + Send>>,
    level: u8,
}
impl Logger {
    pub async fn open(config: &BTreeMap<String, Value>, base: &Path) -> Result<Self> {
        let level = match config
            .get("level")
            .and_then(Value::as_str)
            .unwrap_or("info")
            .to_ascii_lowercase()
            .as_str()
        {
            "trace" => 0,
            "debug" => 10,
            "info" => 20,
            "warning" | "warn" => 30,
            "error" => 40,
            "critical" => 50,
            _ => bail!("invalid log.level"),
        };
        let destination = config
            .get("file")
            .map(|v| v.as_str().context("log.file must be a string"))
            .transpose()?
            .unwrap_or("stderr");
        let writer: Box<dyn AsyncWrite + Unpin + Send> = match destination {
            "stdout" => Box::new(tokio::io::stdout()),
            "stderr" => Box::new(tokio::io::stderr()),
            path => {
                let path = resolve_path(base, Path::new(path));
                if let Some(parent) = path.parent() {
                    tokio::fs::create_dir_all(parent).await?;
                }
                let append = config
                    .get("append")
                    .map(|v| v.as_bool().context("log.append must be a boolean"))
                    .transpose()?
                    .unwrap_or(true);
                Box::new(
                    tokio::fs::OpenOptions::new()
                        .create(true)
                        .write(true)
                        .append(append)
                        .truncate(!append)
                        .open(path)
                        .await?,
                )
            }
        };
        Ok(Self {
            writer: Mutex::new(writer),
            level,
        })
    }
    pub async fn event(&self, event: &Event) -> Result<()> {
        let (level, label) = match event.name {
            "request_error" | "parse_error" | "pipeline_error" => (40, "ERROR"),
            "request_before_downloader" | "request_after_downloader" | "request_skipped" => {
                (20, "INFO")
            }
            _ => return Ok(()),
        };
        if level < self.level {
            return Ok(());
        }
        let url = event.data["url"].as_str().unwrap_or("");
        let reason = event
            .data
            .get("reason")
            .or_else(|| event.data.get("error"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let line = format!(
            "{} {label} {} {url} {reason}\n",
            chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now()).to_rfc3339(),
            event.name
        );
        let mut writer = self.writer.lock().await;
        writer.write_all(line.as_bytes()).await?;
        writer.flush().await?;
        Ok(())
    }
}
