use anyhow::{Context, Result, ensure};
use async_trait::async_trait;
use indexmap::IndexMap;
use jsonschema::Validator;
use regex::Regex;
use scraper::{ElementRef, Html, Selector};
use serde_json::{Map, Value};
use url::Url;

use crate::{
    config::{Cast, FieldRule, FollowRule, SpiderConfig},
    engine::{ItemSink, ResponseParser},
    model::{Request, Response},
    policy,
    urls::attribute,
};

struct Field {
    name: String,
    selection: Selection,
    attr: Option<String>,
    required: bool,
    regex: Option<Regex>,
    cast: Option<Cast>,
}
struct Item {
    name: String,
    scope: Option<Selector>,
    fields: Vec<Field>,
    validator: Option<Validator>,
}
struct Follow {
    rule: FollowRule,
    selection: Selection,
    include: Option<Regex>,
    exclude: Option<Regex>,
}
struct Page {
    items: Vec<Item>,
    follow: Vec<Follow>,
}
pub struct DeclarativeParser {
    pages: IndexMap<String, Page>,
    same_domain: bool,
}

fn selector(value: &str) -> Result<Selector> {
    Selector::parse(value)
        .map_err(|error| anyhow::anyhow!("invalid CSS selector {value:?}: {error:?}"))
}
/// The same CSS selection and cardinality contract serves fields and follow rules.
struct Selection {
    css: Option<Selector>,
    all: bool,
}
impl Selection {
    fn compile(css: &str, all: bool) -> Result<Self> {
        ensure!(!css.trim().is_empty(), "selector must not be empty");
        Ok(Self {
            css: if matches!(css, "." | "&") {
                None
            } else {
                Some(selector(css)?)
            },
            all,
        })
    }

    fn select<'a>(&self, scope: ElementRef<'a>) -> Vec<ElementRef<'a>> {
        match &self.css {
            None => vec![scope],
            Some(css) => scope
                .select(css)
                .take(if self.all { usize::MAX } else { 1 })
                .collect(),
        }
    }
}

fn field(name: &str, rule: &FieldRule) -> Result<Field> {
    let options = rule.options();
    Ok(Field {
        name: name.into(),
        selection: Selection::compile(&options.css, options.all)?,
        attr: options.attr,
        required: options.required,
        regex: options.regex.as_deref().map(Regex::new).transpose()?,
        cast: options.cast,
    })
}

impl DeclarativeParser {
    pub fn compile(config: &SpiderConfig) -> Result<Self> {
        let mut pages = IndexMap::new();
        for (page_type, page) in &config.pages {
            let mut items = Vec::new();
            for (name, spec) in &page.extract {
                let validator = spec
                    .schema
                    .as_ref()
                    .map(|schema| {
                        jsonschema::options()
                            .with_draft(jsonschema::Draft::Draft202012)
                            .should_validate_formats(true)
                            .build(schema)
                            .map_err(|error| {
                                anyhow::anyhow!("invalid schema for {page_type}.{name}: {error}")
                            })
                    })
                    .transpose()?;
                items.push(Item {
                    name: spec.item_type.clone().unwrap_or_else(|| name.clone()),
                    scope: spec.item_css.as_deref().map(selector).transpose()?,
                    fields: spec
                        .fields
                        .iter()
                        .map(|(name, rule)| field(name, rule))
                        .collect::<Result<_>>()?,
                    validator,
                });
            }
            let follow = page
                .follow
                .as_slice()
                .iter()
                .map(|spec| {
                    let rule = spec.rule();
                    Ok(Follow {
                        selection: Selection::compile(&rule.css, rule.all)?,
                        include: rule.include.as_deref().map(Regex::new).transpose()?,
                        exclude: rule.exclude.as_deref().map(Regex::new).transpose()?,
                        rule,
                    })
                })
                .collect::<Result<_>>()?;
            pages.insert(page_type.clone(), Page { items, follow });
        }
        Ok(Self {
            pages,
            same_domain: config.same_domain,
        })
    }
}

fn element_value(
    element: ElementRef<'_>,
    attr: &Option<String>,
    base: &Url,
    document_url: &Url,
) -> Value {
    match attr {
        Some(attr) => attribute(element, attr, base, document_url)
            .map(Value::String)
            .unwrap_or(Value::Null),
        None => Value::String(
            element
                .text()
                .flat_map(str::split_whitespace)
                .collect::<Vec<_>>()
                .join(" "),
        ),
    }
}
fn convert(mut value: Value, field: &Field) -> Result<Value> {
    if let Some(regex) = &field.regex {
        value = value
            .as_str()
            .and_then(|text| regex.captures(text))
            .and_then(|captures| captures.get(1).or_else(|| captures.get(0)))
            .map(|value| Value::String(value.as_str().into()))
            .unwrap_or(Value::Null);
    }
    if value.is_null() {
        return Ok(value);
    }
    let Some(cast) = field.cast else {
        return Ok(value);
    };
    let text = value.as_str().context("cast requires extracted text")?;
    Ok(match cast {
        Cast::String => value,
        Cast::Integer => text
            .trim()
            .parse::<i64>()
            .with_context(|| format!("{}: invalid integer", field.name))?
            .into(),
        Cast::Number => {
            let number = text
                .trim()
                .parse::<f64>()
                .with_context(|| format!("{}: invalid number", field.name))?;
            Value::Number(serde_json::Number::from_f64(number).context("number must be finite")?)
        }
        Cast::Boolean => match text.trim().to_lowercase().as_str() {
            "true" => true.into(),
            "false" => false.into(),
            _ => anyhow::bail!("{}: boolean must be true or false", field.name),
        },
    })
}
fn extract(scope: ElementRef<'_>, spec: &Item, base: &Url, document_url: &Url) -> Result<Value> {
    let mut object = Map::new();
    for field in &spec.fields {
        let values = field
            .selection
            .select(scope)
            .into_iter()
            .map(|element| {
                convert(
                    element_value(element, &field.attr, base, document_url),
                    field,
                )
            })
            .collect::<Result<Vec<_>>>()?;
        ensure!(
            !field.required || (!values.is_empty() && values.iter().all(|value| !value.is_null())),
            "required field {} has no value",
            field.name
        );
        let value = if field.selection.all {
            Value::Array(values)
        } else {
            values.into_iter().next().unwrap_or(Value::Null)
        };
        object.insert(field.name.clone(), value);
    }
    let mut item = Value::Object(object);
    if let Some(validator) = &spec.validator
        && let Err(error) = validator.validate(&item)
    {
        anyhow::bail!("item {} at {}: {}", spec.name, error.instance_path(), error);
    }
    item.as_object_mut()
        .unwrap()
        .entry("_type")
        .or_insert(spec.name.clone().into());
    Ok(item)
}

