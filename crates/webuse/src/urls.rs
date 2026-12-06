//! URL resolution for known HTML attributes.
use regex::Regex;
use scraper::ElementRef;
use std::sync::LazyLock;
use url::Url;

fn space(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{000c}')
}

pub(crate) fn absolute(value: &str, base: &Url) -> String {
    let trimmed = value.trim_matches(space);
    if trimmed.is_empty() {
        return value.into();
    }
    // Preserve already absolute URLs, including opaque schemes and data payloads.
    if Url::parse(trimmed).is_ok() {
        return trimmed.into();
    }
    base.join(trimmed)
        .map(String::from)
        .unwrap_or_else(|_| value.into())
}

fn srcset(value: &str, base: &Url) -> String {
    let bytes = value.as_bytes();
    let mut position = 0;
    let mut copied = 0;
    let mut result = String::new();
    while position < bytes.len() {
        while position < bytes.len() && (space(bytes[position] as char) || bytes[position] == b',')
        {
            position += 1;
        }
        let start = position;
        while position < bytes.len() && !space(bytes[position] as char) {
            position += 1;
        }
        let mut end = position;
        while end > start && bytes[end - 1] == b',' {
            end -= 1;
        }
        if end > start {
            result.push_str(&value[copied..start]);
            result.push_str(&absolute(&value[start..end], base));
            copied = end;
        }
        if end < position {
            continue;
        }
        let mut depth = 0;
        while position < bytes.len() {
            let c = bytes[position];
            position += 1;
            match c {
                b'(' => depth += 1,
                b')' if depth > 0 => depth -= 1,
                b',' if depth == 0 => break,
                _ => {}
            }
        }
    }
    result.push_str(&value[copied..]);
    result
}

pub(crate) fn attribute(
    element: ElementRef<'_>,
    attr: &str,
    base: &Url,
    document_url: &Url,
) -> Option<String> {
    let node = element.value();
    let value = if let Some((prefix, local)) = attr.split_once(':') {
        node.attrs
            .iter()
            .find(|(name, _)| {
                name.prefix.as_deref() == Some(prefix) && name.local.as_ref() == local
            })
            .map(|(_, value)| value.as_ref())
    } else {
        node.attr(attr)
    }?;
    let tag = node.name();
    if matches!(attr, "srcset" | "imagesrcset") {
        return Some(srcset(value, base));
    }
    let object_base = if matches!(tag, "object" | "applet")
        && matches!(attr, "data" | "classid" | "code" | "archive")
    {
        node.attr("codebase").and_then(|v| base.join(v).ok())
    } else {
        None
    };
    let base = object_base.as_ref().unwrap_or(base);
    if tag == "applet" && attr == "archive" {
        static ARCHIVE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"[^, \t\n\r\x0c]+").unwrap());
        return Some(
            ARCHIVE
                .replace_all(value, |m: &regex::Captures<'_>| absolute(&m[0], base))
                .into_owned(),
        );
    }
    if matches!(attr, "ping" | "archive" | "profile" | "itemtype") {
        static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^ \t\n\r\x0c]+").unwrap());
        return Some(
            WORD.replace_all(value, |m: &regex::Captures<'_>| absolute(&m[0], base))
                .into_owned(),
        );
    }
    if matches!(
        attr,
        "href"
            | "src"
            | "action"
            | "formaction"
            | "poster"
            | "cite"
            | "background"
            | "longdesc"
            | "usemap"
            | "manifest"
            | "codebase"
            | "classid"
            | "itemid"
            | "xlink:href"
    ) || (attr == "data" && tag == "object")
        || (attr == "code" && tag == "applet")
    {
        return Some(absolute(
            value,
            if tag == "base" { document_url } else { base },
        ));
    }
    if tag == "param"
        && attr == "value"
        && node
            .attr("valuetype")
            .is_some_and(|v| v.eq_ignore_ascii_case("ref"))
    {
        return Some(absolute(value, base));
    }
    if tag == "meta" && attr == "content" {
        if node
            .attr("http-equiv")
            .is_some_and(|v| v.eq_ignore_ascii_case("refresh"))
        {
            static REFRESH: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(r"(?is)^(\s*[0-9]+(?:\.[0-9]+)?\s*[;,]\s*(?:url\s*=\s*)?)(.*)$").unwrap()
            });
            if let Some(m) = REFRESH.captures(value) {
                let url = m[2].trim_matches(space);
                let quoted = url.len() >= 2
                    && (url.starts_with('\'') || url.starts_with('"'))
                    && url.as_bytes().first() == url.as_bytes().last();
                return Some(if quoted {
                    format!(
                        "{}{}{}{}",
                        &m[1],
                        &url[..1],
                        absolute(&url[1..url.len() - 1], base),
                        &url[..1]
                    )
                } else {
                    format!("{}{}", &m[1], absolute(url, base))
                });
            }
        }
        let property = node
            .attr("property")
            .or_else(|| node.attr("name"))
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(
            property.as_str(),
            "og:url"
                | "og:image"
                | "og:image:url"
                | "og:image:secure_url"
                | "og:video"
                | "og:video:url"
                | "og:video:secure_url"
                | "og:audio"
                | "og:audio:url"
                | "og:audio:secure_url"
                | "twitter:url"
                | "twitter:image"
                | "twitter:image:src"
                | "twitter:player"
                | "twitter:player:stream"
        ) {
            return Some(absolute(value, base));
        }
        if node
            .attr("itemprop")
            .unwrap_or("")
            .split_ascii_whitespace()
            .any(|p| {
                matches!(
                    p,
                    "url" | "image" | "contentUrl" | "embedUrl" | "thumbnailUrl" | "sameAs"
                )
            })
        {
            return Some(absolute(value, base));
        }
    }
    Some(value.into())
}
