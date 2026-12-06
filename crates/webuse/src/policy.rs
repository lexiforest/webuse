use anyhow::{Result, ensure};
use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use url::Url;

use crate::model::{Request, Response};

pub fn classify_request(request: &mut Request, patterns: &[crate::config::PagePattern]) -> bool {
    if let Some(page_type) = request
        .page_type
        .as_deref()
        .filter(|value| !value.is_empty())
    {
        return patterns
            .iter()
            .filter(|pattern| pattern.page_type == page_type)
            .all(|pattern| pattern.allows(&request.url));
    }
    for pattern in patterns {
        if pattern.matches(&request.url) {
            request.page_type = Some(pattern.page_type.clone());
            break;
        }
    }
    true
}

pub fn normalize_url(value: &str) -> Result<String> {
    let mut url = Url::parse(value)?;
    ensure!(
        matches!(url.scheme(), "http" | "https"),
        "only HTTP(S) requests are supported: {value}"
    );
    url.set_fragment(None);
    Ok(url.into())
}
pub fn domain(value: &str) -> Result<String> {
    let url = Url::parse(value)?;
    let host = url.host_str().unwrap_or_default();
    Ok(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.into(),
    })
}
pub fn followup(mut next: Request, parent: &Request) -> Result<Request> {
    next.url = Url::parse(&parent.url)?.join(&next.url)?.into();
    if next.depth == 0 {
        next.depth = parent.depth + 1;
    }
    next.parent_url = Some(parent.url.clone());
    Ok(next)
}

/// Prefix-rule behavior follows urllib.robotparser, used by the Python engine.
/// Robots rules are cached per origin by the engine.
#[derive(Default)]
pub struct Robots {
    disallow_all: bool,
    groups: Vec<RobotGroup>,
}
type RobotGroup = (Vec<String>, Vec<(String, bool)>);
fn robots_path(value: &str) -> String {
    const ESCAPE: &percent_encoding::AsciiSet = &NON_ALPHANUMERIC
        .remove(b'/')
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    let decoded = percent_decode_str(value).decode_utf8_lossy();
    utf8_percent_encode(&decoded, ESCAPE).to_string()
}
impl Robots {
    pub fn from_response(response: Option<&Response>) -> Self {
        let Some(response) = response else {
            return Self::default();
        };
        if matches!(response.status, 401 | 403) {
            return Self {
                disallow_all: true,
                ..Self::default()
            };
        }
        if (400..500).contains(&response.status) {
            return Self::default();
        }
        let mut result = Self::default();
        let mut agents = Vec::new();
        let mut rules = Vec::new();
        let mut state = 0;
        for line in response.text().lines().chain(std::iter::once("")) {
            if line.is_empty() {
                if state == 2 {
                    result
                        .groups
                        .push((std::mem::take(&mut agents), std::mem::take(&mut rules)));
                }
                agents.clear();
                state = 0;
            }
            let line = line.split('#').next().unwrap_or("").trim();
            if line.is_empty() {
                continue;
            }
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            let value = value.trim();
            match key.trim().to_lowercase().as_str() {
                "user-agent" => {
                    if state == 2 {
                        result
                            .groups
                            .push((std::mem::take(&mut agents), std::mem::take(&mut rules)));
                    }
                    agents.push(percent_decode_str(value).decode_utf8_lossy().to_lowercase());
                    state = 1;
                }
                "allow" | "disallow" if !agents.is_empty() => {
                    rules.push((
                        robots_path(value),
                        key.trim().eq_ignore_ascii_case("allow") || value.is_empty(),
                    ));
                    state = 2;
                }
                "crawl-delay" | "request-rate" if !agents.is_empty() => state = 2,
                _ => {}
            }
        }
        result
    }
    pub fn allowed(&self, agent: &str, url: &str) -> bool {
        if self.disallow_all {
            return false;
        }
        let agent = agent.split('/').next().unwrap_or(agent).to_lowercase();
        let specific = self.groups.iter().find(|(agents, _)| {
            !agents.iter().any(|value| value == "*")
                && agents
                    .iter()
                    .any(|value| value != "*" && agent.contains(value))
        });
        let group = specific.or_else(|| {
            self.groups
                .iter()
                .find(|(agents, _)| agents.iter().any(|v| v == "*"))
        });
        let Ok(url) = Url::parse(url) else {
            return true;
        };
        let path = match url.query() {
            Some(query) => format!("{}?{query}", url.path()),
            None => url.path().into(),
        };
        let path = robots_path(&path);
        group
            .and_then(|(_, rules)| {
                rules
                    .iter()
                    .find(|(prefix, _)| prefix == "*" || path.starts_with(prefix))
            })
            .map(|(_, allowed)| *allowed)
            .unwrap_or(true)
    }
}
