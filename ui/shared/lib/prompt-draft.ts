import { createSignal } from "solid-js";

// Keep unsent prompts in this browser tab only, across route changes.
export function createPromptDraft(drafts: Map<string, string>, thread: () => string) {
  const [value, setValue] = createSignal(() => drafts.get(thread()) ?? "");
  const edit = (text: string) => {
    if (text) drafts.set(thread(), text);
    else drafts.delete(thread());
    setValue(text);
  };
  return [value, edit] as const;
}
