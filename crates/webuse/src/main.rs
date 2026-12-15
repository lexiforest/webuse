use std::{
    collections::BTreeMap,
    io::IsTerminal,
    path::{Path, PathBuf},
    sync::Arc,
};

use anyhow::{Context, Result, ensure};
use async_trait::async_trait;
use clap::{Parser, Subcommand};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha1::{Digest, Sha1};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use tokio_util::sync::CancellationToken;
use webuse::{
    Crawler, Event, HyperTransport, Observer, Pipeline, Project,
    engine::RunOptions,
    execution,
    logging::Logger,
    pipeline,
    state::{RedisQueue, RedisSeen},
};

#[derive(Clone, Deserialize, Serialize)]
struct CheckpointState {
    path: PathBuf,
    namespace: String,
    run_id: String,
}
#[derive(Deserialize, Serialize)]
struct Checkpoint {
    spiders: Vec<String>,
    execution_id: String,
    completed: Vec<String>,
    failed: bool,
    checkpoints: BTreeMap<String, CheckpointState>,
    #[serde(skip)]
    path: PathBuf,
    #[serde(skip)]
    restored: bool,
}
impl Checkpoint {
    async fn load(project: &Path, names: Vec<String>, resume: bool) -> Result<Self> {
        let digest = format!("{:x}", Sha1::digest(serde_json::to_vec(&names)?));
        let path = match std::env::var_os("WEBUSE_CHECKPOINT_PATH") {
            Some(value) => PathBuf::from(value),
            None => {
                let path = project.join(format!(".webuse/state/rust-crawl-{}.json", &digest[..16]));
                webuse::dedupe::migrate_state_file(&path)?;
                path
            }
        };
        if resume && tokio::fs::try_exists(&path).await? {
            let mut saved: Self = serde_json::from_slice(&tokio::fs::read(&path).await?)?;
            ensure!(
                saved.spiders == names,
                "Restore the original registered spiders before resuming"
            );
            execution::validate_id(&saved.execution_id)?;
            saved.path = path;
            saved.restored = true;
            return Ok(saved);
        }
        let checkpoint = Self {
            spiders: names,
            execution_id: execution::execution_id(&execution::new_id())?,
            completed: vec![],
            failed: false,
            checkpoints: BTreeMap::new(),
            path,
            restored: false,
        };
        if !resume {
            checkpoint.write().await?;
        }
        Ok(checkpoint)
    }
    async fn write(&self) -> Result<()> {
        let path = self.path.clone();
        let bytes = serde_json::to_vec(self)?;
        tokio::task::spawn_blocking(move || -> Result<()> {
            use std::io::Write;
            let parent = path
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new("."));
            std::fs::create_dir_all(parent)?;
            let mut file = tempfile::NamedTempFile::new_in(parent)?;
            file.write_all(&bytes)?;
            file.persist(path)?;
            Ok(())
        })
        .await?
    }
}

