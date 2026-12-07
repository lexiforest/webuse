use std::{
    collections::BTreeMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use anyhow::{Result, bail};
use async_trait::async_trait;
use bytes::Bytes;
use serde_json::{Value, json};
use tokio::sync::{Barrier, Notify};
use tokio_util::sync::CancellationToken;
use webuse::{
    Crawler, Pipeline, Request, Response, SpiderConfig, Transport,
    config::Seeds,
    engine::{Control, ItemSink, ResponseParser},
    state::{
        DefaultRequestHasher, MemoryQueue, MemorySeen, RequestHasher, RequestQueue, RequestSeen,
    },
};

struct Fake {
    pages: BTreeMap<String, String>,
    requests: Mutex<Vec<Request>>,
}
impl Fake {
    fn new(pages: &[(&str, &str)]) -> Self {
        Self {
            pages: pages
                .iter()
                .map(|(url, html)| (url.to_string(), html.to_string()))
                .collect(),
            requests: Mutex::new(vec![]),
        }
    }
}
#[async_trait]
impl Transport for Fake {
    async fn execute(&self, request: Request) -> Result<Response> {
        self.requests.lock().unwrap().push(request.clone());
        tokio::task::yield_now().await;
        let body = self
            .pages
            .get(&request.url)
            .ok_or_else(|| anyhow::anyhow!("missing fixture {}", request.url))?;
        Ok(Response {
            url: request.url.clone(),
            status: 200,
            headers: BTreeMap::new(),
            body: Bytes::copy_from_slice(body.as_bytes()),
            request,
        })
    }
}
fn config(text: &str) -> SpiderConfig {
    serde_saphyr::from_str(text).unwrap()
}

#[tokio::test]
async fn page_patterns_route_seeds_and_links_with_explicit_precedence() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[
        ("https://test/", "<a href='/products/2#card'>next</a>"),
        ("https://test/products/1?source=seed", ""),
        ("https://test/products/2", ""),
        ("https://test/products/3", ""),
        ("https://test/books/one", ""),
        ("https://test/books/ads", ""),
    ]));
    let settings = config(
        r#"
start_urls:
  - https://test/
  - https://test/products/1?source=seed#fragment
  - {url: 'https://test/products/3', page_type: manual}
  - https://test/books/one
  - https://test/books/ads
max_depth: 1
pages:
  default: {follow: a}
  detail:
    url_patterns: ['/products/\d+(?:\?|$)', '/books/']
    exclude_patterns: ['/products/ads', '/books/ads']
  other:
    url_patterns: ['/products/', '/books/']
  manual: {}
"#,
    );
    let crawler = Crawler::new(settings, directory.path(), transport)?;
    let result = run(&crawler).await?;
    let page_types: BTreeMap<_, _> = result
        .pages
        .iter()
        .map(|page| (page.request.url.as_str(), page.request.page_type.as_deref()))
        .collect();
    assert_eq!(
        page_types,
        BTreeMap::from([
            ("https://test/", None),
            ("https://test/products/1?source=seed", Some("detail")),
            ("https://test/products/2", Some("detail")),
            ("https://test/products/3", Some("manual")),
            ("https://test/books/one", Some("detail")),
            ("https://test/books/ads", Some("other")),
        ])
    );
    Ok(())
}
async fn run(crawler: &Crawler) -> Result<webuse::CrawlResult> {
    tokio::time::timeout(
        Duration::from_secs(5),
        crawler.run(CancellationToken::new()),
    )
    .await?
}

#[derive(Default)]
struct RecordingQueue {
    inner: MemoryQueue,
    admitted: Mutex<Vec<String>>,
}
#[async_trait]
impl RequestQueue for RecordingQueue {
    async fn put(&self, request: Request) -> Result<()> {
        self.admitted.lock().unwrap().push(request.url.clone());
        self.inner.put(request).await
    }
    async fn pop(&self) -> Result<Option<Request>> {
        self.inner.pop().await
    }
    async fn clear(&self) -> Result<()> {
        self.inner.clear().await
    }
    async fn size(&self) -> Result<usize> {
        self.inner.size().await
    }
}

