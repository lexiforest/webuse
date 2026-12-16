import { createEffect, createSignal, on, onCleanup } from "solid-js";

// Keep unsent prompts in this browser tab only, across route changes.
const drafts = new Map<string, string>();

export function createPromptDraft(thread: () => string) {
  const [value, setValue] = createSignal("");
  createEffect(on(thread, key => {
    setValue(drafts.get(key) ?? "");
    drafts.delete(key);
    onCleanup(() => {
      if (value()) drafts.set(key, value());
    });
  }));
  return [value, setValue] as const;
}
