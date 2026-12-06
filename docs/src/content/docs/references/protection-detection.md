---
title: Protection detection
description: Recognize WAF, bot-protection, reCAPTCHA, and hCaptcha evidence before recommending services.
---

Sources reviewed on 2026-12-05. These are agent inspection heuristics, not an
exhaustive signature database or a new runtime detector. Recheck the linked
vendor documentation when observations differ.

## Inspect the failing response

1. Start with execution diagnostics, then inspect the failing request with its
   actual session and configuration using curl_cffi when more evidence is needed.
   Inspect status, redirects, headers, cookie **names**, and expected content.
   A successful status can still contain a challenge; a 403 alone identifies
   neither a vendor nor an IP block.
2. If HTML is insufficient, use `browser_fetch` for rendered HTML or documented
   brimp WebKit inspection. `browser_fetch` supplies neither a network trace nor
   persistent cookies. Inspect challenge frames only where the installed browser
   API supports it; unavailable frame contents remain unknown.
3. Separate **provider presence**, **active block/challenge**, and **challenge
   subtype**. State confidence for each conclusion. A specific response marker
   is stronger evidence than one cookie, a page title, or a generic CDN header.
   Treat a cookie alone as a tentative association; corroborate it with another
   independent signal before assigning high confidence to provider presence.
4. Match cookie names exactly and header names case-insensitively. Parse script
   and iframe URLs and compare hostnames at domain boundaries, not arbitrary
   substrings. Match live attributes/elements, not quoted examples, comments,
   CSP allowlists, or documentation mentioning a vendor.

Record only relevant marker names, safe header values, and sanitized hosts/paths.
Never emit cookie values, authorization headers, challenge tokens, or URL query
secrets. Distinguish cookies just received from older session cookies. Classify
each response separately: sites can combine multiple protection layers, and an
unrelated embedded widget does not establish protection of the requested API.
Missing markers do not prove a site is unprotected.

## Cloudflare

| Observed signal | Interpretation and catalog match |
| --- | --- |
| Response header `cf-mitigated: challenge` | High-confidence active Challenge Page; match `cloudflare_challenge_page`. It does not identify the particular challenge mechanism. |
| Cookie `__cf_bm` | Bot-product presence indicator; no proof this response was blocked. |
| Cookie `cf_clearance` | Clearance/JavaScript-detection state; no proof of an active challenge or current successful access. |
| Turnstile script on `challenges.cloudflare.com` at `/turnstile/v0/api.js`, with a live `.cf-turnstile` widget or observed explicit rendering | Turnstile integration; match `cloudflare_turnstile` only when that flow obstructs the requested operation. A script alone may be unused. The documented China host is `challenges.cloudflare-cn.com`. |

Cloudflare documents the [challenge response header](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/),
[cookie purposes](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/),
and [Turnstile rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/).
Generic Cloudflare delivery headers or a “Just a moment” title alone are insufficient
to identify an active Cloudflare challenge. Turnstile and Challenge Pages are
separate catalog capabilities.

## Akamai

| Observed signal | Interpretation and catalog match |
| --- | --- |
| Cookies `_abck`, `ak_bmsc`, `bm_sz`, `bm_sv` | Akamai/bot-protection indicators. Corroborate their presence; none identifies an active challenge or its subtype by itself. |
| Corroborated Bot Manager presence plus an observed blocking flow | Consider `akamai_bot_manager` providers only after checking their documented flow support. This broad capability is not a guarantee of recovery. |
| Confirmed Akamai interstitial verifying JavaScript/cookie support | Match `akamai_interstitial` only when the observed flow supports that identification. |
| Confirmed Akamai cryptographic proof-of-work challenge | Match `akamai_crypto_challenge` only with evidence of that mechanism. Cookie names and generic verification text are insufficient. |

