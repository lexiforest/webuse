/** Emit real Responses SSE events from concise text/reasoning/function fixtures. */
export function responseChunks() {
  const items: any[] = [];
  let text: any, reasoning: any;
  const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
  return (delta: any, finish: string | null = null, usage?: any) => {
    let output = "";
    const add = (item: any) => {
      items.push(item);
      output += event({ type: "response.output_item.added", output_index: items.length - 1, item });
      return item;
    };
    if (delta.reasoning_content) {
      reasoning ??= add({ type: "reasoning", id: "rs_test", summary: [] });
      reasoning.summary.push({ type: "summary_text", text: delta.reasoning_content });
      output += event({ type: "response.reasoning_summary_text.delta", output_index: items.indexOf(reasoning), delta: delta.reasoning_content });
    }
    if (delta.content) {
      text ??= add({ type: "message", id: "msg_test", role: "assistant", content: [] });
      text.content.push({ type: "output_text", text: delta.content, annotations: [] });
      output += event({ type: "response.output_text.delta", output_index: items.indexOf(text), delta: delta.content });
    }
    for (const call of delta.tool_calls ?? []) {
      add({ type: "function_call", id: `fc_${call.id}`, call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    }
    if (finish) {
      for (const [output_index, item] of items.entries()) output += event({ type: "response.output_item.done", output_index, item });
      const status = finish === "length" ? "incomplete" : "completed";
      output += event({ type: `response.${status}`, response: {
        id: "resp_test", status, output: items,
        ...(status === "incomplete" ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
        ...(usage ? { usage: { input_tokens: usage.prompt_tokens, output_tokens: usage.completion_tokens, total_tokens: usage.total_tokens } } : {}),
      } });
    }
    return output;
  };
}

export function encodedResponseChunks() {
  const chunk = responseChunks();
  return (delta: unknown, finish: string | null = null) => new TextEncoder().encode(chunk(delta, finish));
}
