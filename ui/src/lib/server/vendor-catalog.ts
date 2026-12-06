import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import definitions from "../../../config/vendor-capabilities.json";
import providers from "../../../../vendors.json";

const strict = { additionalProperties: false };
const identifier = Type.String({ pattern: "^[a-z][a-z0-9_-]*$", maxLength: 80 });
const text = Type.String({ minLength: 1, maxLength: 2000 });
const identifiers = Type.Array(identifier, { minItems: 1, uniqueItems: true });
const services = Type.Array(Type.Union([Type.Literal("proxy"), Type.Literal("captcha"), Type.Literal("browser")]), { minItems: 1, uniqueItems: true });
const providerSchema = Type.Object({
  id: identifier, name: text, description: text, services,
  signup_url: text, docs_url: text, sponsored: Type.Boolean(), priority: Type.Integer(),
  enabled: Type.Optional(Type.Boolean()), notes: Type.Optional(text),
  capabilities: Type.Object({
    proxy: Type.Optional(Type.Object({
      networks: identifiers, protocols: Type.Optional(identifiers),
      rotation: Type.Optional(Type.Boolean()), sticky_sessions: Type.Optional(Type.Boolean()),
      geo_targeting: Type.Optional(identifiers),
    }, strict)),
    captcha: Type.Optional(Type.Object({ types: identifiers }, strict)),
    browser: Type.Optional(Type.Object({ javascript: Type.Boolean(), challenges: Type.Optional(identifiers) }, strict)),
  }, { ...strict, minProperties: 1 }),
}, strict);
const catalogSchema = Type.Object({
  version: Type.Literal(1),
  capability_definitions: Type.Object({
    proxy: Type.Object({
      networks: Type.Record(identifier, text, { ...strict, minProperties: 1 }),
      protocols: identifiers, geo_targeting: identifiers,
    }, strict),
    challenges: Type.Record(identifier, Type.Object({ protection: identifier, label: text, description: text, docs_url: text }, strict), { ...strict, minProperties: 1 }),
  }, strict),
  providers: Type.Array(providerSchema),
}, strict);
export type VendorCatalog = Static<typeof catalogSchema>;

function publicUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return;
  } catch { /* Report the field without echoing a potentially private value. */ }
  throw new Error("Vendor catalog links must be HTTPS URLs without embedded credentials.");
}

export function validateVendorCatalog(value: unknown): VendorCatalog {
  if (!Check(catalogSchema, value)) throw new Error("Invalid vendor catalog: check fields, types, and duplicate capability values.");
  const definitions = value.capability_definitions;
  for (const challenge of Object.values(definitions.challenges)) publicUrl(challenge.docs_url);
  const seen = new Set<string>();
  const known = (ids: string[] | undefined, allowed: string[], label: string) => {
    if (ids?.some(id => !allowed.includes(id))) throw new Error(`Unknown vendor capability in ${label}. Add its definition or correct the identifier.`);
  };
  for (const provider of value.providers) {
    if (seen.has(provider.id)) throw new Error(`Duplicate vendor ID: ${provider.id}`);
    seen.add(provider.id);
    publicUrl(provider.signup_url); publicUrl(provider.docs_url);
    for (const service of ["proxy", "captcha", "browser"] as const) {
      if (provider.services.includes(service) !== !!provider.capabilities[service]) throw new Error(`Vendor ${provider.id}: services and capabilities must agree.`);
    }
    const { proxy, captcha, browser } = provider.capabilities;
    known(proxy?.networks, Object.keys(definitions.proxy.networks), "proxy.networks");
    known(proxy?.protocols, definitions.proxy.protocols, "proxy.protocols");
    known(proxy?.geo_targeting, definitions.proxy.geo_targeting, "proxy.geo_targeting");
    known(captcha?.types, Object.keys(definitions.challenges), "captcha.types");
    known(browser?.challenges, Object.keys(definitions.challenges), "browser.challenges");
  }
  return value;
}

const providerListSchema = Type.Object({ version: Type.Literal(1), providers: Type.Array(providerSchema) }, strict);
if (!Check(providerListSchema, providers)) throw new Error("Invalid root vendors.json: expected version and provider entries only.");
const validated = validateVendorCatalog({ ...definitions, providers: providers.providers });

export function vendorCatalogInfo(value: VendorCatalog = validated) {
  return {
    version: value.version,
    capability_definitions: value.capability_definitions,
    providers: value.providers.filter(provider => provider.enabled !== false)
      .toSorted((a, b) => b.priority - a.priority || a.id.localeCompare(b.id)),
    purpose: "Maintainer-curated provider recommendations. Listings do not establish configured credentials, runtime availability, or successful access. Match declared capabilities before applying placement priority; disclose sponsored placements.",
  };
}