#[tokio::test]
async fn explicit_page_types_must_pass_patterns_before_queueing() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[
        (
            "https://test/",
            "<a href='/products/ads'>ad</a><a href='/outside'>outside</a><a href='/products/1'>valid</a>",
        ),
        ("https://test/products/1", ""),
        ("https://test/manual", ""),
    ]));
    let settings = config(
        r#"
start_urls:
  - https://test/
  - {url: 'https://test/products/ads', page_type: detail}
  - {url: 'https://test/outside', page_type: detail}
  - {url: 'https://test/manual', page_type: manual}
  - {url: 'https://test/ads', page_type: manual}
max_depth: 1
pages:
  default: {follow: {css: a, page_type: detail}}
  detail:
    url_patterns: ['/products/']
    exclude_patterns: ['/ads']
  other: {url_patterns: ['/outside']}
  manual: {exclude_patterns: ['/ads']}
"#,
    );
    let queue = Arc::new(RecordingQueue::default());
    let mut crawler = Crawler::new(settings, directory.path(), transport)?;
    crawler.queue = Some(queue.clone());
    let result = run(&crawler).await?;
    assert_eq!(result.stats.skipped_rules, 5);
    assert_eq!(result.stats.fetched, 3);
    assert_eq!(
        *queue.admitted.lock().unwrap(),
        vec![
            "https://test/",
            "https://test/manual",
            "https://test/products/1",
        ]
    );
    Ok(())
}

#[tokio::test]
async fn seen_requests_are_rejected_before_queueing_and_after_dequeueing() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[
        (
            "https://test/",
            "<a href='/#again'>self</a><a href='/old'>old</a>",
        ),
        ("https://test/new", ""),
    ]));
    let settings = config(
        r#"
start_urls: ['https://test/old', 'https://test/#one', 'https://test/#two']
max_depth: 1
pages: {default: {follow: a}}
"#,
    );
    let queue = Arc::new(RecordingQueue::default());
    queue.inner.put(Request::get("https://test/old")).await?;
    queue.inner.put(Request::get("https://test/new")).await?;
    queue
        .inner
        .put(Request::get("https://test/new#again"))
        .await?;
    let mut crawler = Crawler::new(settings, directory.path(), transport)?;
    crawler.queue = Some(queue.clone());
    crawler.seen = Some(Arc::new(MemorySeen::default()));
    crawler
        .seen
        .as_ref()
        .unwrap()
        .add(&DefaultRequestHasher.hash(&Request::get("https://test/old"))?)
        .await?;
    let result = run(&crawler).await?;
    assert_eq!(result.stats.fetched, 2);
    assert_eq!(result.stats.skipped_duplicates, 6);
    assert_eq!(result.stats.followed_links, 0);
    assert_eq!(
        *queue.admitted.lock().unwrap(),
        vec!["https://test/", "https://test/"]
    );
    Ok(())
}

#[tokio::test]
async fn stored_requests_validate_page_patterns_before_claiming_fingerprints() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[("https://test/products/1", "")]));
    let mut crawler = Crawler::new(
        config(
            r#"
pages:
  wrong: {url_patterns: ['/books/']}
  detail: {url_patterns: ['/products/'], exclude_patterns: ['/ads']}
"#,
        ),
        directory.path(),
        transport,
    )?;
    crawler.seen = Some(Arc::new(MemorySeen::default()));
    crawler.queue = Some(Arc::new(MemoryQueue::default()));
    let mut wrong = Request::get("https://test/products/1");
    wrong.page_type = Some("wrong".into());
    crawler.queue.as_ref().unwrap().put(wrong).await?;
    let mut excluded = Request::get("https://test/products/ads");
    excluded.page_type = Some("detail".into());
    crawler.queue.as_ref().unwrap().put(excluded).await?;
    crawler
        .queue
        .as_ref()
        .unwrap()
        .put(Request::get("https://test/products/1"))
        .await?;
    let result = run(&crawler).await?;
    assert_eq!(result.stats.skipped_rules, 2);
    assert_eq!(result.stats.skipped_duplicates, 0);
    assert_eq!(result.stats.fetched, 1);
    assert_eq!(result.pages[0].request.page_type(), "detail");
    Ok(())
}

