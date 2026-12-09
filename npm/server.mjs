import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { constants } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ui = new URL("../ui/", import.meta.url);
const entry = new URL(".output/server/index.mjs", ui);
const stamp = new URL(".output/.webuse-build", ui);
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

async function ensureBuild() {
  if (existsSync(entry) && existsSync(stamp) && readFileSync(stamp, "utf8") === version) return true;
  console.log("Building Webuse for first use...");
  const manifest = findPackageJSON("vinxi", new URL("package.json", ui));
  const { bin } = JSON.parse(readFileSync(manifest, "utf8"));
  const vinxi = new URL(bin, pathToFileURL(manifest));
  const child = spawn(process.execPath, [fileURLToPath(vinxi), "build"], {
    cwd: fileURLToPath(ui), stdio: "inherit",
  });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
  if (result.code !== 0) {
    process.exitCode = result.code ?? (128 + (constants.signals[result.signal] ?? 1));
    return false;
  }
  writeFileSync(stamp, version);
  return true;
}

export async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      host: { type: "string" },
      port: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    console.log("Usage: webuse-serve [--host HOST] [--port PORT]\n\nStarts the Webuse UI (default: http://127.0.0.1:2951).\nBuilds the application on first use.\n\n  -h, --help     Show help\n  -v, --version  Show version");
    return;
  }
  if (values.version) {
    console.log(version);
    return;
  }
  const port = values.port ?? process.env.NITRO_PORT ?? process.env.PORT ?? "2951";
  if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error("Port must be an integer between 0 and 65535.");
  process.env.NITRO_PORT = port;
  process.env.NITRO_HOST = values.host ?? process.env.NITRO_HOST ?? process.env.HOST ?? "127.0.0.1";
  if (!await ensureBuild()) return;
  process.chdir(fileURLToPath(ui));
  await import(entry.href);
}
