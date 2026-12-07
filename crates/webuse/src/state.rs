use std::{
    collections::{HashSet, VecDeque},
    sync::Mutex,
};

use anyhow::Result;
use async_trait::async_trait;
use redis::aio::MultiplexedConnection;
use sha1::{Digest, Sha1};
use url::Url;

use crate::model::Request;

#[async_trait]
pub trait RequestQueue: Send + Sync {
    async fn put(&self, request: Request) -> Result<()>;
    async fn pop(&self) -> Result<Option<Request>>;
    async fn clear(&self) -> Result<()>;
    async fn size(&self) -> Result<usize>;
}

#[async_trait]
pub trait RequestSeen: Send + Sync {
    /// Atomic check-and-insert: true only for the first caller.
    async fn add(&self, hash: &str) -> Result<bool>;
    async fn contains(&self, hash: &str) -> Result<bool>;
    async fn size(&self) -> Result<usize>;
}

pub trait RequestHasher: Send + Sync {
    fn hash(&self, request: &Request) -> Result<String>;
}

#[derive(Default)]
pub struct DefaultRequestHasher;
impl RequestHasher for DefaultRequestHasher {
    fn hash(&self, request: &Request) -> Result<String> {
        let mut url = Url::parse(&request.url)?;
        url.set_fragment(None);
        // Match Python's default tracking-parameter removal and sorted query pairs.
        const IGNORED: &[&str] = &[
            "fbclid",
            "gclid",
            "mc_cid",
            "mc_eid",
            "utm_campaign",
            "utm_content",
            "utm_medium",
            "utm_source",
            "utm_term",
        ];
        let mut query: Vec<_> = url
            .query_pairs()
            .filter(|(key, _)| !IGNORED.contains(&key.to_lowercase().as_str()))
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        query.sort();
        url.set_query(None);
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        if let Some((path, params)) = url.path().rsplit_once(';')
            && !params.contains('/')
        {
            let path = path.to_owned();
            url.set_path(&path);
        }
        let mut payload =
            serde_json::json!({"method": request.method.to_uppercase(), "url": url.as_str()});
        if !request.options.params.is_empty() {
            payload["params"] = serde_json::to_value(&request.options.params)?;
        }
        if let Some(data) = &request.options.data {
            payload["data"] = data.clone().into();
        }
        if let Some(json) = &request.options.json {
            payload["json"] = json.clone();
        }
        // JSON object insertion order must not change request identity.
        payload.sort_all_objects();
        Ok(format!("{:x}", Sha1::digest(serde_json::to_vec(&payload)?)))
    }
}

#[derive(Default)]
pub struct MemoryQueue(Mutex<VecDeque<Request>>);
#[async_trait]
impl RequestQueue for MemoryQueue {
    async fn put(&self, request: Request) -> Result<()> {
        self.0.lock().unwrap().push_back(request);
        Ok(())
    }
    async fn pop(&self) -> Result<Option<Request>> {
        Ok(self.0.lock().unwrap().pop_front())
    }
    async fn clear(&self) -> Result<()> {
        self.0.lock().unwrap().clear();
        Ok(())
    }
    async fn size(&self) -> Result<usize> {
        Ok(self.0.lock().unwrap().len())
    }
}

#[derive(Default)]
pub struct MemorySeen(Mutex<HashSet<String>>);
#[async_trait]
impl RequestSeen for MemorySeen {
    async fn add(&self, hash: &str) -> Result<bool> {
        Ok(self.0.lock().unwrap().insert(hash.into()))
    }
    async fn contains(&self, hash: &str) -> Result<bool> {
        Ok(self.0.lock().unwrap().contains(hash))
    }
    async fn size(&self) -> Result<usize> {
        Ok(self.0.lock().unwrap().len())
    }
}

pub struct RedisQueue {
    connection: MultiplexedConnection,
    key: String,
}
pub struct RedisSeen {
    connection: MultiplexedConnection,
    key: String,
}
impl RedisQueue {
    pub async fn connect(url: &str, key: impl Into<String>) -> Result<Self> {
        let connection = redis::Client::open(url)?
            .get_multiplexed_async_connection()
            .await?;
        Ok(Self {
            connection,
            key: key.into(),
        })
    }
}
impl RedisSeen {
    pub async fn connect(url: &str, key: impl Into<String>) -> Result<Self> {
        let connection = redis::Client::open(url)?
            .get_multiplexed_async_connection()
            .await?;
        Ok(Self {
            connection,
            key: key.into(),
        })
    }
}
#[async_trait]
impl RequestQueue for RedisQueue {
    async fn put(&self, request: Request) -> Result<()> {
        let _: usize = redis::cmd("RPUSH")
            .arg(&self.key)
            .arg(serde_json::to_string(&request)?)
            .query_async(&mut self.connection.clone())
            .await?;
        Ok(())
    }
    async fn pop(&self) -> Result<Option<Request>> {
        let value: Option<String> = redis::cmd("LPOP")
            .arg(&self.key)
            .query_async(&mut self.connection.clone())
            .await?;
        value
            .map(|value| serde_json::from_str(&value).map_err(Into::into))
            .transpose()
    }
    async fn clear(&self) -> Result<()> {
        let _: usize = redis::cmd("DEL")
            .arg(&self.key)
            .query_async(&mut self.connection.clone())
            .await?;
        Ok(())
    }
    async fn size(&self) -> Result<usize> {
        Ok(redis::cmd("LLEN")
            .arg(&self.key)
            .query_async(&mut self.connection.clone())
            .await?)
    }
}
#[async_trait]
impl RequestSeen for RedisSeen {
    async fn add(&self, hash: &str) -> Result<bool> {
        let count: usize = redis::cmd("SADD")
            .arg(&self.key)
            .arg(hash)
            .query_async(&mut self.connection.clone())
            .await?;
        Ok(count == 1)
    }
    async fn contains(&self, hash: &str) -> Result<bool> {
        Ok(redis::cmd("SISMEMBER")
            .arg(&self.key)
            .arg(hash)
            .query_async(&mut self.connection.clone())
            .await?)
    }
    async fn size(&self) -> Result<usize> {
        Ok(redis::cmd("SCARD")
            .arg(&self.key)
            .query_async(&mut self.connection.clone())
            .await?)
    }
}