#[tokio::test]
async fn dedupe_false_bypasses_both_queue_checks() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[("https://test/", "")]));
    let mut crawler = Crawler::new(
        config("start_urls: ['https://test/', 'https://test/#again']\ndedupe: false"),
        directory.path(),
        transport,
    )?;
    crawler.seen = Some(Arc::new(MemorySeen::default()));
    crawler
        .seen
        .as_ref()
        .unwrap()
        .add(&DefaultRequestHasher.hash(&Request::get("https://test/"))?)
        .await?;
    let result = run(&crawler).await?;
    assert_eq!(result.stats.fetched, 2);
    assert_eq!(result.stats.skipped_duplicates, 0);
    Ok(())
}

#[tokio::test]
async fn follows_page_types_normalizes_dedupes_and_streams_typed_items() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[
        (
            "https://test/",
            "<a class='next' href='/p#first'>next</a><a class='next' href='/p#second'>again</a><a class='next' href='https://other.test/'>outside</a>",
        ),
        (
            "https://test/p",
            "<article><h1>A <b>book</b></h1><span>12.50</span></article><article><h1>B</h1><span>4</span></article><a href='/deeper'>deeper</a>",
        ),
    ]));
    let config = config(
        r#"
start_urls: https://test
max_depth: 1
concurrency: 3
allowed_domains: [test]
pages:
  default:
    follow: {css: "a.next", page_type: product}
  product:
    extract:
      product:
        item_css: article
        fields:
          title: h1
          price: {css: span, cast: number}
        schema:
          type: object
          required: [title, price]
          additionalProperties: false
          properties:
            title: {type: string, minLength: 1}
            price: {type: number, minimum: 0}
    follow: a
"#,
    );
    let crawler = Crawler::new(config, directory.path(), transport.clone())?;
    let result = run(&crawler).await?;
    assert_eq!(
        result.items,
        vec![
            json!({"price":12.5,"title":"A book","_type":"product"}),
            json!({"price":4.0,"title":"B","_type":"product"})
        ]
    );
    assert_eq!(result.stats.fetched, 2);
    assert_eq!(result.stats.skipped_duplicates, 1);
    assert_eq!(result.stats.skipped_rules, 2);
    assert_eq!(result.stats.followed_links, 2);
    assert_eq!(result.pages[1].request.depth, 1);
    assert_eq!(
        result.pages[1].request.parent_url.as_deref(),
        Some("https://test/")
    );
    assert!(!result.checkpoint_pending);
    Ok(())
}

#[tokio::test]
async fn schema_errors_are_fatal_and_bad_config_fails_before_network() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[("https://test/", "<h1>bad</h1>")]));
    for yaml in [
        "pages: {default: {extract: {x: {fields: {title: '['}}}}}",
        "pages: {default: {extract: {x: {fields: {title: h1}, schema: {type: invalid}}}}}",
        "pages: {default: {extract: {x: {fields: {title: h1}, schema: {$ref: 'https://test/schema'}}}}}",
        "concurrency: 0",
        "per_domain: 0",
    ] {
        assert!(
            Crawler::new(config(yaml), directory.path(), transport.clone()).is_err(),
            "{yaml}"
        );
    }
    assert!(transport.requests.lock().unwrap().is_empty());
    let config = config(
        r#"
start_urls: https://test/
pages:
  default:
    extract:
      x:
        fields: {title: h1}
        schema:
          type: object
          properties: {title: {type: number}}
"#,
    );
    let crawler = Crawler::new(config, directory.path(), transport)?;
    let error = run(&crawler).await.unwrap_err().to_string();
    assert!(error.contains("/title"), "{error}");
    assert!(error.contains("https://test/"));
    Ok(())
}

