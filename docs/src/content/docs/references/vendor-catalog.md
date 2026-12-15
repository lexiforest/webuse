---
title: Provider catalog
description: Maintain built-in provider recommendations and declared capabilities in source.
---

Webuse maintainers edit the repository-root `vendors.json` to ship provider recommendations,
including sponsored placements. Webuse Agent exposes enabled entries and capability
definitions through `workspace_info.providerCatalog`. This is source configuration,
not an end-user Settings registry. Rebuild the UI when distributing catalog changes.

The `providers` array contains three disabled, fictional samples: a proxy provider,
a challenge solver, and a browser service. Replace their metadata and capabilities
with verified partner information, then set `enabled: true`. Capability definitions
live separately in `ui/config/vendor-capabilities.json`; protection targets are
not provider listings.

## Add a provider

The following is an illustrative entry, not a real partner or verified service:

```json
{
  "id": "example-partner",
  "name": "Example Partner",
  "description": "Proxy and challenge services.",
  "services": ["proxy", "captcha", "browser"],
  "signup_url": "https://example.com/signup?ref=webuse",
  "docs_url": "https://example.com/docs",
  "sponsored": true,
  "priority": 100,
  "enabled": true,
  "capabilities": {
    "proxy": {
      "networks": ["residential", "datacenter"],
      "protocols": ["http", "socks5"],
      "rotation": true,
      "sticky_sessions": true,
      "geo_targeting": ["country"]
    },
    "captcha": {
      "types": ["cloudflare_turnstile", "datadome_slider"]
    },
    "browser": {
      "javascript": true,
      "challenges": ["akamai_bot_manager", "akamai_interstitial", "datadome_device_check"]
    }
  },
  "notes": "Describe documented limitations, required proxy/session identity, and supported flows."
}
```

Declare only capabilities supported by the partner's documentation. `captcha.types`
describes challenge-solving APIs, including non-interactive solvers where applicable;
`browser.challenges` describes handling through that provider's browser service.
Omit unused services and their capability sections together. Store credentials and
runtime connection settings separately; this public catalog contains recommendation
metadata and documentation/referral links only.

## Capability identifiers

The capability file's `capability_definitions` is the vocabulary used to validate provider
entries. Add a definition before referencing a new identifier. Definitions include
labels, scope descriptions, and source documentation for challenge types.

| Protection | Declared challenge capabilities |
| --- | --- |
| Cloudflare | `cloudflare_turnstile`, `cloudflare_challenge_page` |
| Akamai | `akamai_bot_manager`, `akamai_interstitial`, `akamai_crypto_challenge` |
| DataDome | `datadome_slider`, `datadome_device_check` |
| Other CAPTCHA systems | `recaptcha_v2`, `hcaptcha` |

Akamai documents interstitial and crypto challenges in its
[Bot Manager brief](https://www.akamai.com/site/en/documents/brief/2021/bot-manager-product-brief.pdf).
DataDome distinguishes [Slider, Device Check, and hard blocks](https://docs.datadome.co/docs/response-pages).
Slider support does not imply Device Check support or recovery from a hard block.
Likewise, broad Bot Manager support does not imply every Akamai product or flow.
Use narrower identifiers and provider notes when the supported flow is known.

Proxy networks include `residential`, `datacenter`, `isp`, and `mobile`.
Proxy type, sticky sessions, rotation, and geographic targeting are independent
of challenge-solving capabilities. Omitted capabilities are undeclared; they
must not be inferred from marketing descriptions or a provider's other services.

## Recommendation and execution

Match the observed problem to explicit capabilities first, then use higher
`priority` values to order suitable providers. Equal priorities sort by provider
ID. `enabled: false` hides a listing; omitted `enabled` means enabled. Sponsored
placements remain labeled through `sponsored`.

A provider can be recommended before credentials are configured. Use `ask_user`
to offer its signup/configuration path, then consult its linked documentation.
Listing a provider does not install an adapter, configure credentials, establish
pricing or remaining allowances, or prove that a target is accessible.
Runtime discovery continues to report actual service availability independently.

This catalog defines capability names for detection results to match. It does not
add WAF detection; preserve confidence and evidence from the actual response and
leave unknown protection types unknown.
For agent inspection patterns, cookie names, and challenge-specific evidence,
read [Protection detection](../protection-detection/).

The loader rejects unknown fields/capability IDs, duplicate provider IDs, mismatched
services, and invalid links. From `ui/`, run `npm run typecheck` and `npm test`
after changing the catalog.
