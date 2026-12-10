---
title: "webuse fetch"
description: "Inspect a page."
---

## Fetch a Single Request

`webuse fetch URL` takes request and extraction options as CLI arguments.
It supports request bodies and common `curl_cffi` request options:

```bash
webuse fetch https://example.com/api \
  --method POST \
  --json '{"query":"alpha"}' \
  --header 'User-Agent=webuse' \
  --cookie 'session=abc' \
  --auth 'user:pass' \
  --timeout 10 \
  --allow-redirects \
  --max-redirects 3 \
  --ja3 '...' \
  --akamai '...'
```

Body flags:

* `--data TEXT`
* `--json JSON`
* `--form KEY=VALUE`
* `--file FIELD=PATH`

Transport flags include `--proxy`, `--proxy-auth`, `--verify`,
`--no-verify`, `--http-version`, `--extra-fp KEY=JSON`,
`--default-headers`, `--no-default-headers`, `--interface`, `--cert`,
and `--referer`.
Requests impersonate Chrome by default. Use `--impersonate` to choose a
different `curl_cffi` impersonation profile.

## Extraction Output

Fetch selects existing elements with CSS or an explicit model description:

```bash
webuse fetch https://example.com --css 'a.product' --attr href --first
webuse fetch https://example.com --css 'h1' --output-shape item --field title
webuse fetch https://example.com --llm 'next page link' --attr href --first
```

Both selectors read text by default, or an attribute with `--attr`.
They return all matches in document order; `--first` returns one match.
No match produces an empty list or null. Model and malformed-output errors raise.

For structured interpretation, supply `--llm-extract` and a JSON Schema:

```bash
webuse fetch https://example.com --llm-extract 'Product names' \
  --schema '{"type":"array","items":{"type":"string"}}'
```

The schema determines the output shape. The CLI prints the validated value
directly; prose and invalid JSON are errors. `--first`, `--all`, and `--attr`
apply only to selection. `--css`, `--llm`, and `--llm-extract` are mutually exclusive.

Output is pretty-printed JSON by default. `--jsonl` emits compact JSON Lines;
`--csv` emits CSV. These flags are mutually exclusive. Arrays produce one entry
per line or row; selection output retains URL/selector metadata unless
`--output-shape item` is set. Structured extraction emits the validated records
or values directly.

LLM extraction options include `--llm-model`, `--llm-api-key`,
`--llm-base-url`, `--llm-system-prompt`, `--llm-max-chars`, and
`--llm-temperature`.

Use an endpoint that meets the [Python/CLI model requirements](../../user-guide/settings/#model-compatibility).

For crawler and extraction commands, webuse checks whether OpenAI-compatible credentials are already
configured through `OPENAI_API_KEY`, `OPENAI_BASE_URL`, or
`OPENAI_MODEL`. If none are configured, it probes local OpenAI-compatible
services and uses the first available model:

* LM Studio at `http://127.0.0.1:1234/v1`
* Ollama at `http://127.0.0.1:11434/v1`
* llama.cpp at `http://127.0.0.1:9931/v1`, then `http://127.0.0.1:8080/v1`
* vLLM at `http://127.0.0.1:8000/v1`
* LiteLLM at `http://127.0.0.1:4000/v1`

Explicit CLI options or config values still take precedence. Discovery lists models
without credentials; configure authenticated services and custom endpoints explicitly.

LLM element lookup uses the same provider settings as structured
extraction:
environment variables, local model discovery, or the top-level
`llm` section in `webuse.yaml`.


Malformed `KEY=VALUE` arguments produce explicit errors before a request is sent.
