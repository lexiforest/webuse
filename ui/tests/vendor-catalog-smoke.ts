import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import definitions from "../config/vendor-capabilities.json";
import providers from "../../vendors.json";
import { validateVendorCatalog, vendorCatalogInfo, type VendorCatalog } from "../src/lib/server/vendor-catalog";
import { createWebuseTools } from "../src/lib/server/assistant-tools";
import { store } from "../src/lib/server/store";

const catalog = { ...definitions, providers: providers.providers };
const fresh = () => structuredClone(catalog) as VendorCatalog;
const guide = readFileSync("../docs/src/content/docs/references/vendor-catalog.md", "utf8");
const example = JSON.parse(guide.match(/```json\n([\s\S]*?)\n```/)![1]);
const populated = () => ({ ...fresh(), providers: [structuredClone(example)] });
assert.doesNotThrow(() => validateVendorCatalog(catalog));
assert.deepEqual(vendorCatalogInfo().providers.map(provider => provider.id), providers.providers.filter(provider => provider.enabled !== false).toSorted((a, b) => b.priority - a.priority || a.id.localeCompare(b.id)).map(provider => provider.id), "Discovery must load the root provider list and hide disabled samples");
assert.doesNotThrow(() => validateVendorCatalog(populated()), "The documented provider entry must be valid");
for (const id of ["akamai_bot_manager", "akamai_interstitial", "akamai_crypto_challenge"]) {
  assert.equal(catalog.capability_definitions.challenges[id as keyof typeof catalog.capability_definitions.challenges].protection, "akamai");
}
for (const id of ["datadome_slider", "datadome_device_check"]) {
  assert.equal(catalog.capability_definitions.challenges[id as keyof typeof catalog.capability_definitions.challenges].protection, "datadome");
}
for (const mutate of [
  (value: any) => { value.providers.push(structuredClone(value.providers[0])); },
  (value: any) => { value.providers[0].capabilities.captcha.types = ["datadome"]; },
  (value: any) => { value.providers[0].capabilities.browser.challenges = ["akamai_unknown"]; },
  (value: any) => { value.providers[0].capabilities.proxy.networks = ["unknown"]; },
  (value: any) => { value.providers[0].capabilities.proxy.protocols = ["ftp"]; },
  (value: any) => { value.providers[0].capabilities.proxy.geo_targeting = ["street"]; },
  (value: any) => { value.providers[0].capabilities.proxy.networks = ["residential", "residential"]; },
  (value: any) => { value.providers[0].services = ["captcha"]; },
  (value: any) => { delete value.providers[0].capabilities.browser; },
  (value: any) => { value.providers[0].api_key = "must-not-ship"; },
  (value: any) => { value.providers[0].priority = 1.5; },
  (value: any) => { value.providers[0].signup_url = "javascript:alert(1)"; },
  (value: any) => { value.providers[0].docs_url = "https://user:secret@example.com/docs"; },
  (value: any) => { value.capability_definitions.challenges.datadome_slider.docs_url = "not a url"; },
  (value: any) => { value.capability_definitions.challenges["invalid id"] = value.capability_definitions.challenges.datadome_slider; },
]) {
  const value = populated(); mutate(value);
  assert.throws(() => validateVendorCatalog(value), `Invalid catalog must fail: ${mutate}`);
}

const placements = populated();
placements.providers = [
  { ...example, id: "b-partner", priority: 10 },
  { ...example, id: "disabled", enabled: false, priority: 1000 },
  { ...example, id: "a-partner", priority: 10 },
  { ...example, id: "first-partner", priority: 100 },
  { ...example, id: "proxy-only", services: ["proxy"], capabilities: { proxy: { networks: ["residential"] } }, priority: 1 },
];
const before = JSON.stringify(placements);
const recommended = vendorCatalogInfo(validateVendorCatalog(placements));
assert.deepEqual(recommended.providers.map(provider => provider.id), ["first-partner", "a-partner", "b-partner", "proxy-only"]);
assert.equal(JSON.stringify(placements), before, "Discovery must not reorder source configuration");
assert.equal(recommended.providers[0].sponsored, true);
assert.equal(recommended.providers[0].signup_url, example.signup_url, "Preserve referral parameters");
assert.equal(recommended.providers.at(-1)?.capabilities.captcha, undefined, "Residential proxies do not imply challenge support");
assert.equal(recommended.providers.at(-1)?.capabilities.proxy?.rotation, undefined, "Missing capabilities must stay undeclared");

const project = store.createProject({ name: "Vendor catalog discovery", files: [] });
const tool = createWebuseTools(project.id, project.workspacePath).find(tool => tool.name === "workspace_info")!;
const result = await tool.execute("catalog-info", {}, undefined, undefined, {} as never);
const info = JSON.parse((result.content[0] as { text: string }).text);
assert.deepEqual(info.providerCatalog, vendorCatalogInfo());
assert.ok(info.unavailable.includes("managed proxies"));
assert.ok(info.unavailable.includes("CAPTCHA solving"), "Recommendation metadata must not advertise an executing integration");
store.deleteProject(project.id);
console.log("Vendor catalog passed: documented entry, capability vocabulary, validation, hidden listings, placement ordering, referral links, and workspace discovery independent of runtime availability.");
