//! Time windows and durable request lifecycle. Rust records use separate tables
//! because request serialization and fingerprints are not a Python storage ABI.
use std::{
    collections::HashMap,
    fs::OpenOptions,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use tokio::sync::Mutex;

use crate::{config::resolve_path, model::Request};

pub(crate) fn run_window() -> String {
    "run".into()
}
pub(crate) fn utc() -> String {
    "UTC".into()
}
fn request_path() -> PathBuf {
    ".webuse/state/request.sqlite".into()
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum Dedupe {
    Enabled(bool),
    Window(RequestDedupeConfig),
}
impl Default for Dedupe {
    fn default() -> Self {
        Self::Enabled(true)
    }
}
impl Dedupe {
    pub fn enabled(&self) -> bool {
        !matches!(self, Self::Enabled(false))
    }
    pub fn settings(&self, base: &Path, name: Option<&str>) -> RequestDedupeConfig {
        let mut config = match self {
            Self::Window(config) => config.clone(),
            _ => RequestDedupeConfig::default(),
        };
        config.path = resolve_path(base, &config.path);
        config
            .namespace
            .get_or_insert_with(|| name.unwrap_or("default").into());
        config
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct RequestDedupeConfig {
    pub within: String,
    pub timezone: String,
    pub path: PathBuf,
    pub namespace: Option<String>,
}
impl Default for RequestDedupeConfig {
    fn default() -> Self {
        Self {
            within: run_window(),
            timezone: utc(),
            path: request_path(),
            namespace: None,
        }
    }
}

#[derive(Clone)]
pub struct Window {
    within: String,
    zone: Tz,
    seconds: Option<u64>,
    pub run: String,
}
impl Window {
    pub fn new(within: &str, timezone: &str, run: &str) -> Result<Self> {
        let zone = timezone
            .parse::<Tz>()
            .map_err(|_| anyhow::anyhow!("timezone must be an IANA timezone name"))?;
        let seconds = if matches!(within, "run" | "hour" | "day") {
            None
        } else {
            let valid = regex::Regex::new(r"^[1-9][0-9]*[smhd]$")?;
            ensure!(
                valid.is_match(within),
                "within must be run, hour, day, or a duration such as 1h or 24h"
            );
            let multiplier = match within.as_bytes().last() {
                Some(b'm') => 60,
                Some(b'h') => 3600,
                Some(b'd') => 86400,
                _ => 1,
            };
            Some(
                within[..within.len() - 1]
                    .parse::<u64>()?
                    .checked_mul(multiplier)
                    .context("dedupe duration is too large")?,
            )
        };
        Ok(Self {
            within: within.into(),
            zone,
            seconds,
            run: run.into(),
        })
    }
    pub fn key(&self, now: f64) -> Result<String> {
        if self.within == "run" {
            return Ok(format!("run:{}", self.run));
        }
        if let Some(seconds) = self.seconds {
            return Ok(format!("rolling:{seconds}"));
        }
        let local = DateTime::<Utc>::from_timestamp(now.floor() as i64, 0)
            .context("invalid timestamp")?
            .with_timezone(&self.zone);
        let stamp = if self.within == "day" {
            local.format("%Y-%m-%d").to_string()
        } else {
            local.format("%Y-%m-%dT%H:00:00%:z").to_string()
        };
        Ok(format!("{}:{}:{stamp}", self.within, self.zone))
    }
    pub fn active(&self, fetched_at: Option<f64>, now: f64) -> bool {
        fetched_at.is_some_and(|at| self.seconds.is_none_or(|seconds| now < at + seconds as f64))
    }
}
pub(crate) fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system clock precedes UNIX epoch")
        .as_secs_f64()
}

/// Move only the requested default. Never replace a newer checkpoint or database.
pub fn migrate_state_file(path: &Path) -> Result<()> {
    let Some(project) = path.ancestors().nth(3) else {
        return Ok(());
    };
    let state = project.join(".webuse/state");
    if path.parent() != Some(&state) || path.try_exists()? {
        return Ok(());
    }
    let old_dir = project.join("state");
    let old = old_dir.join(path.file_name().unwrap());
    if !old.is_file() {
        return Ok(());
    }
    for entry in [&old_dir, &old, &project.join(".webuse"), &state, path] {
        ensure!(
            !entry.is_symlink(),
            "Cannot migrate state through a symbolic link: {}",
            entry.display()
        );
    }
    if path.extension().is_some_and(|ext| ext == "sqlite") {
        let table = if path.ends_with("request.sqlite") {
            "requests"
        } else {
            "items"
        };
        let db = Connection::open_with_flags(&old, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.busy_timeout(Duration::ZERO)?;
        db.execute_batch("BEGIN EXCLUSIVE")?;
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name IN (?, ?) AND sql LIKE '%fetched_at%' AND sql LIKE '%window%')",
            params![table, format!("rust_{table}")], |row| row.get::<_, bool>(0),
        )? {
            return Ok(());
        }
        db.execute_batch("COMMIT")?;
        drop(db);
        for suffix in ["sqlite-wal", "sqlite-shm", "sqlite-journal"] {
            ensure!(
                !old.with_extension(suffix).try_exists()?,
                "Close other crawls before migrating {}",
                old.display()
            );
        }
    }
    std::fs::create_dir_all(state)?;
    std::fs::hard_link(&old, path)?;
    std::fs::remove_file(old)?;
    let _ = std::fs::remove_dir(old_dir);
    Ok(())
}

pub(crate) fn connect(path: &Path) -> Result<Connection> {
    if path.ends_with(".webuse/state/request.sqlite") || path.ends_with(".webuse/state/item.sqlite")
    {
        migrate_state_file(path)?;
    }
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)?;
    }
    let mut options = OpenOptions::new();
    options.create(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?;
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(10))?;
    db.pragma_update(None, "journal_mode", "WAL")?;
    Ok(db)
}

