import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { estimateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { ModelRuntime, type AgentSession } from "@earendil-works/pi-coding-agent";
import { resolvedModel } from "./models";
import { contextBudgets } from "./model-limits";
import { addModelSearch, modelTransport } from "./model-search";

export async function createAssistantModel() {
  const { settings, limits } = await resolvedModel();
  if (!settings.model || !settings.baseUrl) throw new Error("No model found. Start a supported local model server or configure a model in Settings.");
  const transport = modelTransport(settings.model, settings.baseUrl);
  const anthropic = transport.api === "anthropic-messages";
  if (!settings.apiKey && (anthropic || settings.baseUrl === "https://api.openai.com/v1")) throw new Error("Configure an LLM API key in Settings first.");
  const budgets = contextBudgets(limits);
  const modelRuntime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false });
  modelRuntime.registerProvider("webuse", {
    ...transport,
    models: [{
      id: settings.model, name: settings.model, reasoning: true, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: budgets.contextWindow, maxTokens: budgets.maxTokens,
      ...(anthropic
        ? { compat: { forceAdaptiveThinking: true, supportsTemperature: false }, thinkingLevelMap: { off: null } }
        : { compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: "max_tokens" as const } }),
    }],
  });
  // Credentials are literal runtime values, never Pi config commands.
  await modelRuntime.setRuntimeApiKey("webuse", settings.apiKey || "webuse-local");
  const model = modelRuntime.getModel("webuse", settings.model);
  if (!model) throw new Error("Configured model could not be initialized.");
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
