import { cpSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@solidjs/start/config";
import type { Nitro } from "nitropack";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  middleware: "./src/middleware.ts",
  serialization: { mode: "json" },
  vite: {
    plugins: [tailwindcss()]
  },
  server: {
    preset: "node-server",
    plugins: ["./server/plugins/orchestrator.ts"],
    noExternals: true,
    // npm installs this application's TypeScript inside node_modules too.
    esbuild: { options: { exclude: [] } },
    // CommonJS needs mutable Node builtins; ws can use its JavaScript fallbacks.
    commonJS: { esmExternals: false, ignore: ["bufferutil", "utf-8-validate"] },
    hooks: {
      compiled(nitro: Nitro) {
        // Keep Pi's worker beside its runtime and ship the QuickJS WASM asset.
        // These packages use paths relative to import.meta.url at runtime.
        for (const name of ["@earendil-works/pi-codemode", "quickjs-wasi"]) {
          const source = dirname(dirname(fileURLToPath(import.meta.resolve(name))));
          const destination = join(nitro.options.output.serverDir, "node_modules", name);
          const files = ["dist", "package.json", ...(name === "quickjs-wasi" ? ["quickjs.wasm", "LICENSE"] : [])];
          for (const file of files) cpSync(join(source, file), join(destination, file), { recursive: true });
        }
      }
    },
    rollupConfig: {
      external: ["node:sqlite", "@earendil-works/pi-codemode", "quickjs-wasi"],
      plugins: [{
        name: "raw-assets",
        load(id: string) {
          if (id.endsWith("?raw")) {
            return `export default ${JSON.stringify(readFileSync(id.slice(0, -4), "utf8"))};`;
          }
        }
      }]
    }
  }
});
