import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Keep the scaffold defaults aligned with src/webuse/cli/create.py.
export const projectGitignore = `.webuse/
.scrapy/
state/
selectors.json
data/
logs/
output/
*.sqlite
*.sqlite-*
.env
.env.*
!.env.example
!.env.sample
!.env.template
.venv/
venv/
node_modules/
__pycache__/
*.py[cod]
.pytest_cache/
.mypy_cache/
.ruff_cache/
.DS_Store
`;

export function initializeProjectGit(root: string) {
  // A .git file identifies a worktree or submodule; do not create a nested repo.
  let ancestor = realpathSync(root);
  while (!existsSync(join(ancestor, ".git"))) {
    const parent = dirname(ancestor);
    if (parent === ancestor) {
      const result = spawnSync("git", ["init", "--quiet"], {
        cwd: root, encoding: "utf8", timeout: 10_000,
      });
      if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        throw new Error("Git is required to create projects. Install Git and add it to PATH.");
      }
      if (result.error || result.status !== 0) {
        throw new Error(`Could not initialize Git: ${result.error?.message || result.stderr.trim()}`);
      }
      break;
    }
    ancestor = parent;
  }
  const path = join(root, ".gitignore");
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  // Put project-specific rules last so their intentional overrides keep working.
  if (!existing.includes(projectGitignore)) {
    writeFileSync(path, projectGitignore + (existing ? `\n${existing}` : ""));
  }
}