#[tokio::test]
async fn field_and_follow_cardinality_and_missing_values() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    for all in [false, true] {
        let transport = Arc::new(Fake::new(&[
            ("https://test/", "<a href='/a'>A</a><a href='/b'>B</a>"),
            ("https://test/a", "<h1>A</h1>"),
            ("https://test/b", "<h1>B</h1>"),
        ]));
        let spec = config(&format!(
            r#"
start_urls: https://test/
max_depth: 1
pages:
  default:
    follow: {{css: a, all: {all}, page_type: detail}}
    extract:
      page:
        fields:
          links: {{css: a, attr: href, all: {all}, required: true}}
          missing: {{css: aside}}
          missing_many: {{css: aside, all: true}}
  detail: {{}}
"#
        ));
        let result = run(&Crawler::new(spec, directory.path(), transport)?).await?;
        assert_eq!(result.stats.fetched, if all { 3 } else { 2 });
        assert_eq!(
            result.items[0]["links"],
            if all {
                json!(["https://test/a", "https://test/b"])
            } else {
                json!("https://test/a")
            }
        );
        assert_eq!(result.items[0]["missing"], Value::Null);
        assert_eq!(result.items[0]["missing_many"], json!([]));
    }
    for field in [
        "{css: aside, required: true}",
        "{css: a, attr: title, required: true}",
    ] {
        let transport = Arc::new(Fake::new(&[("https://test/", "<a>A</a>")]));
        let spec = config(&format!(
            "start_urls: https://test/\npages:\n  default:\n    extract:\n      page:\n        fields:\n          value: {field}\n"
        ));
        let error = run(&Crawler::new(spec, directory.path(), transport)?)
            .await
            .unwrap_err();
        assert!(
            error.to_string().contains("required field value"),
            "{error}"
        );
    }
    Ok(())
}

#[test]
fn unsupported_python_and_transport_fields_are_rejected() {
    for yaml in [
        "pages: {default: {extract: {x: {fields: {title: h1}, item_model: items.Product}}}}",
        "pages: {default: {extract: {x: {fields: {title: {llm_extract: title}}}}}}",
        "request_defaults: {impersonate: chrome}",
        "pipelines: [{class: pipelines.Output}]",
        "unknown: true",
    ] {
        assert!(
            serde_saphyr::from_str::<SpiderConfig>(yaml).is_err(),
            "{yaml}"
        );
    }
}

#[tokio::test]
async fn memory_state_and_default_request_fingerprint() -> Result<()> {
    let queue = MemoryQueue::default();
    let seen = Arc::new(MemorySeen::default());
    let mut first = Request::get("https://example.com/?b=2&utm_source=x&a=1#x");
    first.page_type = Some("detail".into());
    first.options.headers.insert("x-test".into(), "yes".into());
    queue.put(first.clone()).await?;
    queue.put(Request::get("https://example.com/next")).await?;
    assert_eq!(queue.size().await?, 2);
    assert_eq!(
        queue.pop().await?.unwrap().page_type.as_deref(),
        Some("detail")
    );
    queue.clear().await?;
    assert!(queue.pop().await?.is_none());
    let hash = DefaultRequestHasher.hash(&first)?;
    assert_eq!(
        hash,
        DefaultRequestHasher.hash(&Request::get("https://example.com/?a=1&b=2"))?
    );
    let mut post = first;
    post.method = "POST".into();
    assert_ne!(hash, DefaultRequestHasher.hash(&post)?);
    let mut tasks = tokio::task::JoinSet::new();
    for _ in 0..20 {
        let seen = seen.clone();
        tasks.spawn(async move { seen.add("same").await });
    }
    let mut new = 0;
    while let Some(result) = tasks.join_next().await {
        if result?? {
            new += 1;
        }
    }
    assert_eq!(new, 1);
    assert!(seen.contains("same").await?);
    assert_eq!(seen.size().await?, 1);
    Ok(())
}

