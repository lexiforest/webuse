import { readFileSync, statSync } from "node:fs";

const categories = ["challenge", "authentication", "signature", "rate_limit", "proxy_authentication", "access_denied", "http_error"];
type Finding = {
  category: string; confidence: string; status: number; url: string; finalUrl: string;
  spider: string; headers: Record<string, string>; bodyExcerpt: string | null;
  evidence: string[]; recommendation: string;
};
export type Diagnostics = { version: 1; responses: number; counts: Record<string, number>; samples: Finding[]; omittedSamples: number };
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const text = (value: unknown, limit = 256): value is string => typeof value === "string" && value.length <= limit;

// Treat subprocess files and old metadata as optional, untrusted evidence.
export function parseDiagnostics(value: unknown): Diagnostics | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Diagnostics;
  if (data.version !== 1 || !count(data.responses) || !count(data.omittedSamples) || !data.counts || typeof data.counts !== "object" || Array.isArray(data.counts)) return null;
  if (Object.entries(data.counts).some(([key, value]) => !categories.includes(key) || !count(value))) return null;
  if (!Array.isArray(data.samples) || data.samples.length > 8) return null;
  for (const sample of data.samples) {
    if (!sample || !categories.includes(sample.category) || !["high", "medium", "unknown"].includes(sample.confidence)) return null;
    if (!Number.isInteger(sample.status) || sample.status < 100 || sample.status > 599) return null;
    if (![sample.url, sample.finalUrl, sample.spider, sample.recommendation].every(value => text(value))) return null;
    if (sample.bodyExcerpt !== null && !text(sample.bodyExcerpt, 128)) return null;
    if (!Array.isArray(sample.evidence) || sample.evidence.length > 4 || !sample.evidence.every(value => text(value))) return null;
    if (!sample.headers || typeof sample.headers !== "object" || Array.isArray(sample.headers)) return null;
    if (Object.entries(sample.headers).some(([key, value]) => !["cf-mitigated", "retry-after"].includes(key) || !text(value, 64))) return null;
  }
  // Copy only supported fields; never forward arbitrary subprocess properties.
  return { version: 1, responses: data.responses, counts: { ...data.counts }, omittedSamples: data.omittedSamples, samples: data.samples.map(sample => ({
    category: sample.category, confidence: sample.confidence, status: sample.status, url: sample.url, finalUrl: sample.finalUrl,
    spider: sample.spider, headers: { ...sample.headers }, bodyExcerpt: sample.bodyExcerpt,
    evidence: [...sample.evidence], recommendation: sample.recommendation,
  })) };
}

export function readDiagnostics(path: string): Diagnostics | null {
  try {
    if (statSync(path).size > 65_536) return null;
    return parseDiagnostics(JSON.parse(readFileSync(path, "utf8")));
  } catch { return null; }
}
