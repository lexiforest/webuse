import { build } from "esbuild";
import { mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { testShutdown } from "./shutdown-smoke.mjs";

const prefix = `/tmp/webuse-node-smoke-${process.pid}`;
const dataOutput = resolve("node_modules/.cache/webuse/execution-data-smoke.mjs");
const logOutput = resolve("node_modules/.cache/webuse/execution-logs-smoke.mjs");
const migrationOutput = resolve("node_modules/.cache/webuse/migrate-logs-smoke.mjs");
const statsOutput = resolve("node_modules/.cache/webuse/stats-smoke.mjs");
const paginationOutput = resolve("node_modules/.cache/webuse/paginated-list-smoke.mjs");
const monitorPollOutput = resolve("node_modules/.cache/webuse/monitor-poll-smoke.mjs");
const outputDir = resolve("node_modules/.cache/webuse");
const draftOutput = resolve(outputDir, "prompt-draft-smoke.mjs");
const output = resolve(outputDir, "orchestrator-smoke.mjs");
const peerOutput = resolve(outputDir, "orchestrator-peer.mjs");
const assistantOutput = resolve(outputDir, "assistant-smoke.mjs");
const memoryOutput = resolve(outputDir, "memory-smoke.mjs");
const threadsOutput = resolve(outputDir, "threads-smoke.mjs");
const homeOutput = resolve(outputDir, "home-smoke.mjs");
const globalSettingsOutput = resolve(outputDir, "global-settings-smoke.mjs");
const monitorOutput = resolve(outputDir, "monitor-smoke.mjs");
const budgetOutput = resolve(outputDir, "assistant-budget-smoke.mjs");
const askUserOutput = resolve(outputDir, "ask-user-smoke.mjs");
const codemodeOutput = resolve(outputDir, "codemode-smoke.mjs");
const browserOutput = resolve(outputDir, "browser-fetch-smoke.mjs");
const projectConfigStorageOutput = resolve(outputDir, "project-config-storage-smoke.mjs");
const configStorageOutput = resolve(outputDir, "config-storage-smoke.mjs");
const telemetryOutput = resolve(outputDir, "telemetry-smoke.mjs");
const conversionOutput = resolve(outputDir, "scrapy-conversion-smoke.mjs");
const workspaceOutput = resolve(outputDir, "workspace-smoke.mjs");
const workspaceWatchOutput = resolve(outputDir, "workspace-watch-smoke.mjs");
const pauseResumeOutput = resolve(outputDir, "pause-resume-smoke.mjs");
const projectControlsOutput = resolve(outputDir, "project-controls-smoke.mjs");
const shutdownOutput = resolve(outputDir, "shutdown-worker.mjs");
const featuresOutput = resolve(outputDir, "features-smoke.mjs");
const modelConfigOutput = resolve(outputDir, "model-config-smoke.mjs");
const modelLimitsOutput = resolve(outputDir, "model-limits-smoke.mjs");
const modelSearchOutput = resolve(outputDir, "model-search-smoke.mjs");
const vendorCatalogOutput = resolve(outputDir, "vendor-catalog-smoke.mjs");
const projectModelOutput = resolve(outputDir, "project-model-smoke.mjs");
const monitoringOutput = resolve(outputDir, "monitoring-smoke.mjs");
const mentionsOutput = resolve(outputDir, "file-mentions-smoke.mjs");
const graphOutput = resolve(outputDir, "project-graph-smoke.mjs");
const highlightOutput = resolve(outputDir, "highlight-code-smoke.mjs");
process.env.WEBUSE_CONFIG_PATH = resolve(`${prefix}-executions`, "config.yaml");
process.env.WEBUSE_DB_PATH = `${prefix}.sqlite`;
process.env.WEBUSE_TELEMETRY = "0";
process.env.WEBUSE_TEST_DIR = `${prefix}-executions`;
process.env.WEBUSE_MEMORY_DIR = resolve(process.env.WEBUSE_TEST_DIR, "memory");
// Isolate the retired path used only for startup migration.
process.env.WEBUSE_WORK_DIR = `${prefix}-legacy-executions`;
process.env.WEBUSE_WORKSPACE_DIR = `${prefix}-workspaces`;
process.env.WEBUSE_PYTHON_COMMAND = process.platform === "win32" ? "where" : "/usr/bin/false";

await mkdir(outputDir, { recursive: true });
await mkdir(process.env.WEBUSE_TEST_DIR, { recursive: true });
try {
  const contractOutput = resolve(outputDir, "contract-smoke.mjs");
  await build({ entryPoints: ["tests/contract-smoke.ts"], outfile: contractOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  try { await import(contractOutput); }
  finally { await rm(contractOutput, { force: true }); }
  const i18nOutput = resolve(outputDir, "i18n-smoke.mjs");
  await build({ entryPoints: ["tests/i18n-smoke.ts"], outfile: i18nOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  try { await import(`${i18nOutput}?run=${Date.now()}`); }
  finally { await rm(i18nOutput, { force: true }); }
  const themeOutput = resolve(outputDir, "theme-smoke.mjs");
  await build({ entryPoints: ["tests/theme-smoke.ts"], outfile: themeOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  try { await import(`${themeOutput}?run=${Date.now()}`); }
  finally { await rm(themeOutput, { force: true }); }
  const contentTypeOutput = resolve(outputDir, "api-content-type-smoke.mjs");
  await build({ entryPoints: ["tests/api-content-type-smoke.ts"], outfile: contentTypeOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  try { await import(`${contentTypeOutput}?run=${Date.now()}`); }
  finally { await rm(contentTypeOutput, { force: true }); }
  const schemaOutput = resolve(outputDir, "migrate-schema-smoke.mjs");
  await build({ entryPoints: ["tests/migrate-schema-smoke.ts"], outfile: schemaOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  try { await import(`${schemaOutput}?run=${Date.now()}`); }
  finally { await rm(schemaOutput, { force: true }); }
  const stateOutput = resolve(outputDir, "execution-state-smoke.mjs");
  await build({ entryPoints: ["tests/execution-state-smoke.ts"], outfile: stateOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  try { await import(`${stateOutput}?run=${Date.now()}`); }
  finally { await rm(stateOutput, { force: true }); }
  await build({ entryPoints: ["tests/execution-data-smoke.ts"], outfile: dataOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${dataOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/paginated-list-smoke.ts"], outfile: paginationOutput, bundle: true, platform: "browser", format: "esm", external: ["node:*"] });
  await import(`${paginationOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/monitor-poll-smoke.ts"], outfile: monitorPollOutput, bundle: true, platform: "browser", format: "esm", external: ["node:*"] });
  await import(`${monitorPollOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/prompt-draft-smoke.ts"], outfile: draftOutput, bundle: true, platform: "browser", format: "esm", external: ["node:*"] });
  await import(`${draftOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/stats-smoke.ts"], outfile: statsOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${statsOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/migrate-logs-smoke.ts"], outfile: migrationOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${migrationOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/execution-logs-smoke.ts"], outfile: logOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${logOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/model-search-smoke.ts"], outfile: modelSearchOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${modelSearchOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/file-mentions-smoke.ts"], outfile: mentionsOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${mentionsOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/project-graph-smoke.ts"], outfile: graphOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${graphOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/telemetry-smoke.ts"], outfile: telemetryOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${telemetryOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/config-storage-smoke.ts"], outfile: configStorageOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${configStorageOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/highlight-code-smoke.ts"], outfile: highlightOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${highlightOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/project-model-smoke.ts"], outfile: projectModelOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${projectModelOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/project-config-storage-smoke.ts"], outfile: projectConfigStorageOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${projectConfigStorageOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/vendor-catalog-smoke.ts"], outfile: vendorCatalogOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${vendorCatalogOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/monitoring-smoke.ts"], outfile: monitoringOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${monitoringOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/workspace-smoke.ts"], outfile: workspaceOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${workspaceOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/scrapy-conversion-smoke.ts"], outfile: conversionOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${conversionOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/workspace-watch-smoke.ts"], outfile: workspaceWatchOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${workspaceWatchOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/project-controls-smoke.ts"], outfile: projectControlsOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${projectControlsOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/pause-resume-smoke.ts"], outfile: pauseResumeOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${pauseResumeOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["src/lib/server/orchestrator.ts"], outfile: peerOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await build({ entryPoints: ["tests/orchestrator-smoke.ts"], outfile: output, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${output}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/features-smoke.ts"], outfile: featuresOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${featuresOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/model-config-smoke.ts"], outfile: modelConfigOutput, bundle: true, platform: "node", format: "esm", packages: "external" });
  await import(`${modelConfigOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/model-limits-smoke.ts"], outfile: modelLimitsOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${modelLimitsOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/memory-smoke.ts"], outfile: memoryOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${memoryOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/assistant-smoke.ts"], outfile: assistantOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${assistantOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/threads-smoke.ts"], outfile: threadsOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${threadsOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/home-smoke.ts"], outfile: homeOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${homeOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/global-settings-smoke.ts"], outfile: globalSettingsOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${globalSettingsOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/monitor-smoke.ts"], outfile: monitorOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${monitorOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/assistant-budget-smoke.ts"], outfile: budgetOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${budgetOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/ask-user-smoke.ts"], outfile: askUserOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${askUserOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/codemode-smoke.ts"], outfile: codemodeOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${codemodeOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/browser-fetch-smoke.ts"], outfile: browserOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await import(`${browserOutput}?run=${Date.now()}`);
  await build({ entryPoints: ["tests/shutdown-worker.ts"], outfile: shutdownOutput, bundle: true, platform: "node", format: "esm", packages: "external", loader: { ".md": "text" } });
  await testShutdown(shutdownOutput);
} finally {
  await Promise.all([
    rm(`${prefix}.sqlite`, { force: true }),
    rm(`${prefix}.sqlite-shm`, { force: true }),
    rm(`${prefix}.sqlite-wal`, { force: true }),
    rm(`${prefix}-executions`, { force: true, recursive: true }),
    rm(`${prefix}-workspaces`, { force: true, recursive: true }),
    rm(output, { force: true }),
    rm(peerOutput, { force: true }),
    rm(assistantOutput, { force: true }),
    rm(memoryOutput, { force: true }),
    rm(budgetOutput, { force: true }),
    rm(askUserOutput, { force: true }),
    rm(codemodeOutput, { force: true }),
    rm(dataOutput, { force: true }),
    rm(logOutput, { force: true }),
    rm(migrationOutput, { force: true }),
    rm(statsOutput, { force: true }),
    rm(browserOutput, { force: true }),
    rm(projectConfigStorageOutput, { force: true }),
    rm(configStorageOutput, { force: true }),
    rm(telemetryOutput, { force: true }),
    rm(threadsOutput, { force: true }),
    rm(homeOutput, { force: true }),
    rm(globalSettingsOutput, { force: true }),
    rm(monitorOutput, { force: true }),
    rm(workspaceOutput, { force: true }),
    rm(conversionOutput, { force: true }),
    rm(workspaceWatchOutput, { force: true }),
    rm(projectControlsOutput, { force: true }),
    rm(pauseResumeOutput, { force: true }),
    rm(shutdownOutput, { force: true }),
    rm(featuresOutput, { force: true }),
    rm(modelConfigOutput, { force: true }),
    rm(modelLimitsOutput, { force: true }),
    rm(projectModelOutput, { force: true }),
    rm(monitoringOutput, { force: true }),
    rm(paginationOutput, { force: true }),
    rm(monitorPollOutput, { force: true }),
    rm(draftOutput, { force: true }),
    rm(highlightOutput, { force: true }),
    rm(graphOutput, { force: true }),
    rm(mentionsOutput, { force: true }),
    rm(vendorCatalogOutput, { force: true }),
  ]);
}
