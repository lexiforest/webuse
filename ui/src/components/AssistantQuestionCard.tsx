import { For, Show, createSignal, createUniqueId } from "solid-js";
import type { AssistantQuestion, QuestionAnswer } from "~/lib/assistant-question";
import { Button } from "~/components/ui/button";

export default function AssistantQuestionCard(props: {
  question: AssistantQuestion;
  onAnswer?: (questionId: string, answer: QuestionAnswer) => Promise<void>;
}) {
  const name = createUniqueId();
  const [option, setOption] = createSignal<string>();
  const [text, setText] = createSignal("");
  const [submitting, setSubmitting] = createSignal(false);
  const [error, setError] = createSignal("");
  const submit = async (answer: QuestionAnswer) => {
    if (!props.onAnswer || submitting()) return;
    setSubmitting(true); setError("");
    try { await props.onAnswer(props.question.id, answer); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setSubmitting(false); }
  };
  const answeredText = () => {
    const answer = props.question.answer;
    if (!answer) return "";
    if (answer.status === "cancelled") return `Cancelled. ${answer.reason ?? ""}`;
    const label = props.question.options?.find(option => option.id === answer.option)?.label;
    return [label, answer.text].filter(Boolean).join(" — ");
  };
  return <div class="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
    <Show when={!props.question.answer} fallback={<>
      <p class="font-medium">{props.question.question}</p>
      <Show when={props.question.context}><p class="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{props.question.context}</p></Show>
      <p class="mt-2 whitespace-pre-wrap text-sm">{answeredText()}</p>
    </>}>
      <fieldset disabled={submitting() || !props.onAnswer} onKeyDown={event => {
        // Harness is inside the project settings form. Enter on a radio must
        // not submit that outer form; textarea Enter still inserts a newline.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}>
        <legend class="font-medium">{props.question.question}</legend>
        <Show when={props.question.context}><p class="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{props.question.context}</p></Show>
        <div class="mt-3 space-y-2">
          <For each={props.question.options}>{choice => <label class="flex cursor-pointer gap-2 rounded border border-border p-2 text-sm">
            <input type="radio" name={name} value={choice.id} checked={option() === choice.id} onChange={() => setOption(choice.id)} class="mt-1" />
            <span><span class="font-medium">{choice.label}</span><Show when={choice.description}><span class="mt-1 block text-muted-foreground">{choice.description}</span></Show></span>
          </label>}</For>
        </div>
        <label class="mt-3 block text-sm" for={`${name}-answer`}>{props.question.options?.length ? "Your own answer or additional details" : "Your answer"}</label>
        <textarea id={`${name}-answer`} class="mt-1 w-full rounded border border-border bg-background p-2 text-sm" rows={3} maxLength={8000} value={text()} onInput={event => setText(event.currentTarget.value)} />
        <Show when={option()}><button type="button" class="text-xs underline" onClick={() => setOption(undefined)}>Clear selection</button></Show>
        <div class="mt-3 flex gap-2">
          <Button type="button" size="sm" disabled={!option() && !text().trim()} onClick={() => void submit({ status: "answered", option: option(), text: text() })}>{submitting() ? "Sending…" : "Submit answer"}</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void submit({ status: "cancelled" })}>Skip question</Button>
        </div>
      </fieldset>
      <Show when={error()}><p class="mt-2 text-sm text-amber-500" role="alert">{error()}</p></Show>
    </Show>
  </div>;
}
