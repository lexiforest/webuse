---
title: "Documentation checks"
description: "Validate public Markdown, navigation, links, skill references, and API coverage."
---

Documentation sources live in `docs/src/content/docs/`. The HTML site, public
Markdown exports, and packaged Python documentation all use these files.
Navigation lives in `docs/src/navigation.ts`.

## Check a documentation change

From the repository root, with docs dependencies and the Python development
environment installed:

```bash
npm --prefix docs run build
uv run python3 scripts/check_docs_build.py docs/dist
uv run pytest -q tests/test_docs.py tests/test_resources.py
```

The build checker validates local links and fragments, section navigation,
page coverage, exact Markdown and skill exports, and the index's source version.
The source tests compare documented CLI flags, crawl parameters, model fields,
pipeline options, and exceptions with the implementation. They also check
bundled skill references and package-version consistency.

For a hosting subpath:

```bash
DOCS_SITE=https://example.com/webuse/ npm --prefix docs run build
uv run python3 scripts/check_docs_build.py docs/dist --base /webuse/
```

CI runs both build layouts and the source tests. These checks catch missing
entries and stale links; they do not establish that every prose description is
correct. Run affected examples against fixtures and inspect their records when
changing behavior. Optional browser, model, and service checks remain explicit.

## Keep the sources aligned

When adding or renaming a page, update navigation and any relevant links in
`ui/skills/`. New Markdown pages enter `llms.txt`, the public exports, and the
Python docs bundle automatically. The export only includes public documentation
and the two explicitly selected skills; internal planning files are not a source.

When a CLI or public API changes, update its reference and examples in the same
change. A flag intentionally excluded from the docs needs an explicit exception
in the coverage test. The YAML-only documentation policy currently excludes the
legacy format-selection flag.

Keep `pyproject.toml` and `webuse.__version__` aligned when changing the package
version. The website reads the package version at build time; an installed
package reports its own version through `python -m webuse.resources`.
