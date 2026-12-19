import { useWebuse } from "../context";
import { useI18n } from "../lib/i18n/context";

export default function NotFound() {
  const { href } = useWebuse();
  const { t } = useI18n();
  return (
    <section class="text-center mx-auto text-muted-foreground p-4">
      <h1 class="max-6-xs text-6xl text-foreground font-thin uppercase my-16">{t("Not Found")}</h1>
      <p class="mt-8"> {t("Visit")}{" "}
        <a href="https://solidjs.com" target="_blank" class="text-primary hover:underline">
          solidjs.com
        </a>{" "} {t("to learn how to build Solid apps.")} </p>
      <p class="my-4">
        <a href={href("/")} class="text-primary hover:underline"> {t("Home")} </a>
        {" - "}
        <a href={href("/about")} class="text-primary hover:underline"> {t("About Page")} </a>
      </p>
    </section>
  );
}
