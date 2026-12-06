use std::{path::PathBuf, sync::Arc};

use anyhow::{Context, Result};
use async_trait::async_trait;
use clap::{Parser, Subcommand};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use tokio_util::sync::CancellationToken;
use webuse::{
    Crawler, Event, HyperTransport, Observer, Project,
    state::{RedisQueue, RedisSeen},
};

struct JsonlOutput(Mutex<tokio::io::Stdout>);
#[async_trait]
impl Observer for JsonlOutput {
    async fn send(&self, event: Event) -> Result<()> {
        if event.name == "item_processed" {
            let mut bytes = serde_json::to_vec(&event.data["item"])?;
            bytes.push(b'\n');
            let mut stdout = self.0.lock().await;
            stdout.write_all(&bytes).await?;
            stdout.flush().await?;
        }
        Ok(())
    }
}

#[derive(Parser)]
#[command(
    name = "webuse-rs",
    about = "Rust runtime for declarative Webuse projects"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}
#[derive(Subcommand)]
enum Command {
    Crawl {
        #[arg(default_value = ".")]
        project: PathBuf,
        #[arg(long)]
        spider: String,
        #[arg(long)]
        concurrency: Option<usize>,
        #[arg(long)]
        max_requests: Option<usize>,
        #[arg(long)]
        state: Option<String>,
        #[arg(long, default_value = "webuse:rust")]
        state_prefix: String,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let Cli {
        command:
            Command::Crawl {
                project,
                spider,
                concurrency,
                max_requests,
                state,
                state_prefix,
                output,
            },
    } = Cli::parse();
    let project = tokio::fs::canonicalize(project).await?;
    let settings = Project::load(&project).await?;
    let mut config = settings.spider(&spider, &project).await?;
    if let Some(value) = concurrency {
        config.concurrency = value;
    }
    if let Some(value) = max_requests {
        config.max_requests = Some(value);
    }
    if let Some(path) = output {
        let kind = match path.extension().and_then(|ext| ext.to_str()) {
            Some("csv") => "csv",
            Some("sqlite") | Some("db") => "sqlite",
            _ => "jsonl",
        };
        let path = std::path::absolute(path)?;
        let mut pipelines = config.pipelines.as_slice().to_vec();
        pipelines.push(serde_json::from_value(
            serde_json::json!({"type":kind,"path":path}),
        )?);
        config.pipelines = pipelines;
    }
    let mut crawler = Crawler::new(config, &project, Arc::new(HyperTransport::default()))?;
    crawler.observer = Arc::new(JsonlOutput(Mutex::new(tokio::io::stdout())));
    if let Some(url) = state {
        crawler.queue =
            Arc::new(RedisQueue::connect(&url, format!("{state_prefix}:{spider}:queue")).await?);
        crawler.seen =
            Arc::new(RedisSeen::connect(&url, format!("{state_prefix}:{spider}:seen")).await?);
    }
    let cancellation = CancellationToken::new();
    let signal = cancellation.clone();
    let interrupt = tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            signal.cancel();
        }
    });
    let result = crawler.run(cancellation).await;
    interrupt.abort();
    let result = result.context("crawl failed")?;
    eprintln!(
        "{}",
        serde_json::to_string(
            &serde_json::json!({"stats":result.stats,"errors":result.errors,"reason":result.close_reason.as_deref().unwrap_or("finished")})
        )?
    );
    if result.close_reason.as_deref() == Some("cancelled") {
        std::process::exit(130);
    }
    if !result.errors.is_empty() {
        std::process::exit(1);
    }
    Ok(())
}
