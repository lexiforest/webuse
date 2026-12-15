// The first model is the default, so a provider can be set up with just a key.
export const modelVendors = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", models: ["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6.1-terra", "gpt-6-luna"] },
  { name: "Anthropic", baseUrl: "https://api.anthropic.com/v1", models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-2"] },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com", models: ["deepseek-flash", "deepseek-v4-pro"] },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", models: ["openai/gpt-6.2-sol", "openai/gpt-6.3-astra", "google/gemini-4-hydrogen", "google/gemini-4-carbon", "anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5"] },
  { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", models: ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon"] },
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] },
  { name: "Mistral", baseUrl: "https://api.mistral.ai/v1", models: ["mistral-large-4-0", "mistral-small-2603"] },
  { name: "xAI", baseUrl: "https://api.x.ai/v1", models: ["grok-4.7", "grok-4.3"] },
];

export type ModelSource = "Local" | "Vendors" | "Custom";
type Endpoint = { baseUrl: string; model: string };

export function vendorFor(llm: Endpoint) {
  const baseUrl = llm.baseUrl.replace(/\/+$/, "");
  return modelVendors.find(vendor => vendor.baseUrl === baseUrl);
}

export function vendorModelOptions(llm: Endpoint, status?: { baseUrl: string; availableModels?: string[] }) {
  const vendor = vendorFor(llm);
  if (!vendor) return [];
  const live = status?.baseUrl === vendor.baseUrl ? status.availableModels : undefined;
  const ids = new Set(live?.filter(id => !/(?:^|[-/])(embedding[s]?|audio|tts|whisper|transcribe|realtime|moderation|image|video|rerank)(?:[-/]|$)/i.test(id)));
  const choices = ids.size
    ? [...vendor.models.filter(id => ids.delete(id)), ...Array.from(ids).sort()]
    : vendor.models;
  // Preserve the selected ID even if the endpoint is offline or stops listing it.
  return llm.model && !choices.includes(llm.model) ? [llm.model, ...choices] : choices;
}

export function modelSource(llm: Endpoint & { apiKey: string }, localModels: Endpoint[]): ModelSource {
  if (llm.apiKey && llm.model && vendorFor(llm)) return "Vendors";
  if (!llm.apiKey && ((!llm.baseUrl && !llm.model) ||
    localModels.some(local => local.baseUrl === llm.baseUrl && local.model === llm.model))) return "Local";
  return "Custom";
}

export function modelSelection(choice: Endpoint | typeof modelVendors[number]) {
  const model = "models" in choice ? choice.models[0] : choice.model;
  return { baseUrl: choice.baseUrl, model, apiKey: "", contextWindow: "", maxOutputTokens: "" };
}
