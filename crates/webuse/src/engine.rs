use std::{
    collections::HashMap,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use anyhow::{Context, Result};
use async_trait::async_trait;
use serde_json::{Value, json};
use tokio::{
    sync::{OnceCell, Semaphore},
    task::JoinSet,
};
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::{
    config::SpiderConfig,
    extract::DeclarativeParser,
    model::{CrawlResult, Request, Response},
    pipeline::{self, Pipeline},
    policy::{self, Robots},
    state::{
        DefaultRequestHasher, MemoryQueue, MemorySeen, RequestHasher, RequestQueue, RequestSeen,
    },
    transport::Transport,
};

#[derive(Debug)]
pub enum Control {
    IgnoreRequest,
    CloseSpider(String),
}
impl std::fmt::Display for Control {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}
impl std::error::Error for Control {}

pub struct Event {
    pub name: &'static str,
    pub data: Value,
}
#[async_trait]
pub trait Observer: Send + Sync {
    async fn send(&self, event: Event) -> Result<()>;
}
struct NoopObserver;
#[async_trait]
impl Observer for NoopObserver {
    async fn send(&self, _: Event) -> Result<()> {
        Ok(())
    }
}
#[async_trait]
pub trait ResponseParser: Send + Sync {
    /// Emit items incrementally through the sink, then return discovered requests.
    async fn parse(&self, response: &Response, sink: &ItemSink<'_>) -> Result<Vec<Request>>;
}

pub struct Crawler {
    config: SpiderConfig,
    pub transport: Arc<dyn Transport>,
    pub queue: Arc<dyn RequestQueue>,
    pub seen: Arc<dyn RequestSeen>,
    pub hasher: Arc<dyn RequestHasher>,
    pub pipelines: Vec<Arc<dyn Pipeline>>,
    pub parser: Arc<dyn ResponseParser>,
    pub observer: Arc<dyn Observer>,
    running: AtomicBool,
}
struct Running<'a>(&'a AtomicBool);
impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

struct Run {
    config: SpiderConfig,
    page_type_patterns: Vec<crate::config::PagePattern>,
    transport: Arc<dyn Transport>,
    queue: Arc<dyn RequestQueue>,
    seen: Arc<dyn RequestSeen>,
    hasher: Arc<dyn RequestHasher>,
    pipelines: Vec<Arc<dyn Pipeline>>,
    parser: Arc<dyn ResponseParser>,
    observer: Arc<dyn Observer>,
    result: Mutex<CrawlResult>,
    domains: Mutex<HashMap<String, Arc<Semaphore>>>,
    robots: Mutex<HashMap<String, Arc<OnceCell<Robots>>>>,
}

pub struct ItemSink<'a> {
    run: &'a Run,
    response: &'a Response,
}
impl ItemSink<'_> {
    pub async fn emit(&self, item: Value) -> Result<()> {
        anyhow::ensure!(item.is_object(), "items must be JSON objects");
        self.run
            .signal(
                "item_extracted",
                json!({"url":self.response.url,"item":item}),
            )
            .await?;
        let mut current = item;
        for (index, pipeline) in self.run.pipelines.iter().enumerate() {
            self.run
                .signal(
                    "pipeline_started",
                    json!({"url":self.response.url,"pipeline":index}),
                )
                .await?;
            let processed = pipeline.process(current).await;
            match processed {
                Ok(Some(item)) => current = item,
                Ok(None) => {
                    self.run
                        .signal(
                            "pipeline_finished",
                            json!({"url":self.response.url,"pipeline":index}),
                        )
                        .await?;
                    self.run
                        .signal(
                            "item_dropped",
                            json!({"url":self.response.url,"pipeline":index}),
                        )
                        .await?;
                    return Ok(());
                }
                Err(error) => {
                    self.run.signal("pipeline_error", json!({"url":self.response.url,"pipeline":index,"error":error.to_string()})).await?;
                    return Err(error);
                }
            }
            anyhow::ensure!(
                current.is_object(),
                "pipeline must return a JSON object or None"
            );
            self.run
                .signal(
                    "pipeline_finished",
                    json!({"url":self.response.url,"pipeline":index}),
                )
                .await?;
        }
        self.run
            .signal(
                "item_processed",
                json!({"url":self.response.url,"item":current}),
            )
            .await?;
        self.run.result.lock().unwrap().items.push(current);
        Ok(())
    }
    pub async fn skip_rule(&self, request: &Request) -> Result<()> {
        self.run.result.lock().unwrap().stats.skipped_rules += 1;
        self.run
            .signal(
                "request_skipped",
                json!({"url":request.url,"reason":"rules"}),
            )
            .await
    }
}

