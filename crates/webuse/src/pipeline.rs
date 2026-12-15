use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex as StdMutex, Weak},
};

use anyhow::{Context, Result, bail, ensure};
use async_trait::async_trait;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use tokio::{
    fs::{self, File, OpenOptions},
    io::AsyncWriteExt,
    sync::Mutex,
};

use crate::{
    config::resolve_path,
    dedupe::{Window, run_window, utc},
    execution,
    model::{Request, RequestOptions},
    transport::Transport,
};

#[async_trait]
pub trait Pipeline: Send + Sync {
    async fn open(&self) -> Result<()> {
        Ok(())
    }
    /// Calls overlap across workers. None drops the item; locks belong to the sink.
    async fn process(&self, item: Value) -> Result<Option<Value>>;
    async fn process_in(
        &self,
        item: Value,
        _transaction: &mut ItemTransaction,
    ) -> Result<Option<Value>> {
        self.process(item).await
    }
    async fn close(&self) -> Result<()> {
        Ok(())
    }
}

#[async_trait]
pub(crate) trait Receipt: Send + Sync {
    async fn commit(&self) -> Result<()>;
}

/// Reservations release on drop, including errors, dropped items and cancellation.
#[derive(Default)]
pub struct ItemTransaction(pub(crate) Vec<Box<dyn Receipt>>);
impl ItemTransaction {
    pub async fn commit(&self) -> Result<()> {
        for receipt in &self.0 {
            receipt.commit().await?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum PipelineSpec {
    Name(String),
    Config(PipelineConfig),
}

fn append() -> bool {
    true
}
fn table() -> String {
    "items".into()
}
fn urls_field() -> String {
    "asset_urls".into()
}
fn output_field() -> String {
    "assets".into()
}
fn post() -> String {
    "POST".into()
}
fn get() -> String {
    "GET".into()
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum PipelineConfig {
    Dedupe {
        path: Option<PathBuf>,
        #[serde(default = "run_window")]
        within: String,
        #[serde(default = "utc")]
        timezone: String,
    },
    Jsonl {
        #[serde(default)]
        path: Option<PathBuf>,
        #[serde(default = "append")]
        append: bool,
    },
    Csv {
        #[serde(default)]
        path: Option<PathBuf>,
        #[serde(default = "append")]
        append: bool,
        fieldnames: Option<Vec<String>>,
    },
    Sqlite {
        #[serde(default)]
        path: Option<PathBuf>,
        #[serde(default = "table")]
        table: String,
    },
    Webhook {
        url: String,
        #[serde(default = "post")]
        method: String,
        #[serde(default)]
        headers: std::collections::BTreeMap<String, String>,
        timeout: Option<f64>,
        success_statuses: Option<Vec<u16>>,
        #[serde(default = "append")]
        fail_on_error: bool,
    },
    Assets {
        #[serde(default)]
        directory: Option<PathBuf>,
        #[serde(default = "urls_field")]
        urls_field: String,
        #[serde(default = "output_field")]
        output_field: String,
        #[serde(default = "get")]
        method: String,
        #[serde(default)]
        headers: std::collections::BTreeMap<String, String>,
        timeout: Option<f64>,
        success_statuses: Option<Vec<u16>>,
        #[serde(default = "append")]
        fail_on_error: bool,
        #[serde(default = "append")]
        skip_existing: bool,
    },
}

pub fn create(
    spec: &PipelineSpec,
    base: &Path,
    transport: Arc<dyn Transport>,
) -> Result<Arc<dyn Pipeline>> {
    let run = execution::new_id();
    create_for_run(spec, base, transport, &run, &execution::execution_id(&run)?)
}

pub fn create_for_run(
    spec: &PipelineSpec,
    base: &Path,
    transport: Arc<dyn Transport>,
    run_id: &str,
    execution_id: &str,
) -> Result<Arc<dyn Pipeline>> {
    let config = match spec {
        PipelineSpec::Config(config) => config.clone(),
        PipelineSpec::Name(name) => serde_json::from_value(json!({"type":name}))
            .context("unknown pipeline or missing options")?,
    };
    let path = |value: Option<PathBuf>, default: &str| {
        resolve_path(
            base,
            &execution::output_path(&value.unwrap_or_else(|| default.into()), execution_id),
        )
    };
    Ok(match config {
        PipelineConfig::Dedupe {
            path: value,
            within,
            timezone,
        } => Arc::new(crate::item_dedupe::DedupePipeline::new(
            path(value, ".webuse/state/item.sqlite"),
            Window::new(&within, &timezone, run_id)?,
        )),
        PipelineConfig::Jsonl {
            path: value,
            append,
        } => Arc::new(FilePipeline::new(
            path(value, "data/{execution_id}/items.jsonl"),
            append,
            FileKind::Jsonl,
            None,
        )),
        PipelineConfig::Csv {
            path: value,
            append,
            fieldnames,
        } => Arc::new(FilePipeline::new(
            path(value, "items.csv"),
            append,
            FileKind::Csv,
            fieldnames,
        )),
        PipelineConfig::Sqlite { path: value, table } => {
            ensure!(
                regex::Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*$")?.is_match(&table),
                "invalid SQLite table name"
            );
            Arc::new(SqlitePipeline {
                path: path(value, "items.sqlite"),
                table,
                connection: Arc::new(Mutex::new(None)),
            })
        }
        PipelineConfig::Webhook {
            url,
            method,
            headers,
            timeout,
            success_statuses,
            fail_on_error,
        } => {
            crate::policy::normalize_url(&url)?;
            method.parse::<hyper::Method>()?;
            let options = RequestOptions {
                headers,
                timeout,
                allow_redirects: Some(false),
                ..Default::default()
            };
            options.validate()?;
            Arc::new(WebhookPipeline {
                transport,
                url,
                method,
                options,
                success_statuses,
                fail_on_error,
            })
        }
        PipelineConfig::Assets {
            directory,
            urls_field,
            output_field,
            method,
            headers,
            timeout,
            success_statuses,
            fail_on_error,
            skip_existing,
        } => {
            method.parse::<hyper::Method>()?;
            let options = RequestOptions {
                headers,
                timeout,
                ..Default::default()
            };
            options.validate()?;
            Arc::new(AssetPipeline {
                transport,
                directory: path(directory, "assets"),
                urls_field,
                output_field,
                method,
                options,
                success_statuses,
                fail_on_error,
                skip_existing,
                locks: StdMutex::new(HashMap::new()),
            })
        }
    })
}

enum FileKind {
    Jsonl,
    Csv,
}
struct FileState {
    file: Option<File>,
    fields: Option<Vec<String>>,
    write_header: bool,
}
pub struct FilePipeline {
    path: PathBuf,
    append: bool,
    kind: FileKind,
    state: Mutex<FileState>,
}
impl FilePipeline {
    fn new(path: PathBuf, append: bool, kind: FileKind, fields: Option<Vec<String>>) -> Self {
        Self {
            path,
            append,
            kind,
            state: Mutex::new(FileState {
                file: None,
                fields,
                write_header: true,
            }),
        }
    }
}
fn csv_value(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(value) => value.clone(),
        _ => value.to_string(),
    }
}
async fn parent(path: &Path) -> Result<()> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent).await?;
    }
    Ok(())
}
#[async_trait]
impl Pipeline for FilePipeline {
    async fn open(&self) -> Result<()> {
        parent(&self.path).await?;
        let mut state = self.state.lock().await;
        state.write_header = !self.append
            || fs::metadata(&self.path)
                .await
                .map(|m| m.len() == 0)
                .unwrap_or(true);
        state.file = Some(
            OpenOptions::new()
                .create(true)
                .write(true)
                .append(self.append)
                .truncate(!self.append)
                .open(&self.path)
                .await?,
        );
        Ok(())
    }
    async fn process(&self, item: Value) -> Result<Option<Value>> {
        let object = item
            .as_object()
            .context("pipeline items must be JSON objects")?;
        let mut state = self.state.lock().await;
        let bytes = match self.kind {
            FileKind::Jsonl => {
                let mut bytes = serde_json::to_vec(&item)?;
                bytes.push(b'\n');
                bytes
            }
            FileKind::Csv => {
                let fields = state
                    .fields
                    .get_or_insert_with(|| object.keys().cloned().collect())
                    .clone();
                let mut writer = csv::WriterBuilder::new()
                    .terminator(csv::Terminator::CRLF)
                    .from_writer(Vec::new());
                if state.write_header {
                    writer.write_record(&fields)?;
                }
                writer.write_record(
                    fields
                        .iter()
                        .map(|key| object.get(key).map(csv_value).unwrap_or_default()),
                )?;
                writer.into_inner()?
            }
        };
        let file = state.file.as_mut().context("pipeline is not open")?;
        file.write_all(&bytes).await?;
        file.flush().await?;
        state.write_header = false;
        Ok(Some(item))
    }
    async fn close(&self) -> Result<()> {
        if let Some(mut file) = self.state.lock().await.file.take() {
            file.flush().await?;
        }
        Ok(())
    }
}

