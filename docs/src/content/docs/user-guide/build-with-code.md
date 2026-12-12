---
title: "Build with code"
description: "Create and test a crawler with Codex, Claude, or your own editor."
---

Use the same YAML and Python project whether you write it yourself or ask a
coding agent. This guide builds a one-page book-title crawler. Python, Git, and
the [Webuse CLI](../installation/#python-package-recommened) are needed; CSS extraction
does not require a model or the local UI.

## Create a project

After installing the CLI, run:

```bash
webuse create books_project
cd books_project
webuse gen books https://books.toscrape.com/
```

Creation initializes Git unless the project is already inside a repository.
The generated `.gitignore` excludes secrets in `.env` files and common runtime
files. Review and commit your source changes with Git; Webuse does not stage or
commit them automatically.

| File | Purpose |
| --- | --- |
| `webuse.yaml` | Project defaults and the spider registry. |
| `spiders/books.yaml` | URLs, follow rules, extraction, and output pipelines. |
| `spiders/books.py` | The item model, cleanup pipeline, and spider class. |

The generated starter extracts page titles. Continue with your agent or edit
the files yourself to extract one record per book.

## Use Codex or Claude

See [Documentation for coding agents](../agents/) for installed-version discovery,
public Markdown, and skill setup details.

Give your agent this setup request:

```text
Install the webuse-crawlers skill from https://github.com/lexiforest/webuse,
directory ui/skills/webuse-crawlers, using your skill installation workflow.
Also install the sibling ui/skills/webuse-scrapy-migration directory if we
will convert Scrapy code. Keep the skill directories together for relative links.

Use the Python environment containing Webuse. Run python -m webuse.resources
to find its version-matched documentation, and read the relevant pages before
editing. Outside Harness, use your filesystem and shell tools with the Webuse
CLI; Harness tool names such as workspace_info and run_crawl are not available.
```

The [crawler skill](https://github.com/lexiforest/webuse/blob/main/ui/skills/webuse-crawlers/SKILL.md)
describes project conventions and validation. If your agent cannot install
skills, ask it to read that file as instructions for this task. The skill does
not configure model credentials or install crawler dependencies.

Open `books_project` in your agent and give it a bounded task:

```text
Use the Webuse crawler skill. Update the existing books spider to extract
one record per .product_pod from https://books.toscrape.com/.
Read title from the title attribute of h3 a. Keep the item field named title.
Do not follow links yet. Test with --max-requests 1 and write sample.jsonl.
Compare the records against the page and report missing or duplicate titles.
Show the files changed and anything you could not verify.
```

Review its edits and continue with [Test and inspect](#test-and-inspect).
Code-generation model credentials belong to your coding agent; this CSS crawler
does not call a model while running.

## Write it yourself

Inspect the title attributes before choosing the selector:

```bash
webuse fetch https://books.toscrape.com/ --css ".product_pod h3 a" --attr title --all
```

In `spiders/books.yaml`, set `max_depth: 0` and replace the `pages` section with:

```yaml
pages:
  default:
    extract:
      books:
        item_css: .product_pod
        fields:
          title:
            css: h3 a
            attr: title
            required: true
```

Keep the generated start URL, allowed domain, and pipelines. The generated
Python model already has a `title` field. Each product element now produces
one record, and there are no follow rules.

## Test and inspect

Run from `books_project/`:

```bash
webuse crawl --spider books --max-requests 1 -o sample.jsonl
```

Open `sample.jsonl` in your editor. Each line should contain a `title`, for example:

```json
{"title":"A Light in the Attic"}
```

Compare titles and the record count with the listing page. Check full titles,
blank values, and duplicates; an exit code of zero alone does not validate the
data. This sample validates one page, not pagination or complete site coverage.

For more fields, pagination, and Python callbacks, continue with
[Writing Code](../writing-code/). For UI runs and schedules, follow
[Run existing code](../existing-code/#create-a-dashboard-workspace) to place this
project in a dashboard workspace. Merge its `webuse.yaml` into that workspace
and leave `crawl_command` empty to use the default Webuse runner.
