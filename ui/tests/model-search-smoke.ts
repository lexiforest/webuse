import assert from "node:assert/strict";
import { stream as responses } from "@earendil-works/pi-ai/api/openai-responses";
import { stream as google } from "@earendil-works/pi-ai/api/google-generative-ai";
import { stream as anthropic } from "@earendil-works/pi-ai/api/anthropic-messages";
import { Type, type Model, type Api } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { addModelSearch, modelSearch, modelTransport } from "../src/lib/server/model-search";
import { modelVendors } from "../src/lib/model-presets";

assert.equal(modelSearch("provider/GPT-5.4"), "web_search");
for (const name of ["qwen3", "not-gpt-5", "gptish"]) assert.equal(modelSearch(name), undefined);
assert.deepEqual(modelTransport("qwen3", "http://localhost:1234/v1/"), { api: "openai-responses", baseUrl: "http://localhost:1234/v1" });
assert.equal(modelTransport("claude-sonnet-5-5", "https://gateway.invalid/v1").api, "openai-responses");
assert.equal(modelTransport("anthropic/claude-sonnet-5.5", "https://openrouter.ai/api/v1").api, "openai-responses");
const unchanged = { tools: [{ type: "function" }] };
assert.equal(addModelSearch(unchanged, "qwen3"), unchanged);

const originalFetch = globalThis.fetch;
try {
  const custom = ["gpt-5.4", "gemini-3-flash-preview", "deepseek-v4-pro", "qwen3", "gateway/gemini-3-flash-preview"].map(model => ({
    model, baseUrl: model.startsWith("gemini") ? "https://generativelanguage.googleapis.com/v1beta/openai/" : "https://search.invalid/v1",
  }));
  const presets = modelVendors.flatMap(({ baseUrl, models }) => models.map(model => ({ baseUrl, model })));
  for (const { model: id, baseUrl } of [...presets, ...custom]) {
    const transport = modelTransport(id, baseUrl);
    const model: Model<Api> = { ...transport, id, name: id, provider: "webuse", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 2048, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      calls++;
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json();
      const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
      let output = "";
      if (transport.api === "anthropic-messages") {
        const url = new URL(request.url);
        assert.equal(url.origin + url.pathname, "https://api.anthropic.com/v1/messages");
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
      } else if (transport.api === "google-generative-ai") {
        assert.equal(new URL(request.url).pathname, `/v1beta/models/${id}:streamGenerateContent`);
        assert.ok(body.tools.some((tool: any) => tool.googleSearch));
        assert.ok(body.tools.some((tool: any) => tool.functionDeclarations?.some((fn: any) => fn.name === "inspect")));
        output = sse({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "inspect", args: { url: "https://example.com" } } }] }, finishReason: "STOP" }] });
      } else if (transport.api === "openai-responses") {
        assert.equal(request.url, `${baseUrl}/responses`);
        assert.equal(body.tools.some((tool: any) => tool.type === modelSearch(id, transport.baseUrl)), !!modelSearch(id, transport.baseUrl));
        assert.ok(body.tools.some((tool: any) => tool.type === "function" && tool.name === "inspect"));
        const item = { type: "function_call", id: "fc_1", call_id: "call_1", name: "inspect", arguments: '{"url":"https://example.com"}' };
        output = sse({ type: "response.output_item.added", output_index: 0, item: { type: "web_search_call", id: "ws_1", status: "in_progress" } })
          + sse({ type: "response.output_item.done", output_index: 0, item: { type: "web_search_call", id: "ws_1", status: "completed" } })
          + sse({ type: "response.output_item.added", output_index: 1, item })
          + sse({ type: "response.output_item.done", output_index: 1, item })
          + sse({ type: "response.completed", response: { id: "resp_1", status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });

      }
      return new Response(output, { headers: { "content-type": "text/event-stream" } });
    };
    const context = normalizeContext({ messages: [{ role: "user", content: "Search and inspect the result", timestamp: Date.now() }], tools: [{ name: "inspect", description: "Inspect a URL", parameters: Type.Object({ url: Type.String() }) }] });
    const stream = transport.api === "anthropic-messages" ? anthropic : transport.api === "google-generative-ai" ? google : responses;
    const result = await stream(model as never, context, { apiKey: "fake-key", maxRetries: 0, onPayload: payload => {
      const updated = addModelSearch(payload, id, transport.baseUrl);
      assert.deepEqual(addModelSearch(updated, id, transport.baseUrl), updated, "Search declaration must not be duplicated");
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
