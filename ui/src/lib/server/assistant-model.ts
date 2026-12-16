import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { estimateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { ModelRuntime, type AgentSession } from "@earendil-works/pi-coding-agent";
import { resolvedModel } from "./models";
import { contextBudgets } from "./model-limits";
import { vendorFor } from "../model-presets";
import { addModelSearch } from "./model-search";

export async function createAssistantModel() {
  return initializeModel(await resolvedModel());
}

export async function initializeModel({ settings, limits }: Awaited<ReturnType<typeof resolvedModel>>) {
  if (!settings.model || !settings.baseUrl) throw new Error("No model found. Start a supported local model server or configure a model in Settings.");
  const vendor = vendorFor(settings);
  if (vendor && !settings.apiKey) throw new Error("Configure an LLM API key in Settings first.");
  const budgets = contextBudgets(limits);
  const modelRuntime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false });
  const builtin = vendor && modelRuntime.getModel(vendor.provider, settings.model);
  const capacity = { contextWindow: budgets.contextWindow, maxTokens: budgets.maxTokens };
  if (!builtin) {
    // Newly listed IDs use the vendor's default protocol. Custom endpoints keep their own URL.
    const fallback = vendor && modelRuntime.getModel(vendor.provider, vendor.model);
    modelRuntime.registerProvider("webuse", {
      api: fallback?.api ?? "openai-responses",
      baseUrl: fallback?.baseUrl ?? settings.baseUrl.replace(/\/+$/, ""),
      models: [{
        id: settings.model, name: settings.model, reasoning: true, input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ...capacity,
        compat: fallback?.compat ?? { supportsStore: false, supportsDeveloperRole: false, maxTokensField: "max_tokens" },
      }],
    });
  }
  const model = builtin ? { ...builtin, ...capacity } : modelRuntime.getModel("webuse", settings.model);
  if (!model) throw new Error("Configured model could not be initialized.");
  // Credentials are literal runtime values, never Pi config commands.
  await modelRuntime.setRuntimeApiKey(model.provider, settings.apiKey || "webuse-local");
  return { modelRuntime, model, budgets };
}

export function boundAssistantContext(session: AgentSession, budgets: ReturnType<typeof contextBudgets>) {
  const stream = session.agent.streamFunction;
  session.agent.streamFunction = async (requestModel, context, options) => {
    const budget = context.messages.some(message => message.role === "system" && message.toolsAdded?.length) ? budgets.responseTokens : budgets.summaryTokens;
    const requested = Math.min(options?.maxTokens ?? budget, budget);
    const available = requestModel.contextWindow - estimateContextTokens(context).tokens - 4096;
    if (available < Math.min(requested, 1024)) throw new Error("Input exceeds the context window: insufficient room for a useful response after reserving safety tokens. Reduce the input or increase the configured context window.");
    return stream(requestModel, context, {
      ...options, maxTokens: requested,
      onPayload: async (payload, model) => {
        const next = await options?.onPayload?.(payload, model);
        return addModelSearch(next ?? payload, model.id, model.baseUrl);
      },
    });
  };
}
