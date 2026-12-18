import { cpSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createBuilder } from "vite";

const builder = await createBuilder();
await builder.buildApp();

// Package the generated Solid listener and background services for npm-free installs.
const workers = ["@earendil-works/pi-codemode", "quickjs-wasi"];
rmSync(".output", { recursive: true, force: true });
cpSync("dist/public", ".output/public", { recursive: true });
await build({
  entryPoints: ["server/index.mjs"],
  outfile: ".output/server/index.mjs",
  bundle: true,
  platform: "node",
  target: "node22.19",
  format: "esm",
  external: workers,
  banner: { js: 'import { createRequire as webuseRequire } from "node:module"; const require = webuseRequire(import.meta.url);' },
});

// The Pi worker and WASM module locate their assets relative to import.meta.url.
for (const name of workers) {
  const source = dirname(dirname(fileURLToPath(import.meta.resolve(name))));
  const destination = join(".output/server/node_modules", name);
  const files = ["dist", "package.json", ...(name === "quickjs-wasi" ? ["quickjs.wasm", "LICENSE"] : [])];
  for (const file of files) cpSync(join(source, file), join(destination, file), { recursive: true });
}