impl Crawler {
    pub fn new(config: SpiderConfig, base: &Path, transport: Arc<dyn Transport>) -> Result<Self> {
        config.validate()?;
        let parser = Arc::new(DeclarativeParser::compile(&config)?);
        let pipelines = config
            .pipelines
            .as_slice()
            .iter()
            .map(|spec| pipeline::create(spec, base, transport.clone()))
            .collect::<Result<_>>()?;
        Ok(Self {
            config,
            transport,
            queue: Arc::new(MemoryQueue::default()),
            seen: Arc::new(MemorySeen::default()),
            hasher: Arc::new(DefaultRequestHasher),
            pipelines,
            parser,
            observer: Arc::new(NoopObserver),
            running: AtomicBool::new(false),
        })
    }

    /// Cancellation must use the token so lifecycle cleanup can be awaited.
    pub async fn run(&self, cancellation: CancellationToken) -> Result<CrawlResult> {
        anyhow::ensure!(
            !self.running.swap(true, Ordering::AcqRel),
            "crawler already running"
        );
        let _running = Running(&self.running);
        self.config.validate()?;
        let run = Arc::new(Run {
            page_type_patterns: self.config.compile_page_patterns()?,
            config: self.config.clone(),
            transport: self.transport.clone(),
            queue: self.queue.clone(),
            seen: self.seen.clone(),
            hasher: self.hasher.clone(),
            pipelines: self.pipelines.clone(),
            parser: self.parser.clone(),
            observer: self.observer.clone(),
            result: Mutex::new(CrawlResult::default()),
            domains: Mutex::new(HashMap::new()),
            robots: Mutex::new(HashMap::new()),
        });
        let mut opened = Vec::new();
        let execution = async {
            run.signal("spider_open", Value::Null).await?;
            for pipeline in &self.pipelines {
                pipeline.open().await?;
                opened.push(pipeline);
            }
            run.signal("crawl_started", Value::Null).await?;
            run.state_signal("state_loaded").await?;
            for seed in self.config.start_urls.requests() {
                run.enqueue(seed, "start").await?;
            }
            run.clone().schedule(cancellation).await
        }
        .await;
        if execution.is_err() {
            run.result.lock().unwrap().close_reason = Some("error".into());
        }
        let mut errors = Vec::new();
        if let Err(error) = execution {
            errors.push(format!("{error:#}"));
        }
        for pipeline in opened.into_iter().rev() {
            if let Err(error) = pipeline.close().await {
                errors.push(format!("pipeline cleanup: {error:#}"));
            }
        }
        let reason = run
            .result
            .lock()
            .unwrap()
            .close_reason
            .clone()
            .unwrap_or_else(|| "finished".into());
        for name in ["crawl_finished", "spider_closed"] {
            if let Err(error) = run.signal(name, json!({"reason":reason})).await {
                errors.push(error.to_string());
            }
        }
        if !errors.is_empty() {
            anyhow::bail!("{}", errors.join("\n"));
        }
        Ok(std::mem::take(&mut *run.result.lock().unwrap()))
    }
}