#[async_trait]
impl ResponseParser for DeclarativeParser {
    async fn parse(&self, response: &Response, sink: &ItemSink<'_>) -> Result<Vec<Request>> {
        let page_type = response.request.page_type();
        let selected = self.pages.get(page_type).or_else(|| self.pages.get("*"));
        ensure!(
            response.request.page_type.is_none() || selected.is_some(),
            "no parse route for request page_type {page_type:?}"
        );
        if selected.is_none_or(|page| page.items.is_empty())
            && !self.pages.iter().any(|(source, page)| {
                (source == page_type || source == "*") && !page.follow.is_empty()
            })
        {
            return Ok(vec![]);
        }
        // Own the DOM across awaits, but never retain non-Sync ElementRef values.
        let document = Html::parse_document(&response.text());
        let document_url = Url::parse(&response.url)?;
        let base = document
            .select(&selector("base[href]")?)
            .next()
            .and_then(|element| element.value().attr("href"))
            .and_then(|value| document_url.join(value).ok())
            .filter(|url| !matches!(url.scheme(), "data" | "javascript"))
            .unwrap_or_else(|| document_url.clone());
        if let Some(page) = selected {
            for spec in &page.items {
                if spec.fields.is_empty() {
                    continue;
                }
                let scopes = match &spec.scope {
                    Some(css) => document
                        .select(css)
                        .map(|element| element.id())
                        .collect::<Vec<_>>(),
                    None => vec![document.root_element().id()],
                };
                for id in scopes {
                    let item = {
                        let scope = ElementRef::wrap(document.tree.get(id).unwrap()).unwrap();
                        extract(scope, spec, &base, &document_url)?
                    };
                    sink.emit(item).await?;
                }
            }
        }
        let mut requests = Vec::new();
        for (source, page) in &self.pages {
            if source != page_type && source != "*" {
                continue;
            }
            for follow in &page.follow {
                let urls: Vec<_> = follow
                    .selection
                    .select(document.root_element())
                    .into_iter()
                    .filter_map(|element| {
                        attribute(element, &follow.rule.attr, &base, &document_url)
                    })
                    .filter(|url| !url.is_empty())
                    .collect();
                for url in urls {
                    let absolute = Url::parse(&response.request.url)?.join(&url)?;
                    let mut request = Request::get(absolute.as_str());
                    request.page_type = follow.rule.page_type.clone();
                    let allowed = matches!(absolute.scheme(), "http" | "https")
                        && (follow
                            .rule
                            .max_depth
                            .is_none_or(|limit| response.request.depth < limit))
                        && (!follow.rule.same_domain.unwrap_or(self.same_domain)
                            || policy::domain(absolute.as_str())?
                                == policy::domain(&response.request.url)?)
                        && (follow.rule.allowed_domains.is_empty()
                            || follow
                                .rule
                                .allowed_domains
                                .contains(&policy::domain(absolute.as_str())?))
                        && follow
                            .include
                            .as_ref()
                            .is_none_or(|regex| regex.is_match(absolute.as_str()))
                        && follow
                            .exclude
                            .as_ref()
                            .is_none_or(|regex| !regex.is_match(absolute.as_str()));
                    if allowed {
                        requests.push(request);
                    } else {
                        sink.skip_rule(&request).await?;
                    }
                }
            }
        }
        Ok(requests)
    }
}

#[cfg(test)]
mod url_tests {
    use super::*;

    #[test]
    fn shared_url_resolution() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("../tests/fixtures/urls.json")).unwrap();
        let document_url = Url::parse("https://example.com/catalog/page").unwrap();
        for case in cases {
            let document = Html::parse_document(case["html"].as_str().unwrap());
            let base = document
                .select(&selector("base[href]").unwrap())
                .next()
                .and_then(|node| node.value().attr("href"))
                .and_then(|href| document_url.join(href).ok())
                .unwrap_or_else(|| document_url.clone());
            let css = selector(case["css"].as_str().unwrap()).unwrap();
            let node = document.select(&css).next().unwrap();
            let attr = case["attr"].as_str().map(str::to_string);
            assert_eq!(
                element_value(node, &attr, &base, &document_url),
                case["expected"],
                "{}",
                case["html"]
            );
        }
    }
}
