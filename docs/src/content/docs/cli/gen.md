---
title: "webuse gen"
description: "Generate a spider."
---

Create a project with [`webuse create`](../create/), then generate a spider inside it:

```shell
cd books_project
webuse gen books https://books.toscrape.com/
```

`webuse gen` puts a Pydantic `Item` model and `CleanPipeline` in the
generated spider module, alongside the spider class. The starter extracts page
titles and follows same-domain links from the supplied URL; generation does not
inspect the target site. Customize the model and extraction rules for your data.
The pipeline runs before the built-in JSONL
writer through `pipelines` in the spider's YAML. Reference the implementation as
`spiders.<name>.CleanPipeline`. Python pipeline overrides are also available for
direct library use and Python-only projects.

Run commands from the project directory, which must contain a root
`webuse.yaml` or `webuse.yml`. Generation sanitizes the name
and refuses to overwrite files or an existing registration unless `--force`
is passed.

YAML is the default. Generation writes `spiders/<name>.yaml` plus a Python
module with a project-relative `spider_config_path`, then registers the Python
file in the root `spiders` section. Keep crawl settings and declarative rules in
YAML, and custom parsers, models, hooks, and pipeline implementations in Python.
Custom logic does not require a different layout. Use `--python-only` only when
you explicitly prefer all-Python configuration. Generated Python files define
spider classes without a separate `main()` entry point.

Add `--async` to generate an `AsyncSpider` instead of `Spider`, keeping the same
YAML/Python split:

```bash
webuse gen async_books https://books.toscrape.com/ --async
```

Run the generated async spider with the ordinary `webuse crawl` command; the
CLI detects `AsyncSpider` and awaits it automatically.

## Arguments and options

| Argument | Default | Meaning |
| --- | --- | --- |
| `name` | Required | Spider name; sanitized for the generated module and registry. |
| `url` | Required | Starter URL; generation does not fetch it. |
| `--directory PATH` | `.` | Existing project directory. |
| `--force` | Off | Replace conflicting generated files and registration. |
| `--async` | Off | Generate an async spider. |
| `--python-only` | Off | Put configuration in the Python class without separate YAML. |
| `--yaml` | Default format | Explicit YAML plus Python layout. Cannot combine with `--python-only`. |
| `-h`, `--help` | — | Show usage and exit. |

## Output and exit status

Success prints one compact JSON line with `path`, `name`, and `url`;
the split layout also includes `config`. It exits 0. Missing projects,
conflicting files/registrations without `--force`, or invalid options exit nonzero.
