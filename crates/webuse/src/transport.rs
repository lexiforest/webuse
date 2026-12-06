use std::{
    collections::BTreeMap,
    io::Read,
    sync::{Arc, Mutex},
    time::Duration,
};

use anyhow::{Context, Result, bail, ensure};
use async_trait::async_trait;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{
    Method,
    header::{HeaderMap, HeaderName, HeaderValue},
};
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::TokioExecutor,
};
use url::Url;

use crate::model::{Request, Response};

/// Crawl and HTTP pipeline code depend only on this interface.
#[async_trait]
pub trait Transport: Send + Sync {
    async fn execute(&self, request: Request) -> Result<Response>;
}

#[derive(Clone)]
pub struct HyperTransport {
    client: Client<HttpsConnector<HttpConnector>, Full<Bytes>>,
    cookies: Arc<Mutex<cookie_store::CookieStore>>,
}

impl Default for HyperTransport {
    fn default() -> Self {
        let connector = HttpsConnectorBuilder::new()
            .with_webpki_roots()
            .https_or_http()
            .enable_http1()
            .enable_http2()
            .build();
        Self {
            client: Client::builder(TokioExecutor::new()).build(connector),
            cookies: Arc::new(Mutex::new(cookie_store::CookieStore::default())),
        }
    }
}

#[async_trait]
impl Transport for HyperTransport {
    async fn execute(&self, request: Request) -> Result<Response> {
        request.options.validate()?;
        let timeout = request.options.timeout.unwrap_or(30.0);
        tokio::time::timeout(Duration::from_secs_f64(timeout), self.download(request))
            .await
            .context("HTTP request timed out")?
    }
}

impl HyperTransport {
    async fn download(&self, request: Request) -> Result<Response> {
        let options = &request.options;
        let mut url = Url::parse(&request.url)?;
        ensure!(
            matches!(url.scheme(), "http" | "https"),
            "unsupported URL scheme"
        );
        url.set_fragment(None);
        if !options.params.is_empty() {
            let mut query = url.query_pairs_mut();
            for (key, value) in &options.params {
                let values = value
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or(std::slice::from_ref(value));
                for value in values {
                    query.append_pair(key, value.as_str().unwrap_or(&value.to_string()));
                }
            }
        }
        let mut method: Method = request.method.parse()?;
        let mut headers = HeaderMap::new();
        for (key, value) in &options.headers {
            headers.insert(
                HeaderName::from_bytes(key.as_bytes())?,
                HeaderValue::from_str(value)?,
            );
        }
        if !headers.contains_key("user-agent") {
            headers.insert("user-agent", HeaderValue::from_static("webuse"));
        }
        if !headers.contains_key("accept-encoding") {
            headers.insert("accept-encoding", HeaderValue::from_static("gzip, deflate"));
        }
        if !options.cookies.is_empty() {
            headers.insert(
                "cookie",
                HeaderValue::from_str(
                    &options
                        .cookies
                        .iter()
                        .map(|(k, v)| format!("{k}={v}"))
                        .collect::<Vec<_>>()
                        .join("; "),
                )?,
            );
        }
        let mut body = if let Some(json) = &options.json {
            if !headers.contains_key("content-type") {
                headers.insert("content-type", HeaderValue::from_static("application/json"));
            }
            Bytes::from(serde_json::to_vec(json)?)
        } else {
            Bytes::from(options.data.clone().unwrap_or_default())
        };
        for redirects in 0..=options.max_redirects.unwrap_or(30) {
            let mut outgoing = hyper::Request::builder()
                .method(method.clone())
                .uri(url.as_str())
                .body(Full::new(body.clone()))?;
            *outgoing.headers_mut() = headers.clone();
            if !outgoing.headers().contains_key("cookie") {
                let cookie = self
                    .cookies
                    .lock()
                    .unwrap()
                    .get_request_values(&url)
                    .map(|(key, value)| format!("{key}={value}"))
                    .collect::<Vec<_>>()
                    .join("; ");
                if !cookie.is_empty() {
                    outgoing
                        .headers_mut()
                        .insert("cookie", HeaderValue::from_str(&cookie)?);
                }
            }
            let incoming = self.client.request(outgoing).await?;
            let status = incoming.status();
            let response_headers = incoming.headers().clone();
            {
                let mut jar = self.cookies.lock().unwrap();
                for cookie in response_headers.get_all("set-cookie") {
                    if let Ok(value) = cookie.to_str() {
                        let _ = jar.parse(value, &url);
                    }
                }
            }
            if options.allow_redirects.unwrap_or(true)
                && matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308)
                && let Some(location) = response_headers.get("location")
            {
                ensure!(
                    redirects < options.max_redirects.unwrap_or(30),
                    "too many redirects"
                );
                let next = url.join(location.to_str()?)?;
                ensure!(
                    matches!(next.scheme(), "http" | "https"),
                    "redirect has unsupported URL scheme"
                );
                if next.origin() != url.origin() {
                    for name in ["authorization", "cookie", "proxy-authorization", "host"] {
                        headers.remove(name);
                    }
                }
                if (status.as_u16() == 303 && method != Method::HEAD)
                    || (matches!(status.as_u16(), 301 | 302) && method == Method::POST)
                {
                    method = Method::GET;
                    body = Bytes::new();
                    headers.remove("content-type");
                    headers.remove("content-length");
                }
                url = next;
                // Dropping a redirect body avoids waiting on an unbounded response.
                continue;
            }
            let raw = incoming.into_body().collect().await?.to_bytes();
            let encoding = response_headers
                .get("content-encoding")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            let body = match encoding {
                "" | "identity" => raw,
                "gzip" => {
                    let mut decoded = Vec::new();
                    flate2::read::GzDecoder::new(raw.as_ref()).read_to_end(&mut decoded)?;
                    Bytes::from(decoded)
                }
                "deflate" => {
                    let mut decoded = Vec::new();
                    flate2::read::ZlibDecoder::new(raw.as_ref()).read_to_end(&mut decoded)?;
                    Bytes::from(decoded)
                }
                other => bail!("unsupported content encoding: {other}"),
            };
            let headers: BTreeMap<_, _> = response_headers
                .iter()
                .map(|(key, value)| {
                    (
                        key.to_string(),
                        String::from_utf8_lossy(value.as_bytes()).into_owned(),
                    )
                })
                .collect();
            return Ok(Response {
                url: url.to_string(),
                status: status.as_u16(),
                headers,
                body,
                request,
            });
        }
        bail!("too many redirects")
    }
}
