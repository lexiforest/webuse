import { useNavigate } from "@solidjs/router";
import { Show, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { projectNameError } from "~/lib/project-name";

export default function NewProject() {
  const navigate = useNavigate();
  const [value, setValue] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [error, setError] = createSignal<string>();

  async function submit() {
    const input = value().trim();
    if (!input || creating()) return;
    const invalid = projectNameError(input);
    if (invalid) { setError(invalid); return; }
    setCreating(true); setError(undefined);
    try {
      const response = await fetch("/api/projects", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: input, target: "", files: [{ path: "webuse.yaml", content: `name: ${JSON.stringify(input)}\nspiders: {}\n` }],
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.project || !data.session) throw new Error(data.error || "Could not create project.");
      window.dispatchEvent(new Event("webuse:projects-changed"));
      navigate(`/projects/${data.project.id}/threads/${data.session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create project.");
      setCreating(false);
    }
  }

  return <>
    <div class="grid min-h-full flex-1 place-items-center px-3 py-10">
      <section class="w-full max-w-md">
        <h1 class="mb-6 text-2xl font-semibold tracking-tight">New project</h1>
        <form class="grid gap-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <TextField value={value()} disabled={creating()} onChange={setValue}>
            <TextFieldLabel>Project name</TextFieldLabel>
            <TextFieldInput placeholder="my-crawler" maxLength={120} required />
            <p class="text-xs text-gray-400">Creates a folder with this name inside your projects directory.</p>
          </TextField>
          <Show when={error()}><div role="alert" class="text-sm text-red-200">{error()}</div></Show>
          <div class="flex justify-end"><Button disabled={creating() || !value().trim()} type="submit">{creating() ? "Creating…" : "Create project"}</Button></div>
        </form>
      </section>
    </div>
  </>;
}
