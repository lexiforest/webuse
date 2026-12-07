use std::{
    convert::Infallible,
    io::Write,
    sync::{Arc, Mutex},
    time::Duration,
};

use anyhow::Result;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{
    Request as HttpRequest, Response as HttpResponse, body::Incoming, service::service_fn,
};
use hyper_util::rt::TokioIo;
use serde_json::json;
use tokio::net::TcpListener;
use webuse::{HyperTransport, Request, Transport};

async fn server() -> Result<(String, tokio::task::JoinHandle<()>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let requests = Arc::new(Mutex::new(Vec::<String>::new()));
    let task = tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                break;
            };
            let requests = requests.clone();
            tokio::spawn(async move {
                let service = service_fn(move |request: HttpRequest<Incoming>| {
                    let requests = requests.clone();
                    async move {
                        let (parts, body) = request.into_parts();
                        requests.lock().unwrap().push(parts.uri.to_string());
                        let body = body.collect().await.unwrap().to_bytes();
                        let builder = HttpResponse::builder();
                        let response = match parts.uri.path() {
                            "/redirect" => builder.status(302).header("location","/echo").header("set-cookie","token=abc; Path=/").body(Full::new(Bytes::new())).unwrap(),
                            "/loop" => builder.status(302).header("location","/loop").body(Full::new(Bytes::new())).unwrap(),
                            "/gzip" => {
                                let mut encoder = flate2::write::GzEncoder::new(Vec::new(),flate2::Compression::default());
                                encoder.write_all(b"<h1>compressed</h1>").unwrap();
                                builder.header("content-encoding","gzip").body(Full::new(Bytes::from(encoder.finish().unwrap()))).unwrap()
                            }
                            "/slow" => { tokio::time::sleep(Duration::from_secs(1)).await; builder.body(Full::new(Bytes::new())).unwrap() }
                            "/missing" => builder.status(404).body(Full::new(Bytes::from_static(b"not found"))).unwrap(),
                            "/page" => builder.body(Full::new(Bytes::from_static(b"<h1>Page title</h1>"))).unwrap(),
                            _ => builder.header("content-type","application/json").body(Full::new(Bytes::from(json!({
                                "method":parts.method.as_str(),"uri":parts.uri.to_string(),
                                "cookie":parts.headers.get("cookie").and_then(|v|v.to_str().ok()),
                                "custom":parts.headers.get("x-test").and_then(|v|v.to_str().ok()),
                                "body":String::from_utf8_lossy(&body),
                            }).to_string()))).unwrap(),
                        };
                        Ok::<_, Infallible>(response)
                    }
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(socket), service)
                    .await;
            });
        }
    });
    Ok((format!("http://{address}"), task))
}

#[tokio::test]
async fn hyper_handles_redirects_cookies_payloads_compression_and_statuses() -> Result<()> {
    let (base, server) = server().await?;
    let transport = HyperTransport::default();
    let mut request = Request::get(format!("{base}/redirect"));
    request.method = "POST".into();
    request.options.json = Some(json!({"hello":"world"}));
    let response = transport.execute(request).await?;
    let item: serde_json::Value = serde_json::from_slice(&response.body)?;
    assert_eq!(response.url, format!("{base}/echo"));
    assert_eq!(item["method"], "GET");
    assert_eq!(item["cookie"], "token=abc");
    assert_eq!(item["body"], "");
    let mut request = Request::get(format!("{base}/echo"));
    request.method = "POST".into();
    request.options.json = Some(json!({"n":3}));
    request
        .options
        .headers
        .insert("x-test".into(), "value".into());
    request.options.params.insert("q".into(), "a b".into());
    let item: serde_json::Value = serde_json::from_slice(&transport.execute(request).await?.body)?;
    assert_eq!(item["body"], r#"{"n":3}"#);
    assert_eq!(item["uri"], "/echo?q=a+b");
    assert_eq!(item["custom"], "value");
    assert_eq!(item["cookie"], "token=abc");
    assert_eq!(
        transport
            .execute(Request::get(format!("{base}/gzip")))
            .await?
            .text(),
        "<h1>compressed</h1>"
    );
    assert_eq!(
        transport
            .execute(Request::get(format!("{base}/missing")))
            .await?
            .status,
        404
    );
    let mut request = Request::get(format!("{base}/redirect"));
    request.options.allow_redirects = Some(false);
    assert_eq!(transport.execute(request).await?.status, 302);
    server.abort();
    Ok(())
}

#[tokio::test]
async fn hyper_limits_redirects_and_times_out() -> Result<()> {
    let (base, server) = server().await?;
    let transport = HyperTransport::default();
    let mut request = Request::get(format!("{base}/loop"));
    request.options.max_redirects = Some(2);
    assert!(
        transport
            .execute(request)
            .await
            .unwrap_err()
            .to_string()
            .contains("redirects")
    );
    let mut request = Request::get(format!("{base}/slow"));
    request.options.timeout = Some(0.02);
    assert!(
        transport
            .execute(request)
            .await
            .unwrap_err()
            .to_string()
            .contains("timed out")
    );
    server.abort();
    Ok(())
}

#[tokio::test]
async fn executable_runs_a_yaml_project_and_writes_jsonl() -> Result<()> {
    let (base, server) = server().await?;
    let directory = tempfile::tempdir()?;
    tokio::fs::write(directory.path().join("webuse.yaml"),format!(
        "name: example\nspiders:\n  page:\n    start_urls: {base}/page\n    pages:\n      default:\n        extract:\n          page:\n            fields:\n              title: h1\n"
    )).await?;
    let cwd = directory.path().to_owned();
    let output = tokio::task::spawn_blocking(move || {
        std::process::Command::new(env!("CARGO_BIN_EXE_webuse-rs"))
            .current_dir(cwd)
            .args(["crawl", "--spider", "page", "-o", "items.jsonl"])
            .output()
    })
    .await??;
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let item: serde_json::Value = serde_json::from_slice(&output.stdout)?;
    assert_eq!(item, json!({"title":"Page title","_type":"page"}));
    assert_eq!(
        tokio::fs::read(directory.path().join("items.jsonl")).await?,
        output.stdout
    );
    let stderr = String::from_utf8(output.stderr)?;
    let summary: serde_json::Value = serde_json::from_str(stderr.lines().last().unwrap())?;
    assert_eq!(summary["stats"]["fetched"], 1);
    server.abort();
    Ok(())
}
