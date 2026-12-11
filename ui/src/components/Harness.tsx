import { useI18n } from "~/lib/i18n/context";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { For, Index, Show, createEffect, createMemo, createSignal, createUniqueId, on, onCleanup } from "solid-js";
import { FiArrowUp, FiSquare, FiTool } from "solid-icons/fi";

import { Button } from "~/components/ui/button";
import MarkdownBody from "~/components/MarkdownBody";
import ThinkingLevelButton from "~/components/ThinkingLevelButton";
import { fileMentionAt, fileMentionSuggestions, insertFileMention } from "~/lib/file-mentions";
import type { ThinkingLevel } from "~/lib/thinking";
import type { AssistantQuestion, QuestionAnswer } from "~/lib/assistant-question";
import AssistantQuestionCard from "~/components/AssistantQuestionCard";

marked.setOptions({ async: false, breaks: true, gfm: true });

export type HarnessMessage = {
  role: "user" | "assistant";
  content: string;
  metadata?: {
    question?: AssistantQuestion;
    thinking?: string;
    queued?: boolean;
    cancelled?: boolean;
    changedFiles?: string[];
    toolResults?: ToolActivity[];
    titleError?: string;
    error?: string;
  };
};

export type ToolActivity = { id: string; name: string; status: "running" | "succeeded" | "failed"; preview?: string };

function Activity(props: { tool: ToolActivity }) {
  return <div class="llm-tool-activity">
    <div><FiTool class="llm-tool-icon" size={13} aria-hidden="true" />{props.tool.name}: {props.tool.status}</div>
    <Show when={props.tool.preview}><code>{props.tool.preview}</code></Show>
  </div>;
}

type HarnessProps = {
  messages?: HarnessMessage[];
  value: string;
  pending?: boolean;
  busy?: boolean;
  waiting?: boolean;
  submitting?: boolean;
  loading?: boolean;
  disabled?: boolean;
  placeholder: string;
  emptyTitle: string;
  emptyDescription: string;
  userName?: string;
  assistantName?: string;
  inputLabel?: string;
  pendingText?: string;
  streamedText?: string;
  streamedThinking?: string;
  thinkingLevel?: ThinkingLevel;
  thinkingSaving?: boolean;
  onThinkingLevelChange?: (value: ThinkingLevel) => void;
  tools?: ToolActivity[];
  onCancel?: () => void;
  onAnswer?: (questionId: string, answer: QuestionAnswer) => Promise<void>;
  filePaths?: string[];
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  onChatScroll?: (direction: "up" | "down") => void;
  starter?: { label: string; prompt: string };
};

function renderMarkdown(text: string) {
  if (!text) {
    return "";
  }
  const html = marked.parse(text) as string;
  const purify = DOMPurify as unknown as {
    sanitize?: (input: string, config?: Record<string, unknown>) => string;
  };
  return typeof purify.sanitize === "function"
    ? purify.sanitize(html, { USE_PROFILES: { html: true } })
    : html;
}

