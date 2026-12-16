export function modelSearch(model: string, baseUrl = "") {
  const name = model.split("/").at(-1)!.toLowerCase();
  if (name.startsWith("gpt-oss")) return undefined;
  if (baseUrl === "https://openrouter.ai/api/v1") {
    return /^(gpt|grok|gemini|deepseek)(-|$)/.test(name) ? "openrouter:web_search" : undefined;
  }
  if (baseUrl === "https://api.deepseek.com" && name !== "deepseek-flash") return undefined;
  if (/^(gpt|grok)(-|$)/.test(name)) return "web_search";
  if (/^gemini(-|$)/.test(name)) return isGoogleEndpoint(baseUrl) ? "google_search" : "web_search";
  if (/^deepseek(-|$)/.test(name)) return name === "deepseek-v4-pro" ? "web_search" : "deepseek_web_search";
  return undefined;
}

function isGoogleEndpoint(baseUrl: string) {
  return !!baseUrl && new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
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
