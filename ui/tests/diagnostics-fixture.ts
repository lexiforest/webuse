export const diagnosticsFixture = {
  version: 1,
  responses: 3,
  counts: { challenge: 3 },
  omittedSamples: 2,
  samples: [{
    category: "challenge", confidence: "high", status: 200, spider: "books",
    url: "https://example.com/items", finalUrl: "https://example.com/items",
    headers: { "cf-mitigated": "challenge" }, bodyExcerpt: null,
    evidence: ["HTTP 200", "Provider explicitly marked this response as a challenge."],
    recommendation: "Inspect the challenge and discover available browser or solver capabilities before a bounded test.",
  }],
};
