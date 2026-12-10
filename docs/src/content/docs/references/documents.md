---
title: "Response, Document, and Element"
description: "Parse HTML lazily, select nodes, read values, and create follow-up requests."
---

Import `Response` from `webuse`, and `Document` / `Element` from `webuse.extract`.
HTML parsing uses selectolax's Lexbor backend. CSS and regular expressions are
supported; XPath is not.

## Response

`Response` extends the native curl_cffi response and `Document`. Its transport
properties remain native; HTML parsing begins only when a parsing method is used.

| Member | Contract |
| --- | --- |
| `text`, `content`, `headers`, `status_code`, `url`, `json()` | Native HTTP response access. `text` is the decoded response body. |
| `request` | Native curl_cffi HTTP request, not crawler metadata. |
| `crawl_request` | `CrawlRequest` attached by an engine; `None` for ordinary HTTP calls. |
| `follow(url, *, method="GET", options=None, page_type=None, meta=None, **request_options)` | Return a `CrawlRequest` with a URL resolved against the response. Does not send it. |

`follow()` merges keyword request options over an optional `RequestOptions`
object. Unknown keyword options enter `extra_kwargs`. The engine applies scope,
dedupe, parent URL, and depth when admitting a yielded request.

Offline responses can be created with `Response(url=..., status_code=200,
content=b"...")`. For example:

```python
from webuse import Response

response = Response(
    url="https://example.com/catalog/",
    content=b'<a class="next" href="page-2.html">Next</a>',
)
link = response.find(css="a.next")
request = response.follow(link.attr("href"), page_type="listing")
assert request.url == "https://example.com/catalog/page-2.html"
assert request.page_type == "listing"
assert response.crawl_request is None
```

## Document

`Document(content: str | bytes, url: str | None = None)` parses saved or rendered
HTML without making a request. Byte input decodes as UTF-8 with replacement.
Its tree is built lazily and reused. With a base URL, supported link attributes
in that parsed tree are resolved to absolute URLs.

| Member | Contract |
| --- | --- |
| `text` | Original HTML string; not the page's visible text. |
| `text_content(separator=" ", strip=True)` | Text from the parsed document; default whitespace is normalized. |
| `links(selector="a[href]", attr="href")` | Nonempty matching URLs resolved against the base URL, in document order; duplicates are retained. |
| `re(pattern, flags=0)` | `re.findall` against raw HTML; groups control result shape. |
| `re_first(pattern, default=None, flags=0)` | First regex match or the supplied default. |
| `iter_elements()` | Iterate parsed nodes wrapped as `Element` objects. |

## Selection shared by all three types

| Method | Return value |
| --- | --- |
| `find(*, css=None, llm=None, selector=None)` | First `Element`, or `None`. |
| `find_all(*, css=None, llm=None, selector=None)` | `list[Element]`, or `[]`. |
| `await afind(...)`, `await afind_all(...)` | Async counterparts for model-backed selection; CSS also works. |
| `llm_extract(prompt, *, schema, **kwargs)` | Validated structured data, not selected nodes. |
| `await allm_extract(prompt, *, schema, **kwargs)` | Async structured extraction. |

Supply exactly one nonblank `css` or `llm`. `selector` accepts a `LlmSelector`
or `AsyncLlmSelector` only for model selection. CSS never invokes a model.
Both selection modes preserve document order. No match is not an exception;
invalid selector arguments, model failures, and malformed model output can raise.

`schema` accepts supported Python/Pydantic types or JSON Schema; structured
interpretation validates the generated value. See
[Selection and Extraction](../../user-guide/extraction/) for model configuration
and examples. Use explicit async methods for async model calls.

Structured extraction accepts these keyword options:

| Option | Default or behavior |
| --- | --- |
| `model` | Explicit value, configured model, then `gpt-4.1-mini`. |
| `api_key`, `base_url` | Configured provider settings unless overridden. |
| `client` | Optional injected model client; the caller owns it. |
| `system_prompt` | Built-in extraction instructions unless supplied. |
| `max_chars` | `12000`; input character cap. |
| `temperature` | `0`. |
| Additional keywords | Forwarded to the model completion call. |

## Element

| Member | Contract |
| --- | --- |
| `tag`, `attrs` | Tag name and attribute mapping. Valueless attributes are empty strings. |
| `attr(name, default=None)` | Attribute value or default. |
| `text(separator=" ", strip=True)` | Element text; default whitespace is normalized. |
| `html()` | Serialized element HTML. |
| `links(attr="href")` | Nonempty URLs on matching nodes in this element's selection scope. |
| `re(pattern, flags=0)`, `re_first(pattern, default=None, flags=0)` | Regex against serialized element HTML. |
| `iter_elements()` | Traverse this element's tree. |

Selection methods operate within the element's scope. Note the distinction:
`response.text` and `document.text` are HTML properties; `element.text()` is a
method returning text content.
