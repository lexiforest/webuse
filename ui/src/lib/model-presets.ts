import type { BuiltinProvider } from "@earendil-works/pi-ai/providers/all";

type Endpoint = { baseUrl: string; model: string };

// Keep the shared Python endpoint and default selection here. Pi supplies the chat models.
export const modelVendors = [
  { name: "OpenAI", provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-sol" },
  { name: "Anthropic", provider: "anthropic", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5" },
  { name: "DeepSeek", provider: "deepseek", baseUrl: "https://api.deepseek.com", model: "deepseek-flash" },
  { name: "OpenRouter", provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-6.2-sol" },
  { name: "Google Gemini", provider: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-4-hydrogen" },
  { name: "Groq", provider: "groq", baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b" },
  { name: "xAI", provider: "xai", baseUrl: "https://api.x.ai/v1", model: "grok-4.7" },
] satisfies (Endpoint & { name: string; provider: BuiltinProvider })[];

export type ModelSource = "Local" | "Vendors" | "Custom";
export function vendorFor(llm: Endpoint) {
  const baseUrl = llm.baseUrl.replace(/\/+$/, "");
  return modelVendors.find(vendor => vendor.baseUrl === baseUrl || (vendor.provider === "deepseek" && baseUrl === `${vendor.baseUrl}/v1`));
}

export function vendorModelOptions(llm: Endpoint, status?: { baseUrl: string; availableModels?: string[] }, catalog?: Record<string, string[]>) {
  const vendor = vendorFor(llm);
  if (!vendor) return [];
  const live = status?.baseUrl === llm.baseUrl ? status.availableModels : undefined;
  const ids = new Set(live?.filter(id => !/(?:^|[-/])(embedding[s]?|audio|tts|whisper|transcribe|realtime|moderation|image|video|rerank)(?:[-/]|$)/i.test(id)));
  const choices = ids.size ? [...ids].sort() : [...(catalog?.[vendor.provider] ?? [vendor.model])];
  const index = choices.indexOf(vendor.model);
  if (index > 0) choices.unshift(...choices.splice(index, 1));
  // Preserve the selected ID even if the endpoint is offline or stops listing it.
  return llm.model && !choices.includes(llm.model) ? [llm.model, ...choices] : choices;
}

export function modelSource(llm: Endpoint & { apiKey: string }, localModels: Endpoint[]): ModelSource {
  if (llm.apiKey && llm.model && vendorFor(llm)) return "Vendors";
  if (!llm.apiKey && ((!llm.baseUrl && !llm.model) ||
    localModels.some(local => local.baseUrl === llm.baseUrl && local.model === llm.model))) return "Local";
  return "Custom";
}

export function modelSelection({ baseUrl, model }: Endpoint) {
  return { baseUrl, model, apiKey: "", contextWindow: "", maxOutputTokens: "" };
}
