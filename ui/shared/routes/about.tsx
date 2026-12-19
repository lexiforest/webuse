import { useI18n } from "../lib/i18n/context";
export default function About() {
  const { t } = useI18n();
  return (
    <main class="min-h-screen bg-card px-5 py-8 text-foreground">
      <section class="mx-auto max-w-3xl rounded border border-border bg-card p-5">
        <h1 class="text-2xl font-semibold">{t("GUI")}</h1>
        <div class="mt-4 space-y-4 text-sm leading-6 text-muted-foreground">
          <p>{t("The builder generates YAML or TOML task files for `webuse fetch` and `webuse crawl`.")}</p>
          <p>{t("Run locally from the `ui/` directory:")}</p>
          <pre class="rounded bg-background p-3 text-foreground">npm install{"\n"}npm run dev</pre>
          <p>{t("Open the local URL printed by Vite, then use the preview command with the generated config file.")}</p>
        </div>
      </section>
    </main>
  );
}