impl Run {
    async fn skip_request(&self, request: &Request, reason: &str) -> Result<()> {
        {
            let mut result = self.result.lock().unwrap();
            if reason == "duplicate" {
                result.stats.skipped_duplicates += 1;
            } else {
                result.stats.skipped_rules += 1;
            }
        }
        self.signal(
            "request_skipped",
            json!({"url":request.url,"reason":reason}),
        )
        .await
    }
    async fn enqueue(&self, mut request: Request, source: &str) -> Result<bool> {
        request.url = policy::normalize_url(&request.url)?;
        if !policy::classify_request(&mut request, &self.page_type_patterns) {
            self.skip_request(&request, "rules").await?;
            return Ok(false);
        }
        if self.config.dedupe && self.seen.contains(&self.hasher.hash(&request)?).await? {
            self.skip_request(&request, "duplicate").await?;
            return Ok(false);
        }
        self.queue.put(request.clone()).await?;
        self.signal("request_queued", json!({"url":request.url,"source":source}))
            .await?;
        self.state_signal("state_updated").await?;
        Ok(true)
    }

    async fn signal(&self, name: &'static str, data: Value) -> Result<()> {
        self.observer.send(Event { name, data }).await
    }
    async fn state_signal(&self, name: &'static str) -> Result<()> {
        self.signal(
            name,
            json!({"queue_size":self.queue.size().await?,"seen_size":self.seen.size().await?}),
        )
        .await
    }
    fn closed(&self) -> bool {
        self.result.lock().unwrap().close_reason.is_some()
    }
    async fn schedule(self: Arc<Self>, cancellation: CancellationToken) -> Result<()> {
        let mut tasks = JoinSet::new();
        let execution = async {
            loop {
                if cancellation.is_cancelled() { self.result.lock().unwrap().close_reason = Some("cancelled".into()); break; }
                while tasks.len() < self.config.concurrency && !self.closed() {
                    let request = tokio::select! {
                        _ = cancellation.cancelled() => { self.result.lock().unwrap().close_reason = Some("cancelled".into()); break; }
                        request = self.queue.pop() => request?,
                    };
                    let Some(request) = request else { break; };
                    let run = self.clone();
                    tasks.spawn(async move { run.worker(request).await });
                }
                if tasks.is_empty() { break; }
                tokio::select! {
                    _ = cancellation.cancelled() => { self.result.lock().unwrap().close_reason = Some("cancelled".into()); break; }
                    joined = tasks.join_next() => { joined.context("missing crawl task")???; }
                }
            }
            Ok::<_, anyhow::Error>(())
        }.await;
        tasks.abort_all();
        while tasks.join_next().await.is_some() {}
        execution?;
        // Active workers may have been enqueueing when CloseSpider was raised.
        if self
            .result
            .lock()
            .unwrap()
            .close_reason
            .as_deref()
            .is_some_and(|reason| reason != "cancelled")
        {
            self.queue.clear().await?;
        }
        self.state_signal("state_updated").await?;
        if !self.closed() {
            self.signal("scheduler_empty", Value::Null).await?;
        }
        Ok(())
    }
    async fn robots_allowed(&self, request: &Request) -> Result<bool> {
        if !self.config.robots_txt {
            return Ok(true);
        }
        let origin = Url::parse(&request.url)?.origin().ascii_serialization();
        let cell = self
            .robots
            .lock()
            .unwrap()
            .entry(origin.clone())
            .or_default()
            .clone();
        let parser = cell
            .get_or_init(|| async {
                let mut robots = Request::get(format!("{origin}/robots.txt"));
                robots.options = self.config.request_defaults.clone();
                let response = self.transport.execute(robots).await.ok();
                Robots::from_response(response.as_ref())
            })
            .await;
        Ok(parser.allowed(&self.config.user_agent, &request.url))
    }
    async fn worker(self: Arc<Self>, mut request: Request) -> Result<()> {
        request.url = policy::normalize_url(&request.url)?;
        if !policy::classify_request(&mut request, &self.page_type_patterns) {
            self.skip_request(&request, "rules").await?;
            self.state_signal("state_updated").await?;
            return Ok(());
        }
        let hash = self.hasher.hash(&request)?;
        let fresh = self.seen.add(&hash).await?;
        if self.config.dedupe && !fresh {
            self.skip_request(&request, "duplicate").await?;
            return Ok(());
        }
        self.state_signal("state_updated").await?;
        if !self.robots_allowed(&request).await? {
            self.result.lock().unwrap().stats.skipped_robots += 1;
            self.signal(
                "request_skipped",
                json!({"url":request.url,"reason":"robots"}),
            )
            .await?;
            return Ok(());
        }
        {
            let mut result = self.result.lock().unwrap();
            if result.close_reason.is_some()
                || self
                    .config
                    .max_requests
                    .is_some_and(|limit| result.stats.queued >= limit)
            {
                return Ok(());
            }
            result.stats.queued += 1;
            result.visited.insert(request.url.clone());
        }
        self.signal("request_before_downloader", json!({"url":request.url}))
            .await?;
        let limit = if let Some(limit) = self.config.per_domain {
            Some(
                self.domains
                    .lock()
                    .unwrap()
                    .entry(policy::domain(&request.url)?)
                    .or_insert_with(|| Arc::new(Semaphore::new(limit)))
                    .clone(),
            )
        } else {
            None
        };
        let permit = match &limit {
            Some(limit) => Some(limit.acquire().await?),
            None => None,
        };
        if self.closed() {
            return Ok(());
        }
        let mut outgoing = request.clone();
        outgoing.options = self.config.request_defaults.merged(&request.options);
        let response = self.transport.execute(outgoing).await;
        drop(permit);
        let response = match response {
            Ok(mut response) => {
                response.request = request.clone();
                self.signal(
                    "request_after_downloader",
                    json!({"url":request.url,"success":true}),
                )
                .await?;
                response
            }
            Err(error) => {
                self.result
                    .lock()
                    .unwrap()
                    .errors
                    .push(json!({"url":request.url,"error":error.to_string()}));
                self.signal(
                    "request_after_downloader",
                    json!({"url":request.url,"success":false}),
                )
                .await?;
                self.signal(
                    "request_error",
                    json!({"url":request.url,"error":error.to_string()}),
                )
                .await?;
                return Ok(());
            }
        };
        {
            let mut result = self.result.lock().unwrap();
            result.stats.fetched += 1;
            result.pages.push(response.clone());
        }
        self.signal(
            "response_received",
            json!({"url":response.url,"status":response.status}),
        )
        .await?;
        self.signal("parse_started", json!({"url":response.url}))
            .await?;
        let sink = ItemSink {
            run: &self,
            response: &response,
        };
        let followups = match self.parser.parse(&response, &sink).await {
            Ok(followups) => followups,
            Err(error) => match error.downcast_ref::<Control>() {
                Some(Control::IgnoreRequest) => {
                    self.result.lock().unwrap().stats.skipped_ignored += 1;
                    self.signal(
                        "request_skipped",
                        json!({"url":request.url,"reason":"ignored"}),
                    )
                    .await?;
                    return Ok(());
                }
                Some(Control::CloseSpider(reason)) => {
                    self.result.lock().unwrap().close_reason = Some(reason.clone());
                    self.queue.clear().await?;
                    return Ok(());
                }
                None => {
                    self.signal(
                        "parse_error",
                        json!({"url":request.url,"error":error.to_string()}),
                    )
                    .await?;
                    return Err(error.context(format!("parsing {}", request.url)));
                }
            },
        };
        self.signal(
            "parse_finished",
            json!({"url":request.url,"followups":followups.len()}),
        )
        .await?;
        for next in followups {
            let next = policy::followup(next, &request)?;
            if request.depth >= self.config.max_depth
                || (!self.config.allowed_domains.is_empty()
                    && !self
                        .config
                        .allowed_domains
                        .contains(&policy::domain(&next.url)?))
                || !matches!(Url::parse(&next.url)?.scheme(), "http" | "https")
            {
                sink.skip_rule(&next).await?;
                continue;
            }
            let exhausted = {
                let result = self.result.lock().unwrap();
                result.close_reason.is_some()
                    || self
                        .config
                        .max_requests
                        .is_some_and(|limit| result.stats.queued >= limit)
            };
            if exhausted {
                break;
            }
            if self.enqueue(next, "follow").await? {
                self.result.lock().unwrap().stats.followed_links += 1;
            }
        }
        Ok(())
    }
}
