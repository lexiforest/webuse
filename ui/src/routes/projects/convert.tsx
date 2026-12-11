import { useI18n } from "~/lib/i18n/context";
import { A, useNavigate } from "@solidjs/router";
import { For, Show, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { projectNameError } from "~/lib/project-name";
import { conversionPrompt, type ConversionBehavior } from "~/lib/scrapy-conversion";

type Preview = { sourceDirectory: string; destination: string; revision: string; fileCount: number; bytes: number; files: string[]; excluded: string[]; hasScrapyConfig: boolean };

export default function ConvertProject() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [source, setSource] = createSignal("");
  const [name, setName] = createSignal("");
  const [behavior, setBehavior] = createSignal<ConversionBehavior>();
  const [preview, setPreview] = createSignal<Preview>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();

  async function submit(action: "preview" | "convert") {
    if (busy()) return;
    const invalid = projectNameError(name().trim());
    if (invalid) { setError(invalid); return; }
    if (action === "convert" && (!preview() || !behavior())) return;
    setBusy(true); setError(undefined);
    try {
      const response = await fetch("/api/project-conversion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, sourceDirectory: source().trim(), name: name().trim(), behavior: behavior(), revision: preview()?.revision }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not prepare conversion.");
      if (action === "preview") setPreview(data);
      else {
        window.dispatchEvent(new Event("webuse:projects-changed"));
        navigate(`/projects/${data.project.id}/threads/${data.session.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not prepare conversion.");
      if (action === "convert") setPreview(undefined);
    } finally { setBusy(false); }
  }

  return <div class="mx-auto w-full max-w-2xl px-3 py-10">
    <A href="/projects/create" class="text-sm text-muted-foreground hover:text-foreground">{t("← New project")}</A>
    <h1 class="mb-2 mt-4 text-2xl font-semibold tracking-tight">{t("Convert a Scrapy project")}</h1>
    <p class="mb-6 text-sm text-muted-foreground">{t("Bring your existing code. The agent converts spiders, settings, and pipelines into a Webuse project. A full crawl is not required.")}</p>
    <form class="grid gap-5" onSubmit={event => { event.preventDefault(); void submit("preview"); }}>
      <TextField value={source()} disabled={busy()} onChange={value => { setSource(value); setPreview(undefined); }}>
        <TextFieldLabel>{t("Scrapy project directory")}</TextFieldLabel>
        <TextFieldInput placeholder="~/projects/my-scrapy-project" required />
        <p class="text-xs text-muted-foreground">{t("Enter the local folder path on the computer running Webuse, usually the folder containing scrapy.cfg.")}</p>
      </TextField>
      <TextField value={name()} disabled={busy()} onChange={value => { setName(value); setPreview(undefined); }}>
        <TextFieldLabel>{t("New Webuse project name")}</TextFieldLabel>
        <TextFieldInput placeholder={t("My Converted Crawler")} maxLength={120} required />
        <p class="text-xs text-muted-foreground">{t("Copies source files into a snake_case folder derived from this name. Your original directory stays unchanged.")}</p>
      </TextField>
      <fieldset disabled={busy()} class="grid gap-3">
        <legend class="mb-2 text-sm font-medium">{t("How should behavior be handled?")}</legend>
        <label class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
          <input class="mt-1 accent-primary" type="radio" name="behavior" value="preserve" checked={behavior() === "preserve"} onChange={() => setBehavior("preserve")} required />
          <span class="text-sm">{t("Preserve existing behavior")}<span class="mt-1 block text-xs text-muted-foreground">{t("Keep crawl and output behavior; report anything that cannot be preserved.")}</span></span>
        </label>
        <label class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
          <input class="mt-1 accent-primary" type="radio" name="behavior" value="adapt" checked={behavior() === "adapt"} onChange={() => setBehavior("adapt")} required />
          <span class="text-sm">{t("Allow adaptations")}<span class="mt-1 block text-xs text-muted-foreground">{t("Use Webuse conventions while keeping the crawler's purpose and output contract. Explain behavior changes.")}</span></span>
        </label>
      </fieldset>
      <Show when={error()}><p role="alert" class="text-sm text-destructive">{error()}</p></Show>
      <Show when={!preview()}>
        <div class="flex justify-end"><Button type="submit" disabled={busy() || !source().trim() || !name().trim() || !behavior()}>{busy() ? t("Reviewing…") : t("Review conversion")}</Button></div>
      </Show>
      <Show when={preview()}>{value => <section class="grid gap-4 rounded-lg border border-border bg-background p-4" aria-label={t("Conversion review")}>
        <dl class="grid gap-2 text-sm">
          <div><dt class="text-muted-foreground">{t("Source")}</dt><dd class="break-all font-mono text-xs">{value().sourceDirectory}</dd></div>
          <div><dt class="text-muted-foreground">{t("Destination")}</dt><dd class="break-all font-mono text-xs">{value().destination}</dd></div>
        </dl>
        <p class="text-sm">{value().fileCount} {t("files ·")} {(value().bytes / 1024).toFixed(1)} KB</p>
        <Show when={!value().hasScrapyConfig}><p class="text-xs text-warning">{t("No scrapy.cfg found. Standalone spiders can also be converted; check the source files below.")}</p></Show>
        <details class="text-sm"><summary class="cursor-pointer">{t("Files to copy")}</summary><ul class="mt-2 max-h-48 overflow-auto font-mono text-xs"><For each={value().files}>{file => <li>{file}</li>}</For></ul></details>
        <Show when={value().excluded.length}><details class="text-sm"><summary class="cursor-pointer">{t("Excluded folders and files (")}{value().excluded.length})</summary><ul class="mt-2 max-h-32 overflow-auto font-mono text-xs"><For each={value().excluded}>{file => <li>{file}</li>}</For></ul></details></Show>
        <p class="text-xs text-muted-foreground">{t("Git history, installed environments, caches, Webuse/Scrapy runtime folders, and .env secrets are excluded. Configure required credentials separately.")}</p>
        <details class="text-sm"><summary class="cursor-pointer">{t("Conversion request")}</summary><p class="mt-2 whitespace-pre-wrap text-xs text-foreground">{behavior() ? conversionPrompt(behavior()!) : t("Choose how behavior should be handled.")}</p></details>
        <p class="text-xs text-muted-foreground">{t("Starts a Harness conversation with your configured model. Review its code changes and validation results there.")}</p>
        <div class="flex justify-end"><Button type="button" disabled={busy() || !behavior()} onClick={() => void submit("convert")}>{busy() ? t("Preparing project…") : t("Convert with agent")}</Button></div>
      </section>}</Show>
    </form>
  </div>;
}
