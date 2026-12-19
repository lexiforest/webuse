---
title: "Package Release"
description: "Release Webuse for Python, both npm packages and the crawler runtime."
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
bundled Writing Code page through the agent, as well as a local sample crawl.

The smoke test starts the installed UI in a temporary data directory, checks
compiled assets, and runs a crawler against a local fixture page. CI performs
this check before uploading build artifacts; the separate Release workflow
publishes releases.

## Release workflow

Use **Actions → Release → Run workflow** to build and test without publishing.
Pushing a matching tag such as `v0.0.4` also publishes the tested Linux AMD64
crawler image to GHCR under the commit SHA and package version. The workflow
then publishes to PyPI and both npm packages independently.

The GitHub release includes the wheel, source distribution, both npm tarballs
and `webuse-release.json`. Pin the shared UI version, protocol version and
runtime image digest from that file together. The protocol has its own version.

## Publishing to PyPI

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

Update `pyproject.toml`, `src/webuse/__init__.py`, `crates/webuse/Cargo.toml`
and the npm manifests at the root, `ui/`, `ui/shared/` and `docs/`. Refresh
the corresponding lockfiles and run `uv run python3 scripts/check_release.py`.
Commit the version changes and workflow. After CI passes, tag that commit
with the matching version and push the tag. For example, for version `0.0.4`:

```bash
git tag v0.0.4
git push origin v0.0.4
```

The Release workflow checks the tag, runs Python lint and tests, builds both
distributions with the UI, and smoke-tests a fresh wheel installation before
publishing. Use a new version for each release; PyPI cannot overwrite an uploaded
distribution.

## npm UI Server

For installation, first-start behavior, and Python configuration, see
[Installation → npm UI server](../../user-guide/installation/#npm-ui-server-optional).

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

Build the embeddable workspace separately from the standalone server.

```bash
cd ui
npm ci
npm test
npm pack ./shared
```

For both `@brimp/webuse` and `@brimp/webuse-ui`, configure
[npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/):

1. Create the GitHub environment `npm`. If restricting deployment tags, allow `v*`.
2. In each package's **Settings → Trusted publishing**, add GitHub Actions:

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

If a package needs bootstrapping, use an account with publish access to
`@brimp`. Download `npm-distribution` for the server or `shared-distribution`
for the shared UI from a manual run. Extract the ZIP and publish only the new
package. For example, to bootstrap the shared UI, run the following commands.

```bash
npm login
npm publish ./brimp-webuse-ui-0.0.4.tgz --access public
```

Configure the trusted publisher afterward and tag the same revision. The
workflow accepts an existing npm version only if its SHA-512 integrity matches
the tested tarball. If a publish fails, fix its configuration and rerun only
the failed jobs.
