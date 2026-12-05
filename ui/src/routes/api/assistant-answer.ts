import type { APIEvent } from "@solidjs/start/server";
import type { QuestionAnswer } from "~/lib/assistant-question";
import { body, json } from "~/lib/server/http";
import { runtime } from "~/lib/server/runtime";
import { store } from "~/lib/server/store";

export async function POST(event: APIEvent) {
  const value = await body(event);
  const projectId = Number(value?.projectId), sessionId = Number(value?.sessionId);
  if (!Number.isInteger(projectId) || projectId < 1 || !Number.isInteger(sessionId) || sessionId < 1 || typeof value?.questionId !== "string") return json({ error: "Valid projectId, sessionId, and questionId are required." }, 400);
  if (!store.getSession(sessionId, projectId)) return json({ error: "Thread not found in this project." }, 404);
  const question = store.getAssistantQuestion(sessionId, value.questionId);
  if (!question) return json({ error: "Question not found in this thread." }, 404);
  const pending = runtime.assistantQuestions.get(question.id);
  if (question.answer || !pending || pending.sessionId !== sessionId) return json({ error: "This question is no longer waiting for an answer." }, 409);
  const raw = value.answer;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return json({ error: "An answer is required." }, 400);
  const { status, option, text } = raw as Record<string, unknown>;
  let answer: QuestionAnswer;
  if (status === "cancelled") {
    answer = { status: "cancelled", reason: "User skipped this question." };
  } else if (status === "answered") {
    if (option !== undefined && (typeof option !== "string" || !question.options?.some(item => item.id === option))) return json({ error: "Choose an option from this question." }, 400);
    if (text !== undefined && (typeof text !== "string" || text.length > 8000)) return json({ error: "Answer text must be at most 8,000 characters." }, 400);
    const answerText = typeof text === "string" ? text.trim() : "";
    if (!option && !answerText) return json({ error: "Choose an option or enter an answer." }, 400);
    answer = { status: "answered", ...(typeof option === "string" ? { option } : {}), text: answerText };
  } else return json({ error: "Answer status must be answered or cancelled." }, 400);
  pending.resolve(answer);
  return json({ messages: store.listMessages(sessionId) });
}