pub struct SqlitePipeline {
    path: PathBuf,
    table: String,
    connection: Arc<Mutex<Option<Connection>>>,
}
#[async_trait]
impl Pipeline for SqlitePipeline {
    async fn open(&self) -> Result<()> {
        parent(&self.path).await?;
        let path = self.path.clone();
        let table = self.table.clone();
        let connection = tokio::task::spawn_blocking(move || -> Result<Connection> {
            let connection = Connection::open(path)?;
            connection.execute_batch(&format!("CREATE TABLE IF NOT EXISTS {table} (
                id INTEGER PRIMARY KEY AUTOINCREMENT, item_type TEXT, data TEXT NOT NULL, created_at TEXT NOT NULL)"))?;
            Ok(connection)
        }).await??;
        *self.connection.lock().await = Some(connection);
        Ok(())
    }
    async fn process(&self, item: Value) -> Result<Option<Value>> {
        // Acquire before spawning: at most one blocking operation per connection,
        // including after cancellation of the waiting async caller.
        let connection = self.connection.clone().lock_owned().await;
        let data = serde_json::to_string(&item)?;
        let item_type = item
            .get("_type")
            .and_then(Value::as_str)
            .unwrap_or("item")
            .to_owned();
        let table = self.table.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            connection.as_ref().context("pipeline is not open")?.execute(
                &format!("INSERT INTO {table} (item_type, data, created_at) VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"),
                rusqlite::params![item_type, data])?;
            Ok(())
        }).await??;
        Ok(Some(item))
    }
    async fn close(&self) -> Result<()> {
        let mut connection = self.connection.clone().lock_owned().await;
        tokio::task::spawn_blocking(move || -> Result<()> {
            if let Some(value) = connection.take() {
                value.close().map_err(|(_, error)| error)?;
            }
            Ok(())
        })
        .await??;
        Ok(())
    }
}