/// Acquire before submitting blocking work, bounding pending database operations.
pub(crate) struct Store<T>(Arc<Mutex<T>>);
impl<T> Clone for Store<T> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}
impl<T: Send + 'static> Store<T> {
    pub fn new(value: T) -> Self {
        Self(Arc::new(Mutex::new(value)))
    }
    pub async fn call<R: Send + 'static>(
        &self,
        f: impl FnOnce(&mut T) -> Result<R> + Send + 'static,
    ) -> Result<R> {
        let mut guard = self.0.clone().lock_owned().await;
        tokio::task::spawn_blocking(move || f(&mut guard)).await?
    }
}

struct History {
    db: Connection,
    config: RequestDedupeConfig,
    window: Window,
    resuming: bool,
    enqueued: HashMap<String, (String, String)>,
    pending: HashMap<String, (String, String)>,
}
impl History {
    fn namespace(&self) -> &str {
        self.config.namespace.as_deref().unwrap_or("default")
    }
    fn contains(&self, hash: &str) -> Result<bool> {
        if self.pending.contains_key(hash) {
            return Ok(true);
        }
        if self.resuming && self.db.query_row(
            "SELECT 1 FROM rust_requests WHERE namespace=? AND hash=? AND run_id=? AND status='succeeded'",
            params![self.namespace(), hash, self.window.run], |_| Ok(())
        ).optional()?.is_some() { return Ok(true); }
        let time = now();
        let row = self.db.query_row(
            "SELECT status, fetched_at FROM rust_requests WHERE namespace=? AND hash=? AND window=?",
            params![self.namespace(), hash, self.window.key(time)?],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<f64>>(1)?))
        ).optional()?;
        Ok(row.is_some_and(|(status, at)| status == "succeeded" && self.window.active(at, time)))
    }
    fn enqueue(&mut self, hash: String, request: Request) -> Result<bool> {
        if self.contains(&hash)? {
            return Ok(false);
        }
        if self.enqueued.contains_key(&hash) {
            return Ok(true);
        }
        let window = self.window.key(now())?;
        let record = serde_json::to_string(&request)?;
        self.db.execute(
            "INSERT INTO rust_requests VALUES (?, ?, ?, ?, 'enqueued', NULL, ?) ON CONFLICT(namespace, hash, window) DO UPDATE SET request=excluded.request, status='enqueued', fetched_at=NULL, run_id=excluded.run_id",
            params![self.namespace(), hash, record, window, self.window.run]
        )?;
        self.enqueued.insert(hash, (window, record));
        Ok(true)
    }
}