struct Overlap {
    barrier: Barrier,
    active: AtomicUsize,
    peak: AtomicUsize,
    processed: AtomicUsize,
}
#[async_trait]
impl Pipeline for Overlap {
    async fn process(&self, item: Value) -> Result<Option<Value>> {
        let active = self.active.fetch_add(1, Ordering::SeqCst) + 1;
        self.peak.fetch_max(active, Ordering::SeqCst);
        self.barrier.wait().await;
        tokio::task::yield_now().await;
        self.processed.fetch_add(1, Ordering::SeqCst);
        self.active.fetch_sub(1, Ordering::SeqCst);
        Ok(Some(item))
    }
}
struct IncrementalParser {
    pipeline: Arc<Overlap>,
}
#[async_trait]
impl ResponseParser for IncrementalParser {
    async fn parse(&self, _: &Response, sink: &ItemSink<'_>) -> Result<Vec<Request>> {
        for index in 0..4 {
            sink.emit(json!({"index":index})).await?;
            assert!(self.pipeline.processed.load(Ordering::SeqCst) > index);
        }
        Ok(vec![])
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn pipeline_overlap_is_bounded_by_crawl_concurrency() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    for concurrency in [1, 2, 3] {
        let transport = Arc::new(Fake::new(&[("https://test/", "")]));
        let settings = SpiderConfig {
            concurrency,
            dedupe: webuse::dedupe::Dedupe::Enabled(false),
            start_urls: serde_json::from_value(json!([
                "https://test/",
                "https://test/",
                "https://test/",
                "https://test/",
                "https://test/",
                "https://test/"
            ]))?,
            ..Default::default()
        };
        let pipeline = Arc::new(Overlap {
            barrier: Barrier::new(concurrency),
            active: AtomicUsize::new(0),
            peak: AtomicUsize::new(0),
            processed: AtomicUsize::new(0),
        });
        let mut crawler = Crawler::new(settings, directory.path(), transport)?;
        crawler.pipelines.push(pipeline.clone());
        crawler.parser = Arc::new(IncrementalParser {
            pipeline: pipeline.clone(),
        });
        let result = run(&crawler).await?;
        assert_eq!(result.items.len(), 24);
        assert_eq!(pipeline.peak.load(Ordering::SeqCst), concurrency);
    }
    Ok(())
}

#[tokio::test]
async fn download_failures_are_collected_and_request_budget_is_exact() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[]));
    let settings = SpiderConfig {
        start_urls: serde_json::from_value(json!([
            "https://test/1",
            "https://test/2",
            "https://test/3"
        ]))?,
        max_requests: Some(2),
        concurrency: 3,
        ..Default::default()
    };
    let crawler = Crawler::new(settings, directory.path(), transport.clone())?;
    let result = run(&crawler).await?;
    assert_eq!(result.errors.len(), 2);
    assert_eq!(result.stats.queued, 2);
    assert_eq!(transport.requests.lock().unwrap().len(), 2);
    Ok(())
}

#[tokio::test]
async fn stored_frontier_is_drained_and_seen_survives_a_second_run() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[
        ("https://test/", "<a href='/next'>next</a>"),
        ("https://test/next", "done"),
    ]));
    let mut crawler = Crawler::new(
        config("max_depth: 1\npages: {default: {follow: a}}"),
        directory.path(),
        transport,
    )?;
    crawler.seen = Some(Arc::new(MemorySeen::default()));
    crawler.queue = Some(Arc::new(MemoryQueue::default()));
    crawler
        .queue
        .as_ref()
        .unwrap()
        .put(Request::get("https://test"))
        .await?;
    assert_eq!(run(&crawler).await?.stats.fetched, 2);
    crawler
        .queue
        .as_ref()
        .unwrap()
        .put(Request::get("https://test"))
        .await?;
    let result = run(&crawler).await?;
    assert_eq!(result.stats.fetched, 0);
    assert_eq!(result.stats.skipped_duplicates, 1);
    Ok(())
}

struct BlockingPipeline {
    started: Notify,
    closed: AtomicUsize,
    active: Arc<AtomicUsize>,
}
struct Active(Arc<AtomicUsize>);
impl Drop for Active {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}
#[async_trait]
impl Pipeline for BlockingPipeline {
    async fn process(&self, _: Value) -> Result<Option<Value>> {
        self.active.fetch_add(1, Ordering::SeqCst);
        let _active = Active(self.active.clone());
        self.started.notify_one();
        std::future::pending().await
    }
    async fn close(&self) -> Result<()> {
        assert_eq!(self.active.load(Ordering::SeqCst), 0);
        self.closed.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}
#[tokio::test]
async fn cancellation_drains_workers_before_closing_pipelines() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[("https://test/", "<h1>title</h1>")]));
    let mut crawler = Crawler::new(
        config("start_urls: https://test\npages: {default: {extract: {x: {fields: {title: h1}}}}}"),
        directory.path(),
        transport,
    )?;
    let pipeline = Arc::new(BlockingPipeline {
        started: Notify::new(),
        closed: AtomicUsize::new(0),
        active: Arc::new(AtomicUsize::new(0)),
    });
    crawler.pipelines.push(pipeline.clone());
    let cancellation = CancellationToken::new();
    let cancel = cancellation.clone();
    let started = pipeline.clone();
    let trigger = tokio::spawn(async move {
        started.started.notified().await;
        cancel.cancel();
    });
    let result = tokio::time::timeout(Duration::from_secs(5), crawler.run(cancellation)).await??;
    trigger.await?;
    assert_eq!(result.close_reason.as_deref(), Some("cancelled"));
    assert_eq!(pipeline.closed.load(Ordering::SeqCst), 1);
    Ok(())
}

