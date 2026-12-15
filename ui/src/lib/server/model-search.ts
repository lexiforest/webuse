import type { Api } from "@earendil-works/pi-ai";

export function modelSearch(model: string, baseUrl = "") {
  const name = model.split("/").at(-1)!.toLowerCase();
  if (name.startsWith("gpt-oss")) return undefined;
  if (/^(gpt|grok)(-|$)/.test(name)) return "web_search";
  if (/^gemini(-|$)/.test(name)) return isGoogleEndpoint(baseUrl) ? "google_search" : "web_search";
  if (/^deepseek(-|$)/.test(name)) return name === "deepseek-v4-pro" ? "web_search" : "deepseek_web_search";
  return undefined;
}

function isGoogleEndpoint(baseUrl: string) {
  return !!baseUrl && new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
}

export function modelTransport(model: string, baseUrl: string): { api: Api; baseUrl: string } {
  const search = modelSearch(model, baseUrl);
  const base = baseUrl.replace(/\/+$/, "");
  // Pi's Anthropic SDK appends /v1/messages to the origin itself.
  if (base === "https://api.anthropic.com/v1") return { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" };
  // Pi's Gemini adapter expects the versioned native API root.
  if (search === "google_search") return { api: "google-generative-ai", baseUrl: base.replace(/\/openai$/, "") };
  return { api: "openai-responses", baseUrl: base };
}

/** Add a provider-executed tool, never a function for Pi to execute locally. */
export function addModelSearch(payload: unknown, model: string, baseUrl = ""): unknown {
  const search = modelSearch(model, baseUrl);
  if (!search) return payload;
  const request = payload as { tools?: Record<string, unknown>[]; config?: { tools?: Record<string, unknown>[] } };
  if (search === "google_search") {
    const config = request.config ?? {};
    const tools = config.tools ?? [];
    if (tools.some(tool => tool.googleSearch)) return payload;
    return { ...request, config: { ...config, tools: [...tools, { googleSearch: {} }] } };
  }
  const tools = request.tools ?? [];
  if (tools.some(tool => tool.type === search)) return payload;
  return { ...request, tools: [...tools, { type: search }] };
}