pub struct WebhookPipeline {
    transport: Arc<dyn Transport>,
    url: String,
    method: String,
    options: RequestOptions,
    success_statuses: Option<Vec<u16>>,
    fail_on_error: bool,
}
fn success(status: u16, allowed: &Option<Vec<u16>>) -> bool {
    allowed
        .as_ref()
        .map(|values| values.contains(&status))
        .unwrap_or((200..300).contains(&status))
}
#[async_trait]
impl Pipeline for WebhookPipeline {
    async fn process(&self, item: Value) -> Result<Option<Value>> {
        let mut request = Request::get(&self.url);
        request.method = self.method.clone();
        request.options = self.options.clone();
        request.options.json = Some(item.clone());
        let response = self.transport.execute(request).await?;
        ensure!(
            !self.fail_on_error || success(response.status, &self.success_statuses),
            "webhook {} returned HTTP {}",
            self.url,
            response.status
        );
        Ok(Some(item))
    }
}

pub struct AssetPipeline {
    transport: Arc<dyn Transport>,
    directory: PathBuf,
    urls_field: String,
    output_field: String,
    method: String,
    options: RequestOptions,
    success_statuses: Option<Vec<u16>>,
    fail_on_error: bool,
    skip_existing: bool,
    locks: StdMutex<HashMap<String, Weak<Mutex<()>>>>,
}
impl AssetPipeline {
    async fn download(&self, url: &str) -> Result<Value> {
        let parsed = url::Url::parse(url)?;
        let suffix = Path::new(parsed.path())
            .extension()
            .and_then(|s| s.to_str())
            .filter(|s| {
                !s.is_empty() && s.len() <= 16 && s.chars().all(|c| c.is_ascii_alphanumeric())
            });
        let name = format!(
            "{:x}{}",
            Sha1::digest(url.as_bytes()),
            suffix
                .map(|s| format!(".{}", s.to_lowercase()))
                .unwrap_or_default()
        );
        let lock = {
            let mut locks = self.locks.lock().unwrap();
            locks.retain(|_, value| value.strong_count() > 0);
            match locks.get(&name).and_then(Weak::upgrade) {
                Some(lock) => lock,
                None => {
                    let lock = Arc::new(Mutex::new(()));
                    locks.insert(name.clone(), Arc::downgrade(&lock));
                    lock
                }
            }
        };
        let _guard = lock.lock().await;
        let path = self.directory.join(&name);
        let cached = self.skip_existing && fs::try_exists(&path).await?;
        let content = if cached {
            fs::read(&path).await?
        } else {
            let mut request = Request::get(url);
            request.method = self.method.clone();
            request.options = self.options.clone();
            let response = self.transport.execute(request).await?;
            if !success(response.status, &self.success_statuses) {
                if self.fail_on_error {
                    bail!("asset {url} returned HTTP {}", response.status);
                }
                return Ok(
                    json!({"url":url,"path":null,"checksum":null,"size":0,"status":response.status}),
                );
            }
            // Publish only completed writes; cancelled writes cannot become cached assets.
            let directory = self.directory.clone();
            let temporary = tokio::task::spawn_blocking(move || {
                tempfile::NamedTempFile::new_in(directory).map(|file| file.into_temp_path())
            })
            .await??;
            let mut file = File::create(&temporary).await?;
            file.write_all(&response.body).await?;
            file.flush().await?;
            drop(file);
            fs::rename(&temporary, &path).await?;
            response.body.to_vec()
        };
        Ok(
            json!({"url":url,"path":name,"checksum":format!("{:x}",Sha1::digest(&content)),
            "size":content.len(),"status":if cached {"cached"} else {"downloaded"}}),
        )
    }
}
#[async_trait]
impl Pipeline for AssetPipeline {
    async fn open(&self) -> Result<()> {
        fs::create_dir_all(&self.directory).await?;
        Ok(())
    }
    async fn process(&self, mut item: Value) -> Result<Option<Value>> {
        let urls = match item.get(&self.urls_field) {
            None | Some(Value::Null) => vec![],
            Some(Value::String(url)) => vec![url.clone()],
            Some(Value::Array(values)) => values
                .iter()
                .map(|v| {
                    v.as_str()
                        .context("asset URLs must be strings")
                        .map(str::to_owned)
                })
                .collect::<Result<Vec<_>>>()?,
            _ => bail!("asset URLs must be a string or an array"),
        };
        if !urls.is_empty() {
            let mut assets = Vec::new();
            for url in urls {
                assets.push(self.download(&url).await?);
            }
            item.as_object_mut()
                .context("pipeline items must be objects")?
                .insert(self.output_field.clone(), assets.into());
        }
        Ok(Some(item))
    }
}