struct StopParser;
#[async_trait]
impl ResponseParser for StopParser {
    async fn parse(&self, _: &Response, _: &ItemSink<'_>) -> Result<Vec<Request>> {
        Err(Control::CloseSpider("enough".into()).into())
    }
}
#[tokio::test]
async fn close_spider_clears_frontier() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let mut crawler = Crawler::new(
        SpiderConfig {
            start_urls: serde_json::from_value(json!(["https://test/", "https://test/next"]))?,
            concurrency: 1,
            ..Default::default()
        },
        directory.path(),
        Arc::new(Fake::new(&[("https://test/", "")])),
    )?;
    crawler.queue = Some(Arc::new(MemoryQueue::default()));
    crawler.parser = Arc::new(StopParser);
    let result = run(&crawler).await?;
    assert_eq!(result.close_reason.as_deref(), Some("enough"));
    assert_eq!(crawler.queue.as_ref().unwrap().size().await?, 0);
    Ok(())
}

#[tokio::test]
async fn robots_are_cached_and_enforced() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(Fake::new(&[
        (
            "https://test/robots.txt",
            "User-agent: *\nDisallow: /private",
        ),
        ("https://test/", ""),
        ("https://test/allowed", ""),
    ]));
    let settings = SpiderConfig {
        start_urls: serde_json::from_value::<Seeds>(json!([
            "https://test/",
            "https://test/allowed",
            "https://test/private"
        ]))?,
        robots_txt: true,
        concurrency: 3,
        ..Default::default()
    };
    let result = run(&Crawler::new(
        settings,
        directory.path(),
        transport.clone(),
    )?)
    .await?;
    assert_eq!(result.stats.skipped_robots, 1);
    assert_eq!(result.stats.fetched, 2);
    assert_eq!(
        transport
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.url.ends_with("robots.txt"))
            .count(),
        1
    );
    Ok(())
}

struct BrokenQueue;
#[async_trait]
impl RequestQueue for BrokenQueue {
    async fn put(&self, _: Request) -> Result<()> {
        Ok(())
    }
    async fn pop(&self) -> Result<Option<Request>> {
        bail!("state unavailable")
    }
    async fn clear(&self) -> Result<()> {
        Ok(())
    }
    async fn size(&self) -> Result<usize> {
        Ok(0)
    }
}
#[tokio::test]
async fn state_errors_propagate_without_hanging() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let mut crawler = Crawler::new(
        SpiderConfig::default(),
        directory.path(),
        Arc::new(Fake::new(&[])),
    )?;
    crawler.queue = Some(Arc::new(BrokenQueue));
    assert!(
        run(&crawler)
            .await
            .unwrap_err()
            .to_string()
            .contains("state unavailable")
    );
    Ok(())
}

#[tokio::test]
async fn shares_the_python_crawl_contract() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let fixture: Value = serde_json::from_str(include_str!("fixtures/core.json"))?;
    let settings: SpiderConfig = serde_json::from_value(fixture["config"].clone())?;
    let pages = fixture["pages"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(url, html)| (url.clone(), html.as_str().unwrap().to_owned()))
        .collect();
    let crawler = Crawler::new(
        settings,
        directory.path(),
        Arc::new(Fake {
            pages,
            requests: Mutex::new(vec![]),
        }),
    )?;
    let result = run(&crawler).await?;
    assert_eq!(serde_json::to_value(result.items)?, fixture["items"]);
    assert_eq!(serde_json::to_value(result.stats)?, fixture["stats"]);
    assert_eq!(serde_json::to_value(result.visited)?, fixture["visited"]);
    Ok(())
}

