import { useI18n } from "~/lib/i18n/context";
import { A } from "@solidjs/router";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <section class="text-center mx-auto text-muted-foreground p-4">
      <h1 class="max-6-xs text-6xl text-foreground font-thin uppercase my-16">{t("Not Found")}</h1>
      <p class="mt-8"> {t("Visit")}{" "}
        <a href="https://solidjs.com" target="_blank" class="text-primary hover:underline">
          solidjs.com
        </a>{" "} {t("to learn how to build Solid apps.")} </p>
      <p class="my-4">
        <A href="/" class="text-primary hover:underline"> {t("Home")} </A>
        {" - "}
        <A href="/about" class="text-primary hover:underline"> {t("About Page")} </A>
      </p>
    </section>
  );
}