pub struct SqliteHistory {
    store: Store<History>,
    pub run_id: String,
    pub config: RequestDedupeConfig,
}
impl SqliteHistory {
    pub async fn open(config: RequestDedupeConfig, resume: bool, run_id: String) -> Result<Self> {
        let settings = config.clone();
        let history = tokio::task::spawn_blocking(move || -> Result<History> {
            let db = connect(&settings.path)?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS rust_requests (
                namespace TEXT NOT NULL, hash TEXT NOT NULL, request TEXT NOT NULL,
                window TEXT NOT NULL, status TEXT NOT NULL, fetched_at REAL, run_id TEXT,
                PRIMARY KEY(namespace, hash, window));
                CREATE TABLE IF NOT EXISTS rust_crawl_runs (
                namespace TEXT PRIMARY KEY, run_id TEXT NOT NULL, within TEXT NOT NULL, timezone TEXT NOT NULL);")?;
            let mut window = Window::new(&settings.within, &settings.timezone, &run_id)?;
            let namespace = settings.namespace.as_deref().unwrap_or("default");
            if resume {
                let (run, within, timezone) = db.query_row(
                    "SELECT run_id, within, timezone FROM rust_crawl_runs WHERE namespace=?",
                    [namespace], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?))
                ).optional()?.context("No crawl checkpoint exists; run a crawl before using --resume")?;
                ensure!(within == settings.within && timezone == settings.timezone, "Resume requires the original request dedupe window and timezone");
                window.run = run;
            } else {
                db.execute("INSERT OR REPLACE INTO rust_crawl_runs VALUES (?, ?, ?, ?)", params![namespace, window.run, settings.within, settings.timezone])?;
            }
            Ok(History { db, config: settings, window, resuming: resume, enqueued: HashMap::new(), pending: HashMap::new() })
        }).await??;
        Ok(Self {
            run_id: history.window.run.clone(),
            config,
            store: Store::new(history),
        })
    }
    pub async fn contains(&self, hash: String) -> Result<bool> {
        self.store.call(move |h| h.contains(&hash)).await
    }
    pub async fn size(&self) -> Result<usize> {
        self.store
            .call(|h| {
                Ok(h.db.query_row(
                    "SELECT count(*) FROM rust_requests WHERE namespace=?",
                    [h.namespace()],
                    |row| row.get(0),
                )?)
            })
            .await
    }
    pub async fn enqueue(&self, hash: String, request: Request) -> Result<bool> {
        self.store.call(move |h| h.enqueue(hash, request)).await
    }
    pub async fn begin(&self, hash: String, request: Request) -> Result<bool> {
        self.store.call(move |h| {
            if h.pending.contains_key(&hash) { return Ok(false); }
            if !h.enqueued.contains_key(&hash) && !h.enqueue(hash.clone(), request)? { return Ok(false); }
            let (window, record) = h.enqueued.remove(&hash).context("request was not enqueued")?;
            h.db.execute("UPDATE rust_requests SET status='in_flight' WHERE namespace=? AND hash=? AND window=?", params![h.namespace(), hash, window])?;
            h.pending.insert(hash, (window, record));
            Ok(true)
        }).await
    }
    pub async fn finish(&self, hash: String, success: bool) -> Result<()> {
        self.store.call(move |h| {
            if let Some((window, _)) = h.pending.remove(&hash) {
                h.db.execute("UPDATE rust_requests SET status=?, fetched_at=? WHERE namespace=? AND hash=? AND window=? AND status!='succeeded'",
                    params![if success { "succeeded" } else { "failed" }, success.then(now), h.namespace(), hash, window])?;
            }
            Ok(())
        }).await
    }
    pub async fn restore(&self) -> Result<Vec<Request>> {
        self.store.call(|h| {
            let rows = h.db.prepare("SELECT hash, window, request FROM rust_requests WHERE namespace=? AND run_id=? AND status IN ('enqueued','in_flight') ORDER BY rowid")?
                .query_map(params![h.namespace(), h.window.run], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let requests = rows.iter().map(|(_, _, record)| serde_json::from_str(record)).collect::<serde_json::Result<Vec<Request>>>()?;
            h.db.execute("UPDATE rust_requests SET status='enqueued' WHERE namespace=? AND run_id=? AND status='in_flight'", params![h.namespace(), h.window.run])?;
            for (hash, window, record) in rows { h.enqueued.insert(hash, (window, record)); }
            Ok(requests)
        }).await
    }
    pub async fn unfinished(&self) -> Result<bool> {
        self.store.call(|h| Ok(h.db.query_row("SELECT 1 FROM rust_requests WHERE namespace=? AND run_id=? AND status IN ('enqueued','in_flight') LIMIT 1", params![h.namespace(), h.window.run], |_| Ok(())).optional()?.is_some())).await
    }
}
