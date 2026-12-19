import { randomUUID } from "node:crypto";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { AssistantQuestion, QuestionAnswer } from "../../../shared/lib/assistant-question";
import { runtime } from "./runtime";
import { store } from "./store";

// A server restart cannot resume an in-memory Pi tool call. Keep the question
// visible in history, but never treat an interrupted wait as permission.
export function cancelInterruptedQuestions(sessionId: number) {
  let cancelled = false;
  for (const message of store.listMessages(sessionId)) {
    const question = message.metadata.question as AssistantQuestion | undefined;
    if (question && !question.answer && !runtime.assistantQuestions.has(question.id)) {
      cancelled = store.answerAssistantQuestion(sessionId, question.id, { status: "cancelled", reason: "The assistant was interrupted. Send a message to continue." }) || cancelled;
    }
  }
  return cancelled;
}

export function createAskUserTool(sessionId: number, changed: () => void, waiting: (value: boolean) => void) {
  return defineTool({
    name: "ask_user", label: "Ask user",
    description: "Ask one focused question and wait for the user's decision. Provide optional choices; free text is always allowed. Use for missing requirements or permission, not routine implementation choices. Never request passwords or API keys. A cancelled question grants no permission. Check workspace_info before offering services; do not invent availability or pricing.",
    parameters: Type.Object({
      question: Type.String({ minLength: 1, maxLength: 2000 }),
      context: Type.Optional(Type.String({ maxLength: 4000 })),
      options: Type.Optional(Type.Array(Type.Object({
        id: Type.String({ minLength: 1, maxLength: 80 }),
        label: Type.String({ minLength: 1, maxLength: 200 }),
        description: Type.Optional(Type.String({ maxLength: 1000 })),
      }, { additionalProperties: false }), { minItems: 1, maxItems: 6 })),
    }, { additionalProperties: false }),
    async execute(toolCallId, args, signal) {
      signal?.throwIfAborted();
      if (!args.question.trim() || args.options?.some(option => !option.id.trim() || !option.label.trim())) throw new Error("Question, option IDs, and labels must not be blank.");
      if (new Set(args.options?.map(option => option.id)).size !== (args.options?.length ?? 0)) throw new Error("Option IDs must be unique.");
      const question: AssistantQuestion = { ...args, id: randomUUID(), toolCallId };
      store.appendMessage(sessionId, "assistant", "", { question });
      waiting(true);
      let abort: (() => void) | undefined;
      try {
        const answer = await new Promise<QuestionAnswer>(resolve => {
          const finish = (answer: QuestionAnswer) => {
            if (!runtime.assistantQuestions.has(question.id)) return;
            store.answerAssistantQuestion(sessionId, question.id, answer);
            runtime.assistantQuestions.delete(question.id);
            resolve(answer);
            changed();
          };
          runtime.assistantQuestions.set(question.id, { sessionId, resolve: finish });
          abort = () => finish({ status: "cancelled", reason: "Assistant stopped." });
          signal?.addEventListener("abort", abort, { once: true });
          if (signal?.aborted) abort();
          else changed();
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(answer) }], details: {} };
      } finally {
        if (abort) signal?.removeEventListener("abort", abort);
        runtime.assistantQuestions.delete(question.id);
        waiting(false);
      }
    },
  });
}
