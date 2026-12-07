use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex as StdMutex, Weak},
};

use anyhow::{Context, Result, bail, ensure};
use async_trait::async_trait;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use tokio::sync::{Mutex, OwnedMutexGuard};

use crate::{
    dedupe::{Store, Window, connect, now},
    pipeline::{ItemTransaction, Pipeline, Receipt},
};

type Key = (String, String, String);

pub struct DedupePipeline {
    path: PathBuf,
    window: Window,
    db: Store<Option<Connection>>,
    locks: StdMutex<HashMap<Key, Weak<Mutex<()>>>>,
}
impl DedupePipeline {
    pub fn new(path: PathBuf, window: Window) -> Self {
        Self {
            path,
            window,
            db: Store::new(None),
            locks: StdMutex::new(HashMap::new()),
        }
    }
    fn key(&self, item: &Value) -> Result<Key> {
        let kind = item
            .get("kind")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .context("dedupe requires nonempty item.kind")?;
        let id = match item.get("id") {
            Some(Value::String(s)) if !s.is_empty() => s.clone(),
            Some(Value::Number(n)) if n.is_i64() || n.is_u64() => n.to_string(),
            _ => bail!("dedupe requires a nonempty string/integer item.id"),
        };
        Ok((kind.into(), id, self.window.key(now())?))
    }
}

struct ItemReceipt {
    db: Store<Option<Connection>>,
    key: Key,
    // Owned guard releases even when a worker is cancelled mid-chain.
    _guard: OwnedMutexGuard<()>,
}
#[async_trait]
impl Receipt for ItemReceipt {
    async fn commit(&self) -> Result<()> {
        let (kind, id, window) = self.key.clone();
        self.db.call(move |db| {
            db.as_ref().context("dedupe pipeline is not open")?.execute(
                "INSERT INTO rust_items VALUES (?, ?, ?, ?) ON CONFLICT(kind, id, window) DO UPDATE SET fetched_at=excluded.fetched_at",
                params![kind, id, window, now()])?;
            Ok(())
        }).await
    }
}

#[async_trait]
impl Pipeline for DedupePipeline {
    async fn open(&self) -> Result<()> {
        let path = self.path.clone();
        self.db.call(move |slot| {
            let db = connect(&path)?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS rust_items (kind TEXT NOT NULL, id TEXT NOT NULL, window TEXT NOT NULL, fetched_at REAL NOT NULL, PRIMARY KEY(kind, id, window));")?;
            *slot = Some(db);
            Ok(())
        }).await
    }
    async fn process(&self, _: Value) -> Result<Option<Value>> {
        bail!("dedupe requires a crawler pipeline transaction")
    }
    async fn process_in(
        &self,
        item: Value,
        transaction: &mut ItemTransaction,
    ) -> Result<Option<Value>> {
        let key = self.key(&item)?;
        let lock = {
            let mut locks = self.locks.lock().unwrap();
            locks.retain(|_, lock| lock.strong_count() > 0);
            match locks.get(&key).and_then(Weak::upgrade) {
                Some(lock) => lock,
                None => {
                    let lock = Arc::new(Mutex::new(()));
                    locks.insert(key.clone(), Arc::downgrade(&lock));
                    lock
                }
            }
        };
        let guard = lock.lock_owned().await;
        let (kind, id, window) = key.clone();
        let at = self
            .db
            .call(move |db| {
                ensure!(db.is_some(), "dedupe pipeline is not open");
                Ok(db
                    .as_ref()
                    .unwrap()
                    .query_row(
                        "SELECT fetched_at FROM rust_items WHERE kind=? AND id=? AND window=?",
                        params![kind, id, window],
                        |r| r.get::<_, f64>(0),
                    )
                    .optional()?)
            })
            .await?;
        if self.window.active(at, now()) {
            return Ok(None);
        }
        transaction.0.push(Box::new(ItemReceipt {
            db: self.db.clone(),
            key,
            _guard: guard,
        }));
        Ok(Some(item))
    }
    async fn close(&self) -> Result<()> {
        self.db
            .call(|slot| {
                slot.take();
                Ok(())
            })
            .await
    }
}
