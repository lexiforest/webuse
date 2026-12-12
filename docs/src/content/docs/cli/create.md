---
title: "webuse create"
description: "Create a project."
---

Creating a webuse project:

```bash
webuse create books_project
```

`webuse create` writes `webuse.yaml`, `README.md`, `.gitignore`, package markers,
`spiders/`, and a local `.webuse/` runtime directory.

Git must be on PATH. Creation initializes a Git repository unless the destination
already belongs to one, including a worktree or a parent repository. No files
are staged or committed. The generated `.gitignore` excludes environment secrets,
virtual environments, caches, crawl data, state, and logs; review files before committing.

Next, [generate a spider](../gen/) inside the project.

## Arguments and options

| Argument | Default | Meaning |
| --- | --- | --- |
| `directory` | Required | Destination project directory. |
| `--name NAME` | Destination folder name | Project's configured display name. |
| `--force` | Off | Allow a nonempty destination and overwrite scaffold files. Existing `.gitignore` rules and other files are retained. |
| `-h`, `--help` | — | Show usage and exit. |

## Output and exit status

Success prints one compact JSON line containing `path`, `project`, and `files`,
then exits 0. A nonempty target without `--force`, invalid destination, or write
failure exits nonzero, as does missing Git or failed repository initialization.
`--force` can overwrite the destination's generated
README and configuration; review the target before using it.