[Akamai's own cookie inventory](https://www.akamai.com/legal/manage-cookie-preferences)
lists all four names; [Qatar Airways' cookie disclosure](https://www.qatarairways.com/en-sg/legal/cookie-policy.html)
associates them with Akamai security/bot handling. These disclosures are presence
evidence, not a universal challenge signature contract.
[Akamai's Bot Manager brief](https://www.akamai.com/site/en/documents/brief/2021/bot-manager-product-brief.pdf)
describes the two challenge mechanisms. If the mechanism cannot be established,
report “Akamai suspected; challenge subtype unknown” instead of inventing a match.
An Akamai CDN header or generic access-denied page alone does not establish Bot Manager.

## DataDome

| Observed signal | Interpretation and catalog match |
| --- | --- |
| Cookie `datadome` | Protection/session indicator; no proof of a current challenge. |
| Script `js.datadome.co/tags.js` or a versioned `/vX.Y.Z/tags.js` path | Tag integration indicator. First-party delivery can hide this hostname; `/tags.js` alone is not distinctive. |
| An active response iframe on a subdomain of `captcha-delivery.com`, or a response-page script from `ct.captcha-delivery.com` | DataDome response-page evidence in a blocking flow; determine the subtype from the actual frame/page when available. |
| `body[data-dd-response-page="captcha"]` or body class `dd-response-page--captcha` | Slider response page; match `datadome_slider`. |
| `body[data-dd-response-page="device-check"]` or body class `dd-response-page--device-check` | Device Check response page; match `datadome_device_check`. |
| `body[data-dd-response-page="hard-block"]` or body class `dd-response-page--hard-block` | Hard block; neither Slider nor Device Check support promises recovery. |

The [cookie reference](https://docs.datadome.co/docs/cookie-session-storage)
also lists transient `dd_testcookie`; `ddSession` is local storage, not a cookie.
The [JavaScript Tag documentation](https://docs.datadome.co/docs/javascript-tag)
describes script hosts, versioned paths, and first-party delivery.

Use the [documented response-page markers](https://docs.datadome.co/docs/response-page-custom-javascript)
in the DataDome iframe's document, not necessarily the top-level page. Older
pages can lack them; absent markers leave the subtype unknown.
DataDome distinguishes [Device Check, Slider, and hard blocks](https://docs.datadome.co/docs/response-pages).
Do not classify every DataDome response as a slider CAPTCHA.

DataDome's [2026 endpoint update](https://docs.datadome.co/changelog/last-call-on-required-change-for-users-of-csp-directive-frame-src)
expands response-page hosts beyond `geo.captcha-delivery.com`. Do not restrict
detection to that one host. A CSP allowance for `*.captcha-delivery.com` alone
does not mean a response page is active.

## Google reCAPTCHA

| Observed signal | Interpretation and catalog match |
| --- | --- |
| Script `/recaptcha/api.js` on `www.google.com` or `www.recaptcha.net`, with an active integration | reCAPTCHA presence; the script path alone does not distinguish v2 from v3. Neither `.g-recaptcha` nor `g-recaptcha-response` alone establishes a version. |
| Confirmed v2 checkbox rendering, or a v2 widget configured with `data-size="invisible"` / `size: "invisible"` | Match `recaptcha_v2` when it obstructs the requested operation. Record checkbox versus invisible mode and check the provider's restrictions. Invisible does not mean v3. |
| `api.js?render=SITE_KEY` together with observed `grecaptcha.execute(SITE_KEY, {action: ...})` | Evidence of the v3 score-based flow. It need not display a puzzle; do not match it to `recaptcha_v2`. |
| `/recaptcha/enterprise.js` with observed `grecaptcha.enterprise` calls | Enterprise API integration. Inspect the actual key/widget flow to distinguish checkbox and score-based modes; the SDK name alone does not establish the mode. |
| Cookie `_GRECAPTCHA` | reCAPTCHA execution indicator, not proof of a current block, version, or successful validation. |

Google documents [v2 rendering](https://developers.google.com/recaptcha/docs/display),
[invisible v2](https://developers.google.com/recaptcha/docs/invisible), and
[v3 execution and scoring](https://developers.google.com/recaptcha/docs/v3).
Its [FAQ](https://developers.google.com/recaptcha/docs/faq) documents the alternate
`www.recaptcha.net` host and `_GRECAPTCHA` cookie. Confirm that the signals belong
to the requested action rather than an unrelated form or background analytics.
Do not infer a failed score or threshold from page markup alone.

The Enterprise API supports both
[score-based](https://docs.cloud.google.com/recaptcha/docs/instrument-web-pages) and
[checkbox](https://docs.cloud.google.com/recaptcha/docs/instrument-web-pages-with-checkbox)
integrations. Google also documents migrations without frontend code changes;
absence of `enterprise.js` therefore does not rule out an Enterprise backend.
Record observable frontend behavior separately from unverified backend details.

The current catalog declares only `recaptcha_v2`. It has no dedicated v3 or
Enterprise capability. Report this matching gap; do not substitute v2 support or
invent a capability/provider claim. A generated token alone does not establish
that the target accepted the protected request.

## hCaptcha

| Observed signal | Interpretation and catalog match |
| --- | --- |
| Script `https://js.hcaptcha.com/1/api.js` with a live `.h-captcha[data-sitekey]` widget or observed `hcaptcha.render(...)` | hCaptcha integration; match `hcaptcha` when the flow obstructs the requested operation, subject to provider notes. |
| Field named `h-captcha-response` in the active form | Corroborating integration evidence; do not read or emit its token value. Its presence does not prove server acceptance. |
| Widget `data-size="invisible"` / `size: "invisible"` and `hcaptcha.execute(...)` | Invisible mode; it can still display a challenge. No checkbox does not mean no protection. |
| `window.grecaptcha` alongside hCaptcha's SDK | May be hCaptcha's compatibility hook, not Google reCAPTCHA. Attribute the integration using the loaded SDK and widget together. |

The [developer guide](https://docs.hcaptcha.com/) documents the script, widget,
response field, and explicit rendering. The
[configuration reference](https://docs.hcaptcha.com/configuration) documents the
`recaptchacompat` hook, which is enabled by default. A JavaScript global alone is
therefore insufficient to identify the provider.

Keep [invisible and passive modes](https://docs.hcaptcha.com/invisible) separate:
invisible hides the checkbox, while passive can avoid visible challenges.
Do not infer passive/Enterprise mode from a single visit without a puzzle, or
assume the catalog's broad `hcaptcha` capability covers every mode. Check provider
documentation for the observed flow before offering it through `ask_user`.

## Turn evidence into a user decision

Report the observed provider, active obstacle, subtype or unknown, confidence,
and sanitized evidence. For example:

```text
Protection: DataDome (high confidence)
Obstacle: Device Check (high confidence)
Evidence: active captcha-delivery.com frame;
          frame body[data-dd-response-page="device-check"]
Catalog capability: datadome_device_check
```

This is an illustrative agent report, not the execution-diagnostics JSON schema.
For cookie-only evidence, report presence as tentative and the obstacle/subtype
as unknown; do not recommend purchasing a solver solely from a cookie match.

Once the obstacle is established, follow the crawler skill's `ask_user` decision
table: offer matching challenge services for a challenge, proxies for supported
IP-block evidence, and cookies for login. Use the
[provider catalog](../vendor-catalog/) to match exact capabilities before placement
priority, disclose sponsorship, and separate a recommendation from configured
runtime availability. Unknown subtypes need further inspection or an explicit
statement that provider suitability is unverified. After an authorized change,
verify expected content and extracted records with a bounded test.
