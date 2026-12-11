import { useI18n } from "~/lib/i18n/context";
import { A, useNavigate } from "@solidjs/router";
import { Show, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { projectNameError } from "~/lib/project-name";

export default function NewProject() {
  const { t } = useI18n();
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
          name: input, files: [{ path: "webuse.yaml", content: `name: ${JSON.stringify(input)}\nspiders: {}\n` }],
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
        <h1 class="mb-6 text-2xl font-semibold tracking-tight">{t("New project")}</h1>
        <A href="/projects/convert" class="mb-6 block rounded-lg border border-border bg-card p-4 hover:border-primary">
          <span class="block font-medium text-primary">{t("Convert a Scrapy project →")}</span>
          <span class="mt-1 block text-sm text-muted-foreground">{t("Bring your existing code. The agent converts spiders, settings, and pipelines into a Webuse project.")}</span>
        </A>
        <h2 class="mb-4 text-sm font-medium text-foreground">{t("Or create a new crawler")}</h2>
        <form class="grid gap-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <TextField value={value()} disabled={creating()} onChange={setValue}>
            <TextFieldLabel>{t("Project name")}</TextFieldLabel>
            <TextFieldInput placeholder={t("My Crawler")} maxLength={120} required />
            <p class="text-xs text-muted-foreground">{t("Creates a snake_case folder, such as my_crawler. Renaming the project later keeps its folder.")}</p>
          </TextField>
          <Show when={error()}><div role="alert" class="text-sm text-destructive">{error()}</div></Show>
          <div class="flex justify-end"><Button disabled={creating() || !value().trim()} type="submit">{creating() ? t("Creating…") : t("Create project")}</Button></div>
        </form>
      </section>
    </div>
  </>;
}
