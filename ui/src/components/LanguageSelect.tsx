import { For } from "solid-js";
import { FiGlobe } from "solid-icons/fi";
import { buttonVariants } from "~/components/ui/button";
import { useI18n } from "~/lib/i18n/context";
import { isLocale, localeNames, locales } from "~/lib/i18n/locales";

export default function LanguageSelect() {
  const { locale, setLocale, t } = useI18n();
  return <label class={`${buttonVariants({ variant: "secondary", size: "icon" })} relative focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2`}>
    <FiGlobe size={16} aria-hidden="true" />
    <select aria-label={t("Language")} title={`${t("Language")}: ${localeNames[locale()]}`} value={locale()}
      class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      onChange={event => { const value = event.currentTarget.value; if (isLocale(value)) setLocale(value); }}>
      <For each={locales}>{value => <option value={value} selected={locale() === value}>{localeNames[value]}</option>}</For>
    </select>
  </label>;
}
