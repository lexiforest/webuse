use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use indexmap::IndexMap;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    dedupe::{Dedupe, Window},
    model::{Request, RequestOptions},
    pipeline::PipelineSpec,
};

fn ten() -> usize {
    10
}
fn yes() -> bool {
    true
}
fn agent() -> String {
    "webuse".into()
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum Seed {
    Url(String),
    Request(Box<Request>),
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum Seeds {
    Many(Vec<Seed>),
    One(Seed),
}

impl Default for Seeds {
    fn default() -> Self {
        Self::Many(vec![])
    }
}
impl Seeds {
    pub fn requests(&self) -> Vec<Request> {
        let seeds = match self {
            Self::One(seed) => std::slice::from_ref(seed),
            Self::Many(seeds) => seeds,
        };
        seeds
            .iter()
            .map(|seed| match seed {
                Seed::Url(url) => Request::get(url),
                Seed::Request(request) => request.as_ref().clone(),
            })
            .collect()
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum OneOrMany<T> {
    Many(Vec<T>),
    One(T),
}
impl<T> Default for OneOrMany<T> {
    fn default() -> Self {
        Self::Many(vec![])
    }
}
impl<T> OneOrMany<T> {
    pub fn as_slice(&self) -> &[T] {
        match self {
            Self::Many(values) => values,
            Self::One(value) => std::slice::from_ref(value),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FieldOptions {
    pub css: String,
    pub attr: Option<String>,
    #[serde(default)]
    pub all: bool,
    #[serde(default)]
    pub required: bool,
    /// Explicit normalization before schema validation (no implicit coercion).
    pub cast: Option<Cast>,
    pub regex: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Cast {
    String,
    Integer,
    Number,
    Boolean,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(untagged)]
pub enum FieldRule {
    Selector(String),
    Options(FieldOptions),
}
impl FieldRule {
    pub fn options(&self) -> FieldOptions {
        match self {
            Self::Selector(css) => FieldOptions {
                css: css.clone(),
                attr: None,
                all: false,
                required: false,
                cast: None,
                regex: None,
            },
            Self::Options(options) => options.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ItemSpec {
    pub fields: IndexMap<String, FieldRule>,
    pub item_css: Option<String>,
    #[serde(rename = "type")]
    pub item_type: Option<String>,
    /// A JSON Schema applied to extracted fields, before _type metadata is added.
    pub schema: Option<Value>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Page {
    pub url_patterns: Vec<String>,
    pub exclude_patterns: Vec<String>,
    pub extract: IndexMap<String, ItemSpec>,
    pub follow: OneOrMany<FollowSpec>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum FollowSpec {
    Selector(String),
    Rule(FollowRule),
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FollowRule {
    pub css: String,
    #[serde(default = "yes")]
    pub all: bool,
    #[serde(default = "href")]
    pub attr: String,
    pub page_type: Option<String>,
    pub include: Option<String>,
    pub exclude: Option<String>,
    pub same_domain: Option<bool>,
    #[serde(default)]
    pub allowed_domains: Vec<String>,
    pub max_depth: Option<usize>,
}
fn href() -> String {
    "href".into()
}
impl FollowSpec {
    pub fn rule(&self) -> FollowRule {
        match self {
            Self::Rule(rule) => rule.clone(),
            Self::Selector(css) => FollowRule {
                css: css.clone(),
                all: true,
                attr: href(),
                page_type: None,
                include: None,
                exclude: None,
                same_domain: None,
                allowed_domains: vec![],
                max_depth: None,
            },
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct SpiderConfig {
    pub name: Option<String>,
    pub start_urls: Seeds,
    pub pages: IndexMap<String, Page>,
    pub max_depth: usize,
    pub max_requests: Option<usize>,
    pub concurrency: usize,
    pub per_domain: Option<usize>,
    pub dedupe: Dedupe,
    pub robots_txt: bool,
    pub user_agent: String,
    pub same_domain: bool,
    pub allowed_domains: Vec<String>,
    pub request_defaults: RequestOptions,
    pub pipelines: Vec<PipelineSpec>,
}
impl Default for SpiderConfig {
    fn default() -> Self {
        Self {
            name: None,
            start_urls: Seeds::default(),
            pages: IndexMap::new(),
            max_depth: 0,
            max_requests: None,
            concurrency: ten(),
            per_domain: None,
            dedupe: Dedupe::default(),
            robots_txt: false,
            user_agent: agent(),
            same_domain: false,
            allowed_domains: vec![],
            request_defaults: RequestOptions::default(),
            pipelines: vec![],
        }
    }
}
pub struct PagePattern {
    pub page_type: String,
    include: Vec<Regex>,
    exclude: Vec<Regex>,
}
impl PagePattern {
    pub fn matches(&self, url: &str) -> bool {
        !self.include.is_empty() && self.allows(url)
    }
    pub fn allows(&self, url: &str) -> bool {
        (self.include.is_empty() || self.include.iter().any(|pattern| pattern.is_match(url)))
            && !self.exclude.iter().any(|pattern| pattern.is_match(url))
    }
}

impl SpiderConfig {
    pub fn compile_page_patterns(&self) -> Result<Vec<PagePattern>> {
        self.pages
            .iter()
            .map(|(page_type, page)| {
                ensure!(
                    !page_type.trim().is_empty(),
                    "pages requires nonempty page_type names"
                );
                ensure!(
                    page_type != "*"
                        || (page.url_patterns.is_empty() && page.exclude_patterns.is_empty()),
                    "pages.* is a fallback and cannot have URL patterns"
                );
                let compile = |patterns: &[String], field: &str| -> Result<Vec<Regex>> {
                    patterns
                        .iter()
                        .map(|pattern| {
                            ensure!(
                                !pattern.trim().is_empty(),
                                "pages.{page_type}.{field} requires nonempty regex strings"
                            );
                            Regex::new(pattern)
                                .with_context(|| format!("invalid pages.{page_type}.{field}"))
                        })
                        .collect()
                };
                Ok(PagePattern {
                    page_type: page_type.clone(),
                    include: compile(&page.url_patterns, "url_patterns")?,
                    exclude: compile(&page.exclude_patterns, "exclude_patterns")?,
                })
            })
            .collect()
    }

    pub fn validate(&self) -> Result<()> {
        if let Dedupe::Window(config) = &self.dedupe {
            Window::new(&config.within, &config.timezone, "validation")?;
        }
        self.compile_page_patterns()?;
        ensure!(self.concurrency > 0, "concurrency must be positive");
        ensure!(self.per_domain != Some(0), "per_domain must be positive");
        self.request_defaults.validate()?;
        for request in self.start_urls.requests() {
            crate::policy::normalize_url(&request.url)?;
            request.options.validate()?;
            request.method.parse::<hyper::Method>()?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Project {
    pub name: Option<String>,
    pub cron: String,
    pub crawl_command: String,
    pub llm: BTreeMap<String, Value>,
    pub log: BTreeMap<String, Value>,
    pub user_agent: Option<String>,
    pub robots_txt: Option<bool>,
    pub concurrency: Option<usize>,
    pub per_domain: Option<usize>,
    pub spiders: IndexMap<String, Value>,
}

impl Project {
    pub async fn load(directory: &Path) -> Result<Self> {
        let file = directory.join("webuse.yaml");
        let text = tokio::fs::read_to_string(&file)
            .await
            .with_context(|| format!("reading {}", file.display()))?;
        serde_saphyr::from_str(&text).context("invalid project YAML")
    }

    pub async fn spider(&self, name: &str, directory: &Path) -> Result<SpiderConfig> {
        let entry = self
            .spiders
            .get(name)
            .with_context(|| format!("unknown spider {name:?}"))?;
        let mut config = entry.clone();
        let path = entry
            .as_str()
            .or_else(|| {
                entry
                    .get("config")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            })
            .or_else(|| {
                entry
                    .get("path")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            });
        if let Some(path) = path {
            ensure!(
                Path::new(path)
                    .extension()
                    .is_some_and(|ext| ext == "yaml" || ext == "yml"),
                "Rust spiders must use declarative YAML; Python import paths are not supported: {path}"
            );
            let text = tokio::fs::read_to_string(directory.join(path)).await?;
            config = serde_saphyr::from_str(&text)?;
        }
        let object = config
            .as_object_mut()
            .context("registered spider must be a mapping or YAML path")?;
        // Python treats unset/null optional spider settings as inherited values.
        const OPTIONAL_SETTINGS: &[&str] = &[
            "name",
            "start_urls",
            "pages",
            "max_depth",
            "max_requests",
            "concurrency",
            "per_domain",
            "dedupe",
            "robots_txt",
            "user_agent",
            "allowed_domains",
            "request_defaults",
        ];
        object.retain(|key, value| !value.is_null() || !OPTIONAL_SETTINGS.contains(&key.as_str()));
        object.entry("name").or_insert(Value::String(name.into()));
        if let Some(value) = self.user_agent.as_ref() {
            object.entry("user_agent").or_insert(value.clone().into());
        }
        if let Some(value) = self.robots_txt {
            object.entry("robots_txt").or_insert(value.into());
        }
        if let Some(value) = self.concurrency {
            object.entry("concurrency").or_insert(value.into());
        }
        if let Some(value) = self.per_domain {
            object.entry("per_domain").or_insert(value.into());
        }
        let config: SpiderConfig =
            serde_json::from_value(config).context("invalid spider configuration")?;
        config.validate()?;
        Ok(config)
    }
}

pub fn resolve_path(base: &Path, path: &Path) -> PathBuf {
    if let Ok(relative) = path.strip_prefix("~")
        && let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))
    {
        return PathBuf::from(home).join(relative);
    }
    if path.is_absolute() {
        path.to_owned()
    } else {
        base.join(path)
    }
}
