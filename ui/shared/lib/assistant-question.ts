export type QuestionInput = {
  question: string;
  context?: string;
  options?: { id: string; label: string; description?: string }[];
};

export type QuestionAnswer =
  | { status: "answered"; option?: string; text: string }
  | { status: "cancelled"; reason?: string };

export type AssistantQuestion = QuestionInput & {
  id: string;
  toolCallId: string;
  answer?: QuestionAnswer;
};
