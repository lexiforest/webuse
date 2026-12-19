import assert from "node:assert/strict";
import { createRoot, createSignal, flush } from "solid-js";
import { createPromptDraft } from "../shared/lib/prompt-draft";

const drafts = new Map<string, string>();
function mount() {
  return createRoot(dispose => {
    const [thread, select] = createSignal("project:1:1");
    const [value, edit] = createPromptDraft(drafts, thread);
    return { dispose, select, value, edit };
  });
}

const draft = "  Check @spiders/books.py\n价格  ";
const first = mount();
first.edit(draft);
first.select("project:1:2");
flush();
assert.equal(first.value(), "");
first.edit("second thread");
first.select("home:1");
flush();
assert.equal(first.value(), "");
first.select("project:1:1");
flush();
assert.equal(first.value(), draft);
first.dispose();

const restored = mount();
assert.equal(restored.value(), draft, "Switching views preserves the exact prompt");
restored.edit("");
restored.select("project:1:2");
flush();
assert.equal(restored.value(), "second thread");
restored.select("project:1:1");
flush();
assert.equal(restored.value(), "", "Cleared prompts stay cleared");
restored.dispose();
console.log("Prompt drafts passed: view changes, thread isolation, and clearing.");
