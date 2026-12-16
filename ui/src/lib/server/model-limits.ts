import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { modelVendors, vendorFor } from "../model-presets";

export type LimitOverrides = { contextWindow?: string; maxOutputTokens?: string };
export type ServingLimits = { contextWindow?: number; maxOutputTokens?: number; source?: string; local?: boolean };

const catalog = new Map(modelVendors.map(({ provider }) => [provider, getBuiltinModels(provider)]));
export const vendorModels = Object.fromEntries(Array.from(catalog, ([provider, models]) => [provider, models.map(model => model.id)]));

export function optionalTokens(value: unknown, label: string): string {
  if (value === undefined || value === "") return "";
  const number = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${label} must be a positive integer, or blank for automatic detection.`);
  return String(number);
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function resolveModelLimits(settings: LimitOverrides & { model: string; baseUrl: string }, live: ServingLimits = {}) {
  const vendor = vendorFor(settings);
  const known = vendor && !live.local ? catalog.get(vendor.provider)?.find(model => model.id === settings.model) : undefined;
  const explicitContext = Number(optionalTokens(settings.contextWindow, "Context window")) || undefined;
  const explicitOutput = Number(optionalTokens(settings.maxOutputTokens, "Maximum output tokens")) || undefined;
  const contextWindow = explicitContext ?? positive(live.contextWindow) ?? known?.contextWindow;
  const maxOutputTokens = explicitOutput ?? positive(live.maxOutputTokens) ?? known?.maxTokens;
  return {
    contextWindow, maxOutputTokens,
    contextSource: explicitContext ? "configured" : positive(live.contextWindow) ? live.source || "endpoint" : known ? "catalog" : "unknown",
    outputSource: explicitOutput ? "configured" : positive(live.maxOutputTokens) ? live.source || "endpoint" : known?.maxTokens ? "catalog" : "unknown",
    catalogSource: known ? `pi-ai/${known.provider}` : undefined,
    advertisedContextWindow: known?.contextWindow,
    // A request budget is an application default, not an invented model limit.
    responseTokens: contextWindow ? Math.min(explicitOutput ?? 32_768, maxOutputTokens ?? 8192, Math.floor(contextWindow / 4)) : undefined,
  };
}

export function contextBudgets(limits: ReturnType<typeof resolveModelLimits>) {
  if (!limits.contextWindow || !limits.responseTokens) throw new Error("Model context window is unknown. Set Context window in Settings → Model, or llm.context_window in ~/.webuse/config.yaml.");
  const contextWindow = limits.contextWindow;
  const responseTokens = limits.responseTokens;
  const reserveTokens = responseTokens + 4096 + Math.min(16_384, Math.floor(contextWindow / 8));
  if (reserveTokens >= contextWindow) throw new Error("The loaded context window is too small for the agent. Increase the model server's context allocation and refresh Model settings.");
  return {
    contextWindow, responseTokens,
    maxTokens: limits.maxOutputTokens ?? responseTokens,
    summaryTokens: Math.min(8192, Math.floor(contextWindow / 16), limits.maxOutputTokens ?? 8192),
    compaction: { enabled: true, reserveTokens, keepRecentTokens: Math.min(20_000, Math.floor((contextWindow - reserveTokens) / 4)) },
  };
}
