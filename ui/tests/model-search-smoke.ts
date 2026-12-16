import assert from "node:assert/strict";
import { Type } from "typebox";
import { initializeModel } from "../src/lib/server/assistant-model";
import { resolveModelLimits } from "../src/lib/server/model-limits";
import { addModelSearch, modelSearch } from "../src/lib/server/model-search";
import { modelVendors } from "../src/lib/model-presets";

assert.equal(modelSearch("provider/GPT-5.4"), "web_search");
for (const name of ["qwen3", "not-gpt-5", "gptish"]) assert.equal(modelSearch(name), undefined);
assert.equal(modelSearch("openai/gpt-6.3-astra", "https://openrouter.ai/api/v1"), "openrouter:web_search");
const unchanged = { tools: [{ type: "function" }] };
assert.equal(addModelSearch(unchanged, "qwen3"), unchanged);

const originalFetch = globalThis.fetch;
try {
  const cases = [
    ...modelVendors,
    { model: "anthropic/claude-sonnet-5.5", baseUrl: "https://openrouter.ai/api/v1", provider: "openrouter" },
    { model: "google/gemini-4-carbon", baseUrl: "https://openrouter.ai/api/v1", provider: "openrouter" },
    { model: "gpt-6.3-astra", baseUrl: "https://api.openai.com/v1", provider: "openai" },
    { model: "deepseek-v4-pro", baseUrl: "https://api.deepseek.com", provider: "deepseek" },
    { model: "unlisted", baseUrl: "https://api.groq.com/openai/v1", provider: "webuse" },
    { model: "qwen3", baseUrl: "http://localhost:1234/v1/", provider: "webuse" },
    { model: "claude-sonnet-5-5", baseUrl: "https://gateway.invalid/v1", provider: "webuse" },
    { model: "gateway/gemini-3-flash-preview", baseUrl: "https://search.invalid/v1", provider: "webuse" },
  ];
  for (const { model: id, baseUrl, provider } of cases) {
    const settings = { model: id, baseUrl, apiKey: "fake-key", contextWindow: "32768", maxOutputTokens: "2048" };
    const { modelRuntime, model } = await initializeModel({ settings, limits: resolveModelLimits(settings) });
    assert.equal(model.provider, provider, id);
    assert.equal(model.contextWindow, 32768);
    assert.equal(model.maxTokens, 2048);
    if (provider === "webuse") assert.equal(model.baseUrl, baseUrl.replace(/\/+$/, ""));
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      calls++;
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json();
      const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
      let output = "";
      if (model.api === "anthropic-messages") {
        const url = new URL(request.url);
        assert.equal(url.origin + url.pathname, model.baseUrl + "/v1/messages");
        assert.equal(request.headers.get("x-api-key"), "fake-key");
        assert.equal(body.model, id);
        assert.equal(body.stream, true);
        assert.ok(body.tools.some((tool: any) => tool.name === "inspect" && tool.input_schema));
        output = [
          { type: "message_start", message: { id: "msg_test", model: id, usage: { input_tokens: 10, output_tokens: 0 } } },
          { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_test", name: "inspect", input: {} } },
          { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"url":"https://example.com"}' } },
          { type: "content_block_stop", index: 0 },
          { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 10 } },
          { type: "message_stop" },
        ].map(event => "event: " + event.type + "\n" + sse(event)).join("");
      } else if (model.api === "google-generative-ai") {
        assert.equal(new URL(request.url).pathname, `/v1beta/models/${id}:streamGenerateContent`);
        assert.ok(body.tools.some((tool: any) => tool.googleSearch));
        assert.ok(body.tools.some((tool: any) => tool.functionDeclarations?.some((fn: any) => fn.name === "inspect")));
        output = sse({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "inspect", args: { url: "https://example.com" } } }] }, finishReason: "STOP" }] });
      } else if (model.api === "openai-completions") {
        assert.equal(request.url, model.baseUrl + "/chat/completions");
        assert.equal(request.headers.get("authorization"), "Bearer fake-key");
        assert.ok(body.tools.some((tool: any) => tool.function?.name === "inspect"));
        const search = modelSearch(id, model.baseUrl);
        assert.deepEqual(body.tools.map((tool: any) => tool.type), search ? ["function", search] : ["function"]);
        const delta = { role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "inspect", arguments: '{"url":"https://example.com"}' } }] };
        output = sse({ id: "chat_1", choices: [{ index: 0, delta, finish_reason: "tool_calls" }] }) + "data: [DONE]\n\n";
      } else if (model.api === "openai-responses") {
        assert.equal(request.url, `${model.baseUrl}/responses`);
        assert.equal(body.tools.some((tool: any) => tool.type === modelSearch(id, model.baseUrl)), !!modelSearch(id, model.baseUrl));
        const functions = [...body.tools, ...body.input.flatMap((item: any) => item.type === "additional_tools" ? item.tools : [])];
        assert.ok(functions.some(tool => tool.type === "function" && tool.name === "inspect"));
        const item = { type: "function_call", id: "fc_1", call_id: "call_1", name: "inspect", arguments: '{"url":"https://example.com"}' };
        output = sse({ type: "response.output_item.added", output_index: 0, item: { type: "web_search_call", id: "ws_1", status: "in_progress" } })
          + sse({ type: "response.output_item.done", output_index: 0, item: { type: "web_search_call", id: "ws_1", status: "completed" } })
          + sse({ type: "response.output_item.added", output_index: 1, item })
          + sse({ type: "response.output_item.done", output_index: 1, item })
          + sse({ type: "response.completed", response: { id: "resp_1", status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });

      }
      return new Response(output, { headers: { "content-type": "text/event-stream" } });
    };
    const context = { messages: [{ role: "user" as const, content: "Search and inspect the result", timestamp: Date.now() }], tools: [{ name: "inspect", description: "Inspect a URL", parameters: Type.Object({ url: Type.String() }) }] };
    const result = await modelRuntime.stream(model, context, { maxRetries: 0, onPayload: payload => {
      const updated = addModelSearch(payload, id, model.baseUrl);
      assert.deepEqual(addModelSearch(updated, id, model.baseUrl), updated, "Search declaration must not be duplicated");
      return updated;
    } }).result();
    assert.equal(result.stopReason, "toolUse", result.errorMessage);
    assert.deepEqual(result.content.filter(block => block.type === "toolCall").map(block => block.name), ["inspect"], "Server search must not become a local tool call");
    assert.equal(calls, 1);
  }
} finally {
  globalThis.fetch = originalFetch;
}
console.log("Model search smoke passed");
