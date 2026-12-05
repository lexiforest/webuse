import assert from "node:assert/strict";
import { stream as responses } from "@earendil-works/pi-ai/api/openai-responses";
import { stream as google } from "@earendil-works/pi-ai/api/google-generative-ai";
import { Type, type Model, type Api } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { addModelSearch, modelSearch, modelTransport } from "../src/lib/server/model-search";

assert.equal(modelSearch("vendor/GPT-5.4"), "web_search");
for (const name of ["qwen3", "not-gpt-5", "gptish"]) assert.equal(modelSearch(name), undefined);
assert.deepEqual(modelTransport("qwen3", "http://localhost:1234/v1/"), { api: "openai-responses", baseUrl: "http://localhost:1234/v1" });
const unchanged = { tools: [{ type: "function" }] };
assert.equal(addModelSearch(unchanged, "qwen3"), unchanged);

const originalFetch = globalThis.fetch;
try {
  for (const id of ["gpt-5.4", "grok-4.7", "gemini-3-flash-preview", "deepseek-flash", "deepseek-v4-pro", "qwen3", "gateway/gemini-3-flash-preview"]) {
    const transport = modelTransport(id, id.startsWith("gemini") ? "https://generativelanguage.googleapis.com/v1beta/openai/" : "https://search.invalid/v1");
    const model: Model<Api> = { ...transport, id, name: id, provider: "webuse", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 2048, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      calls++;
      const request = input instanceof Request ? input : new Request(input, init);
      const body = await request.json();
      const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
      let output = "";
      if (transport.api === "google-generative-ai") {
        assert.match(request.url, /\/v1beta\/models\/gemini-3-flash-preview:streamGenerateContent/);
        assert.ok(body.tools.some((tool: any) => tool.googleSearch));
        assert.ok(body.tools.some((tool: any) => tool.functionDeclarations?.some((fn: any) => fn.name === "inspect")));
        output = sse({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "inspect", args: { url: "https://example.com" } } }] }, finishReason: "STOP" }] });
      } else if (transport.api === "openai-responses") {
        assert.equal(request.url, "https://search.invalid/v1/responses");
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
    const stream = transport.api === "google-generative-ai" ? google : responses;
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
