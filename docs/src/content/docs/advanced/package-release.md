---
title: "Package Release"
description: "Build, verify, and publish the Python package and npm UI server."
---

This guide is for maintainers releasing Webuse on PyPI and npm. To deploy your
spiders with Docker, Compose, or Kubernetes, see
[Deployment](../../user-guide/deployment/).

## Building Python Releases

From the repository root, with Node.js 22.19+ and npm available:

```bash
uv build
```

The release hook runs `npm ci` and `npm run build` using the Node server
preset. It copies the compiled server and public assets into `webuse/_ui` and
includes them in both the source distribution and wheel under `dist/`.
SQLite uses Node's built-in module, keeping the bundle free of native Node addons.
The generated `src/webuse/_ui/` directory must not be committed.

The same build packages the Markdown pages from `docs/src/content/docs` under
`webuse/_docs`, without requiring an Astro build. `src/webuse/_docs/` is generated
and must not be committed. Source distributions retain these bundled pages so
wheels built from an sdist need neither the docs checkout nor the website toolchain.
Editable installs read the live docs sources instead of generating a second copy.

Installing a released wheel, or building a wheel from its source distribution,
does not require npm or recompiling the frontend. Node.js 22.19+ is required only
when running the UI. Editable source installs skip the frontend build.

## Verifying Release Artifacts

Verify the wheel independently of the checkout:

```bash
uv venv /tmp/webuse-release
uv pip install --python /tmp/webuse-release/bin/python dist/*.whl
/tmp/webuse-release/bin/python scripts/smoke_ui.py
```

Use the same wheel installation to check the development UI against the exact
framework and docs available to installed users:

```bash
/tmp/webuse-release/bin/python scripts/smoke_ui.py --dev-ui ui
```

This starts a temporary `npm run dev` server with `WEBUSE_PYTHON_COMMAND` set to
the wheel environment. Both checks exercise `workspace_info` and reading a
bundled Writing Code page through the Harness, as well as a local sample crawl.

The smoke test starts the installed UI in a temporary data directory, checks
compiled assets, and runs a crawler against a local fixture page. CI performs
this check before uploading build artifacts; the separate Release workflow
publishes releases.

## Publishing to PyPI

`.github/workflows/release.yaml` follows Brimp's release convention: pushing a
`v*` tag builds and tests the packages, publishes to PyPI and npm independently,
and attaches all artifacts to a GitHub release after both publishes succeed.
Manual runs through **Actions → Release →
Run workflow** build and test without publishing. Tags must match the version in
`pyproject.toml` and root `package.json`, for example `v0.0.2` for version `0.0.2`.

Configure [PyPI Trusted Publishing](https://docs.pypi.org/trusted-publishers/adding-a-publisher/)
once, without an API token:

1. In GitHub repository **Settings → Environments**, create an environment named
   `pypi`. If restricting deployment tags, allow `v*`.
2. In PyPI, open **Your projects → webuse → Manage → Publishing** and add a
   GitHub publisher with these exact values:

   | Field | Value |
   | --- | --- |
   | Owner | `lexiforest` |
   | Repository | `webuse` |
   | Workflow filename | `release.yaml` |
   | Environment | `pypi` |

   If the project does not exist yet, use
   [account Publishing](https://pypi.org/manage/account/publishing/) to add a
   pending publisher with the same values and project name `webuse`.

For each release, update `project.version` in `pyproject.toml`, `version` in root
`package.json`, and `__version__` in `src/webuse/__init__.py`, then run `uv lock`.
Commit the version changes and workflow. After CI passes, tag that commit
with the matching version and push the tag. For example, for version `0.0.2`:

```bash
git tag v0.0.2
git push origin v0.0.2
```

The Release workflow checks the tag, runs Python lint and tests, builds both
distributions with the UI, and smoke-tests a fresh wheel installation before
publishing. Use a new version for each release; PyPI cannot overwrite an uploaded
distribution.

## npm UI Server

The npm package `@brimp/webuse` ships the SolidStart application source and declares its
libraries and build tools as npm dependencies. It provides only `webuse-serve`,
which imports the application's startup module directly. Requires Node.js 22.19+;
npm installs the package, but server startup does not require npm, Python, or uv:

```bash
npm install -g @brimp/webuse
webuse-serve
# Optional server settings:
webuse-serve --host 127.0.0.1 --port 2951
```

Open `http://127.0.0.1:2951/` in a browser. For a one-off run, use `npx @brimp/webuse`.

The first start invokes Vinxi's build executable directly with Node. SolidStart
generates `ui/.output/` locally; a completion marker allows later starts to reuse
the successful build for that package version. `npm run build` can also
be run explicitly in the installed package to rebuild. The installed directory
must be writable for this first build. The CLI accepts `--host` and `--port`, then
imports the generated server into its own process. The server handles shutdown.
`npm start` invokes this same CLI; no `prestart` hook is required.

The npm package includes both built-in crawler and Scrapy migration skills.
It does not bundle Python framework source or Markdown documentation.
`workspace_info.framework` discovers the selected Python Webuse installation's
version, source path, docs root, and page index. If Python or Webuse is unavailable,
the tool reports the discovery error; skills and the UI remain available.

The npm package does not install or expose the Python `webuse` CLI. Crawling and
Python-based tools still need Python with the Webuse framework installed. Set
an absolute interpreter path when starting the server:

```bash
WEBUSE_PYTHON_COMMAND=/path/to/.venv/bin/python webuse-serve
```

The server runs from the package's `ui/` directory. Without an override,
the UI checks `../.venv` and `.venv` there, then `python3` on PATH (`python` on
Windows). Use `WEBUSE_DB_PATH`, `WEBUSE_CONFIG_PATH`, and `WEBUSE_WORKSPACE_DIR`
to override data paths; their defaults remain under `~/.webuse` and
`~/webuse-projects`. The Python package's `webuse serve` command remains available
separately.

Test and pack the source from the repository root:

```bash
npm test
mkdir -p dist/npm
npm pack --pack-destination dist/npm
```

The tarball includes application source, configuration, skills, original public
files, and shared JSON schemas. It excludes Python framework source, documentation
pages, build output, source maps, bytecode, and `node_modules`. npm installs
the declared JavaScript dependencies; Python dependencies are not installed.
UI development continues to use `ui/package.json`; Python wheel builds remain
self-contained. Tests install the source tarball, build on first start, and check
UI serving, shutdown, and build reuse with Python and uv unavailable.

## Publishing to npm

The npm package publishes independently of PyPI. Configure
[npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/):

1. Create the GitHub environment `npm`. If restricting deployment tags, allow `v*`.
2. In npm's **@brimp/webuse → Settings → Trusted publishing**, add GitHub Actions:

   | Field | Value |
   | --- | --- |
   | Organization or user | `lexiforest` |
   | Repository | `webuse` |
   | Workflow filename | `release.yaml` |
   | Environment | `npm` |
   | Allowed actions | Allow `npm publish` |

The workflow uses npm 11 with OIDC; no npm token secret is required. Complete the
first publish within two days of adding the publisher or recreate the expired
configuration.

If this is the first npm release, an npm account with permission to publish under
the `@brimp` scope must bootstrap `@brimp/webuse` before configuring Trusted Publishing. Download the
`npm-distribution` artifact from a
manual Release run, extract the artifact ZIP, then authenticate and publish:

```bash
npm login
npm publish ./brimp-webuse-0.0.2.tgz --access public
```

Configure the trusted publisher afterward; subsequent version tags publish both
registries automatically. Do not republish the bootstrapped version. If PyPI
succeeds but npm fails, fix npm configuration and rerun only the failed jobs.