struct LimitedTransport {
    active: AtomicUsize,
    peak: AtomicUsize,
}
#[async_trait]
impl Transport for LimitedTransport {
    async fn execute(&self, request: Request) -> Result<Response> {
        let active = self.active.fetch_add(1, Ordering::SeqCst) + 1;
        self.peak.fetch_max(active, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(5)).await;
        self.active.fetch_sub(1, Ordering::SeqCst);
        Ok(Response {
            url: request.url.clone(),
            status: 200,
            headers: BTreeMap::new(),
            body: Bytes::new(),
            request,
        })
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn per_domain_download_limit_is_enforced() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    let transport = Arc::new(LimitedTransport {
        active: AtomicUsize::new(0),
        peak: AtomicUsize::new(0),
    });
    let settings = SpiderConfig {
        start_urls: serde_json::from_value(json!([
            "https://test/1",
            "https://test/2",
            "https://test/3",
            "https://test/4"
        ]))?,
        concurrency: 4,
        per_domain: Some(2),
        ..Default::default()
    };
    let result = run(&Crawler::new(
        settings,
        directory.path(),
        transport.clone(),
    )?)
    .await?;
    assert_eq!(result.stats.fetched, 4);
    assert_eq!(transport.peak.load(Ordering::SeqCst), 2);
    Ok(())
}

struct Lifecycle {
    name: &'static str,
    events: Arc<Mutex<Vec<String>>>,
    fail_open: bool,
    fail_close: bool,
}
#[async_trait]
impl Pipeline for Lifecycle {
    async fn open(&self) -> Result<()> {
        self.events
            .lock()
            .unwrap()
            .push(format!("open {}", self.name));
        if self.fail_open {
            bail!("opening failed");
        }
        Ok(())
    }
    async fn process(&self, _: Value) -> Result<Option<Value>> {
        bail!("processing failed")
    }
    async fn close(&self) -> Result<()> {
        self.events
            .lock()
            .unwrap()
            .push(format!("close {}", self.name));
        if self.fail_close {
            bail!("closing failed");
        }
        Ok(())
    }
}
#[tokio::test]
async fn lifecycle_preserves_primary_and_cleanup_errors() -> Result<()> {
    let directory = tempfile::tempdir().unwrap();
    for fail_open in [false, true] {
        let events = Arc::new(Mutex::new(vec![]));
        let mut crawler = Crawler::new(
            config(
                "start_urls: https://test/\npages: {default: {extract: {x: {fields: {title: h1}}}}}",
            ),
            directory.path(),
            Arc::new(Fake::new(&[("https://test/", "<h1>title</h1>")])),
        )?;
        crawler.pipelines = vec![
            Arc::new(Lifecycle {
                name: "one",
                events: events.clone(),
                fail_open: false,
                fail_close: true,
            }),
            Arc::new(Lifecycle {
                name: "two",
                events: events.clone(),
                fail_open,
                fail_close: false,
            }),
        ];
        let error = run(&crawler).await.unwrap_err().to_string();
        assert!(error.contains(if fail_open {
            "opening failed"
        } else {
            "processing failed"
        }));
        assert!(error.contains("closing failed"));
        assert_eq!(
            *events.lock().unwrap(),
            if fail_open {
                vec!["open one", "open two", "close one"]
            } else {
                vec!["open one", "open two", "close two", "close one"]
            }
        );
    }
    Ok(())
}

#[test]
fn robots_match_python_prefix_group_and_status_semantics() {
    use webuse::policy::Robots;
    let response = |status, body: &str| Response {
        url: "https://test/robots.txt".into(),
        status,
        headers: BTreeMap::new(),
        body: Bytes::copy_from_slice(body.as_bytes()),
        request: Request::get("https://test/robots.txt"),
    };
    let parser = Robots::from_response(Some(&response(
        200,
        "User-agent: webuse\n# comment between group lines\nDisallow: /secret%20path\n\nUser-agent: *\nDisallow: /\n",
    )));
    assert!(!parser.allowed("webuse/1.0", "https://test/secret%20path"));
    assert!(parser.allowed("webuse/1.0", "https://test/public"));
    assert!(!parser.allowed("other", "https://test/public"));
    let parser = Robots::from_response(Some(&response(
        200,
        "User-agent: webuse\n\nUser-agent: other\nDisallow: /\n",
    )));
    assert!(parser.allowed("webuse", "https://test/"));
    for status in [401, 403] {
        assert!(
            !Robots::from_response(Some(&response(status, ""))).allowed("webuse", "https://test/")
        );
    }
    assert!(
        Robots::from_response(Some(&response(404, "Disallow: /")))
            .allowed("webuse", "https://test/")
    );
    assert!(Robots::from_response(None).allowed("webuse", "https://test/"));
}