export default function Harness(props: HarnessProps) {
  const { t } = useI18n();
  const userName = () => props.userName || t("You");
  const assistantName = () => props.assistantName || t("Assistant");
  let messagesElement!: HTMLDivElement;
  let progressElement: HTMLDivElement | undefined;
  let userMessageCount = 0;
  let scrollFrame: number | undefined;
  let scrollAnchor = 0;
  let scrollDirection: "up" | "down" = "down";
  let directionChangedAt = 0;

  createEffect(() => {
    if (props.loading) { scrollAnchor = 0; scrollDirection = "down"; directionChangedAt = 0; }
  });

  function handleChatScroll(event: Event & { currentTarget: HTMLDivElement; target: Element }) {
    if (event.target !== event.currentTarget || props.loading) return;
    const top = Math.max(0, event.currentTarget.scrollTop);
    const delta = top - scrollAnchor;
    if (Math.abs(delta) < 12) return;
    scrollAnchor = top;
    const direction = delta < 0 ? "up" : "down";
    // Ignore the resize caused by the menu transition itself.
    if (Date.now() - directionChangedAt < 200) return;
    if (direction !== scrollDirection) { scrollDirection = direction; directionChangedAt = Date.now(); }
    props.onChatScroll?.(direction);
  }

  createEffect(() => {
    const count = props.messages?.filter(message => message.role === "user" || message.metadata?.question).length ?? 0;
    if (count > userMessageCount) {
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => {
        messagesElement.scrollTop = messagesElement.scrollHeight;
        scrollAnchor = messagesElement.scrollTop;
        scrollFrame = undefined;
      });
    }
    userMessageCount = count;
  });
  onCleanup(() => {
    if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
  });

  createEffect(on(
    () => [props.pending, props.loading, props.streamedThinking, props.pendingText, props.tools?.map(tool => [tool.name, tool.status, tool.preview])],
    () => {
      if (!props.pending || props.loading) return;
      const frame = requestAnimationFrame(() => {
        if (progressElement?.isConnected) progressElement.scrollTop = progressElement.scrollHeight;
      });
      onCleanup(() => cancelAnimationFrame(frame));
    },
  ));

  let composer!: HTMLTextAreaElement;
  const pickerId = createUniqueId();
  const [caret, setCaret] = createSignal(0);
  const [focused, setFocused] = createSignal(false);
  const [dismissed, setDismissed] = createSignal(false);
  const [optionIndex, setOptionIndex] = createSignal(0);
  const mention = createMemo(() => fileMentionAt(props.value, caret()));
  const suggestions = createMemo(() => fileMentionSuggestions(props.filePaths ?? [], mention()?.query ?? ""));
  const pickerOpen = () => focused() && !dismissed() && !!mention() && suggestions().length > 0 && !props.disabled && !props.loading;
  createEffect(on(() => [mention()?.start, mention()?.query], () => { setOptionIndex(0); setDismissed(false); }));
  const selectedIndex = () => Math.min(optionIndex(), suggestions().length - 1);
  function updateCaret() {
    setCaret(composer.selectionStart === composer.selectionEnd ? composer.selectionStart : -1);
  }
  function chooseFile(path: string) {
    const current = mention();
    if (!current) return;
    const inserted = insertFileMention(props.value, current, path);
    props.onValueChange(inserted.value);
    setDismissed(true);
    composer.focus();
    composer.setSelectionRange(inserted.caret, inserted.caret);
    setCaret(inserted.caret);
  }

  function handleComposerKeyDown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (pickerOpen()) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setOptionIndex((selectedIndex() + (event.key === "ArrowDown" ? 1 : -1) + suggestions().length) % suggestions().length);
        document.getElementById(`${pickerId}-${selectedIndex()}`)?.scrollIntoView({ block: "nearest" });
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
        event.preventDefault();
        chooseFile(suggestions()[selectedIndex()]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(true);
        return;
      }
    }
    if (event.key !== "Enter") {
      return;
    }
    if (event.isComposing || event.shiftKey) {
      return;
    }

    event.preventDefault();
    if (!props.disabled && !props.loading && !props.submitting && !props.thinkingSaving && props.value.trim()) {
      props.onSubmit();
    }
  }

  return (
    <>
      <div ref={messagesElement} class="llm-messages" onScroll={handleChatScroll}>
        <Show
          when={!props.loading}
          fallback={<div class="text-sm text-muted-foreground">{t("Loading messages...")}</div>}
        >
          <Show
            when={props.messages?.length || props.pending}
            fallback={
              <div class="llm-empty">
                <h2>{props.emptyTitle}</h2>
                <p>{props.emptyDescription}</p>
                <Show when={props.starter}>{starter => <Button class="mt-4" type="button" variant="secondary" disabled={props.disabled || props.loading} onClick={() => { props.onValueChange(starter().prompt); composer.focus(); }}> {starter().label}</Button>}</Show>
              </div>
            }
          >
            <Index each={props.messages ?? []}>
              {message => (
                <article class={`llm-message ${message().role}`}>
                  <div class="llm-message-role">
                    {message().role === "user" ? userName() : assistantName()}
                    <Show when={message().metadata?.queued}><span class="ml-2 text-primary">{t("Queued")}</span></Show>
                    <Show when={message().metadata?.cancelled}><span class="ml-2 text-muted-foreground">{t("Cancelled")}</span></Show>
                  </div>
                  <Show when={message().metadata?.toolResults?.length}>
                    <details class="llm-message-meta llm-tool-activities">
                      <summary><FiTool class="llm-tool-icon" size={13} aria-hidden="true" />{t("Tool activity ({{count}})", { count: message().metadata?.toolResults?.length ?? 0 })}</summary>
                      <For each={message().metadata?.toolResults}>{tool => <Activity tool={tool} />}</For>
                    </details>
                  </Show>
                  <Show when={message().metadata?.thinking}>
                    <details class="llm-message-meta">
                      <summary>{t("Thinking")}</summary>
                      <div class="llm-thinking-content whitespace-pre-wrap" role="region" aria-label={t("Thinking")} tabIndex={0}>{message().metadata?.thinking}</div>
                    </details>
                  </Show>
                  <MarkdownBody html={renderMarkdown(message().content)} />
                  <Show when={message().metadata?.question}>{question => <AssistantQuestionCard question={question()} onAnswer={props.onAnswer} />}</Show>
                  <Show when={message().metadata?.titleError}>
                    <div class="llm-message-meta">{message().metadata?.titleError}</div>
                  </Show>
                  <Show when={message().metadata?.changedFiles?.length}>
                    <div class="llm-message-meta llm-changed-files"><span>{t("Changed:")}</span><For each={message().metadata?.changedFiles}>{path => <span class="llm-file-chip">{path}</span>}</For>
                    </div>
                  </Show>
                </article>
              )}
            </Index>
            <Show when={props.waiting}><div class="llm-message-meta" role="status">{t("Waiting for another thread to finish…")}</div></Show>
            <Show when={props.pending}>
              <article class="llm-message assistant pending">
                <div class="llm-message-role">{assistantName()}</div>
                <div ref={progressElement} class="llm-thinking-content" role="region" aria-label={t("Assistant progress")} tabIndex={0}>
                  <div class="llm-message-meta llm-tool-activities" aria-live="polite">
                    <For each={props.tools}>{tool => <Activity tool={tool} />}</For>
                    <Show when={props.pendingText}><div>{props.pendingText}</div></Show>
                  </div>
                  <Show when={props.streamedThinking}>
                    <div class="llm-message-meta">{t("Thinking")}</div>
                    <div class="whitespace-pre-wrap">{props.streamedThinking}</div>
                  </Show>
                  <Show when={!props.messages?.some(message => message.metadata?.question && !message.metadata.question.answer)}><div class="llm-thinking" aria-label={props.pendingText || t("Thinking")}>
                    <span />
                    <span />
                    <span />
                  </div></Show>
                </div>
                <Show when={props.streamedText}>
                  <MarkdownBody html={renderMarkdown(props.streamedText || "")} />
                </Show>
              </article>
            </Show>
          </Show>
        </Show>
      </div>

      <div class="llm-composer">
        <Show when={pickerOpen()}>
          <div class="llm-file-picker" id={pickerId} role="listbox" aria-label={t("Project files")}>
            <For each={suggestions()}>{(path, index) => (
              <button id={`${pickerId}-${index()}`} type="button" role="option" aria-selected={index() === selectedIndex()} tabIndex={-1}
                onMouseDown={event => event.preventDefault()} onClick={() => chooseFile(path)}>{path}</button>
            )}</For>
          </div>
        </Show>
        <textarea
          ref={composer}
          rows={1}
          value={props.value}
          onInput={event => { props.onValueChange(event.currentTarget.value); updateCaret(); }}
          onFocus={() => { setFocused(true); updateCaret(); }}
          onBlur={() => setFocused(false)}
          onSelect={updateCaret}
          onClick={updateCaret}
          onKeyUp={updateCaret}
          role={props.filePaths ? "combobox" : undefined}
          aria-autocomplete={props.filePaths ? "list" : undefined}
          aria-haspopup={props.filePaths ? "listbox" : undefined}
          aria-expanded={props.filePaths ? pickerOpen() : undefined}
          aria-controls={pickerOpen() ? pickerId : undefined}
          aria-activedescendant={pickerOpen() ? `${pickerId}-${selectedIndex()}` : undefined}
          onKeyDown={handleComposerKeyDown}
          placeholder={props.placeholder}
          aria-label={props.inputLabel || t("Message to Harness")}
          disabled={props.disabled || props.loading}
        />
        <div class="llm-composer-toolbar">
          <span class="llm-composer-hint">{props.busy ? t("Messages sent now will run next.") : props.filePaths ? t("@ to reference a file · Enter to send") : t("Enter to send · Shift+Enter for a new line")}</span>
          <div class="llm-composer-actions">
            <Show when={props.onThinkingLevelChange}>
              <ThinkingLevelButton value={props.thinkingLevel ?? "medium"} disabled={props.disabled || props.loading || props.thinkingSaving} onChange={value => props.onThinkingLevelChange?.(value)} />
            </Show>
            <Show when={(props.pending || props.waiting) && props.onCancel}>
              <Button variant="secondary" type="button" onClick={() => props.onCancel?.()} aria-label={t("Stop this thread and cancel its queued messages")} title={t("Stop this thread and cancel its queued messages")}><FiSquare size={12} aria-hidden="true" />{t("Stop")}</Button>
            </Show>
            <Button
              class="llm-send-button h-auto border-0 py-2 text-sm"
              aria-label={t("Send message")}
              disabled={props.disabled || !props.value.trim() || props.submitting || props.thinkingSaving || props.loading}
              type="button"
              onClick={props.onSubmit}
            >
              <FiArrowUp size={17} stroke-width={2.5} aria-hidden="true" />
              {props.submitting ? t("Sending…") : t("Send")}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
