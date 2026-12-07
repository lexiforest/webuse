use std::collections::{BTreeMap, BTreeSet};

use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::Value;

fn get() -> String {
    "GET".into()
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct RequestOptions {
    pub headers: BTreeMap<String, String>,
    pub cookies: BTreeMap<String, String>,
    pub params: BTreeMap<String, Value>,
    pub json: Option<Value>,
    pub data: Option<String>,
    pub timeout: Option<f64>,
    pub allow_redirects: Option<bool>,
    pub max_redirects: Option<usize>,
}

impl RequestOptions {
    pub fn merged(&self, overrides: &Self) -> Self {
        let mut value = self.clone();
        value.headers.extend(overrides.headers.clone());
        value.cookies.extend(overrides.cookies.clone());
        value.params.extend(overrides.params.clone());
        if overrides.json.is_some() {
            value.json = overrides.json.clone();
            value.data = None;
        }
        if overrides.data.is_some() {
            value.data = overrides.data.clone();
            value.json = None;
        }
        value.timeout = overrides.timeout.or(value.timeout);
        value.allow_redirects = overrides.allow_redirects.or(value.allow_redirects);
        value.max_redirects = overrides.max_redirects.or(value.max_redirects);
        value
    }

    pub fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.json.is_none() || self.data.is_none(),
            "request cannot set both json and data"
        );
        if let Some(timeout) = self.timeout {
            anyhow::ensure!(
                timeout.is_finite() && timeout > 0.0,
                "timeout must be positive and finite"
            );
            std::time::Duration::try_from_secs_f64(timeout)?;
        }
        for (key, value) in &self.headers {
            hyper::header::HeaderName::from_bytes(key.as_bytes())?;
            hyper::header::HeaderValue::from_str(value)?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub url: String,
    #[serde(default = "get")]
    pub method: String,
    #[serde(default)]
    pub options: RequestOptions,
    #[serde(default)]
    pub page_type: Option<String>,
    #[serde(default)]
    pub depth: usize,
    #[serde(default)]
    pub parent_url: Option<String>,
    #[serde(default)]
    pub meta: BTreeMap<String, Value>,
}

impl Request {
    pub fn get(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            method: get(),
            options: RequestOptions::default(),
            page_type: None,
            depth: 0,
            parent_url: None,
            meta: BTreeMap::new(),
        }
    }
    pub fn page_type(&self) -> &str {
        self.page_type
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or("default")
    }
}

#[derive(Clone, Debug)]
pub struct Response {
    pub url: String,
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Bytes,
    pub request: Request,
}

impl Response {
    pub fn text(&self) -> String {
        let encoding = self
            .headers
            .get("content-type")
            .and_then(|value| {
                value.split(';').find_map(|part| {
                    let (key, value) = part.trim().split_once('=')?;
                    key.eq_ignore_ascii_case("charset")
                        .then_some(value.trim_matches('"'))
                })
            })
            .and_then(|label| encoding_rs::Encoding::for_label(label.as_bytes()))
            .unwrap_or(encoding_rs::UTF_8);
        encoding.decode(&self.body).0.into_owned()
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct CrawlStats {
    pub queued: usize,
    pub fetched: usize,
    pub followed_links: usize,
    pub skipped_duplicates: usize,
    pub skipped_rules: usize,
    pub skipped_robots: usize,
    pub skipped_ignored: usize,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct CrawlResult {
    pub execution_id: String,
    pub run_id: String,
    pub checkpoint_pending: bool,
    pub items: Vec<Value>,
    #[serde(skip)]
    pub pages: Vec<Response>,
    pub errors: Vec<Value>,
    pub stats: CrawlStats,
    pub visited: BTreeSet<String>,
    pub close_reason: Option<String>,
}
