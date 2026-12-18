import { useI18n } from "~/lib/i18n/context";
import { For, Show, createSignal, createUniqueId } from "solid-js";
import type { AssistantQuestion, QuestionAnswer } from "~/lib/assistant-question";
import { Button } from "~/components/ui/button";
import { TextField, TextFieldLabel, TextFieldTextArea } from "~/components/ui/text-field";

export default function AssistantQuestionCard(props: {
  question: AssistantQuestion;
  onAnswer?: (questionId: string, answer: QuestionAnswer) => Promise<void>;
}) {
  const { t } = useI18n();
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
  return <div class="rounded-lg border border-border bg-card p-3">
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
        <TextField class="mt-3" value={text()} onChange={setText}>
          <TextFieldLabel>{props.question.options?.length ? t("Your own answer or additional details") : t("Your answer")}</TextFieldLabel>
          <TextFieldTextArea id={`${name}-answer`} rows={3} maxlength={8000} />
        </TextField>
        <Show when={option()}><Button variant="secondary" type="button" onClick={() => setOption(undefined)}>{t("Clear selection")}</Button></Show>
        <div class="mt-3 flex gap-2">
          <Button type="button" disabled={!option() && !text().trim()} onClick={() => void submit({ status: "answered", option: option(), text: text() })}>{submitting() ? t("Sending…") : t("Submit answer")}</Button>
          <Button type="button" variant="secondary" onClick={() => void submit({ status: "cancelled" })}>{t("Skip question")}</Button>
        </div>
      </fieldset>
      <Show when={error()}><p class="mt-2 text-sm text-warning" role="alert">{error()}</p></Show>
    </Show>
  </div>;
}