struct Output {
    log: Arc<Logger>,
    stdout: Mutex<tokio::io::Stdout>,
    pretty: bool,
    output: Option<Arc<dyn Pipeline>>,
    checkpoint: Arc<Mutex<Checkpoint>>,
    name: String,
}
#[async_trait]
impl Observer for Output {
    async fn send(&self, event: Event) -> Result<()> {
        self.log.event(&event).await?;
        if event.name == "checkpoint_ready" {
            let state: CheckpointState = serde_json::from_value(event.data)?;
            let mut checkpoint = self.checkpoint.lock().await;
            checkpoint.checkpoints.insert(self.name.clone(), state);
            checkpoint.write().await?;
        } else if event.name == "item_processed" {
            let item = &event.data["item"];
            if let Some(output) = &self.output {
                output.process(item.clone()).await?;
            }
            let mut bytes = if self.pretty {
                serde_json::to_vec_pretty(item)?
            } else {
                serde_json::to_vec(item)?
            };
            bytes.push(b'\n');
            let mut stdout = self.stdout.lock().await;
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
        /// Registered spider (default: all, in registration order).
        #[arg(long)]
        spider: Option<String>,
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
        /// Resume unfinished requests from the latest SQLite checkpoint.
        #[arg(long)]
        resume: bool,
    },
}

async fn crawl(command: Command, cancellation: CancellationToken) -> Result<i32> {
    let Command::Crawl {
        project,
        spider,
        concurrency,
        max_requests,
        state,
        state_prefix,
        output,
        resume,
    } = command;
    ensure!(max_requests != Some(0), "--max-requests must be positive");
    ensure!(
        !(resume && state.is_some()),
        "--resume requires SQLite request state; --state Redis is unsupported"
    );
    if let Some(url) = &state {
        ensure!(
            url.starts_with("redis://"),
            "--state requires a redis:// URL"
        );
    }
    let project = tokio::fs::canonicalize(project).await?;
    let settings = Project::load(&project).await?;
    let names = match spider {
        Some(name) => vec![name],
        None => settings.spiders.keys().cloned().collect(),
    };
    ensure!(
        !names.is_empty(),
        "project config must define a non-empty spiders section"
    );
    let transport = Arc::new(HyperTransport::default());
    // Validate every selected spider before creating outputs or replacing checkpoints.
    let mut configs = Vec::new();
    for name in &names {
        let mut config = settings.spider(name, &project).await?;
        config.name = Some(name.clone());
        if let Some(value) = concurrency {
            config.concurrency = value;
        }
        Crawler::new(config.clone(), &project, transport.clone())?;
        configs.push(config);
    }
    let output_kind = output
        .as_ref()
        .map(|path| -> Result<&str> {
            Ok(
                match path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str()
                {
                    "jsonl" => "jsonl",
                    "csv" => "csv",
                    "sqlite" | "sqlite3" | "db" => "sqlite",
                    _ => anyhow::bail!(
                        "unsupported output extension; use .jsonl, .csv, .sqlite, .sqlite3 or .db"
                    ),
                },
            )
        })
        .transpose()?;
    let mut saved = Checkpoint::load(&project, names.clone(), resume).await?;
    if saved.restored {
        let old = project.join("state/request.sqlite");
        let new = project.join(".webuse/state/request.sqlite");
        if old.try_exists()? != new.try_exists()? {
            for (name, config) in names.iter().zip(&configs) {
                if let Some(entry) = saved.checkpoints.get_mut(name)
                    && entry.path == old
                    && config.dedupe.settings(&project, Some(name)).path == new
                {
                    entry.path = new.clone();
                }
            }
        }
    }
    let execution_id = saved.execution_id.clone();
    let log = Arc::new(Logger::open(&settings.log, &project).await?);
    let expected = saved.checkpoints.clone();
    let restored = saved.restored;
    let checkpoint = Arc::new(Mutex::new(saved));
    let output = if let Some(path) = output {
        let path = std::path::absolute(execution::output_path(&path, &execution_id))?;
        let kind = output_kind.unwrap();
        let mut spec = json!({"type":kind, "path":path});
        if kind == "sqlite" {
            if !resume && tokio::fs::try_exists(&path).await? {
                tokio::fs::remove_file(&path).await?;
            }
        } else {
            spec["append"] = resume.into();
        }
        Some(pipeline::create_for_run(
            &serde_json::from_value(spec)?,
            &project,
            transport.clone(),
            &execution_id,
            &execution_id,
        )?)
    } else {
        None
    };
    if let Some(output) = &output {
        output.open().await?;
    }
    let result = async {
        let mut remaining = max_requests;
        for (name, mut config) in names.into_iter().zip(configs) {
            if checkpoint.lock().await.completed.contains(&name) { continue; }
            if remaining == Some(0) { break; }
            if let Some(limit) = remaining { config.max_requests = Some(limit); }
            let previous = expected.get(&name);
            if let Some(previous) = previous {
                let current = config.dedupe.settings(&project, Some(&name));
                ensure!(current.path == previous.path && current.namespace.as_deref() == Some(&previous.namespace), "The execution checkpoint was replaced; cannot resume this execution");
            }
            let mut crawler = Crawler::new(config, &project, transport.clone())?;
            if let Some(url) = &state {
                crawler.queue = Some(Arc::new(RedisQueue::connect(url, format!("{state_prefix}:{name}:queue")).await?));
                crawler.seen = Some(Arc::new(RedisSeen::connect(url, format!("{state_prefix}:{name}:seen")).await?));
            }
            crawler.observer = Arc::new(Output { log: log.clone(), stdout: Mutex::new(tokio::io::stdout()), pretty: std::io::stdout().is_terminal(), output: output.clone(), checkpoint: checkpoint.clone(), name: name.clone() });
            let current = crawler.run_with_options(cancellation.clone(), RunOptions {
                        resume: resume && (!restored || previous.is_some()),
                execution_id: Some(execution_id.clone()),
                expected_run_id: previous.map(|state| state.run_id.clone()),
            }).await.context("crawl failed")?;
            eprintln!("{}", json!({"spider":name,"stats":current.stats,"errors":current.errors,"reason":current.close_reason.as_deref().unwrap_or("finished"),"execution_id":current.execution_id}));
            let mut saved = checkpoint.lock().await;
            saved.failed |= !current.errors.is_empty();
            if !current.checkpoint_pending && current.close_reason.as_deref() != Some("cancelled") { saved.completed.push(name); }
            saved.write().await?;
            if current.close_reason.as_deref() == Some("cancelled") { return Ok(130); }
            if let Some(value) = &mut remaining { *value = value.saturating_sub(current.stats.queued); }
        }
        Ok(if checkpoint.lock().await.failed { 1 } else { 0 })
    }.await;
    if let Some(output) = &output
        && let Err(cleanup) = output.close().await
    {
        return match result {
            Err(error) => Err(error.context(format!("output cleanup also failed: {cleanup:#}"))),
            Ok(_) => Err(cleanup),
        };
    }
    result
}

#[tokio::main]
async fn main() -> Result<()> {
    let cancellation = CancellationToken::new();
    let signal = cancellation.clone();
    let interrupt = tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            signal.cancel();
        }
    });
    let result = crawl(Cli::parse().command, cancellation).await;
    interrupt.abort();
    let code = result?;
    if code != 0 {
        std::process::exit(code);
    }
    Ok(())
}
