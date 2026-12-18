import { FiGlobe } from "solid-icons/fi";
import { buttonVariants } from "~/components/ui/button";
import { SelectField } from "~/components/ui/select";
import { useI18n } from "~/lib/i18n/context";
import { localeNames, locales } from "~/lib/i18n/locales";

export default function LanguageSelect() {
  const { locale, setLocale, t } = useI18n();
  return <SelectField label={t("Language")} labelClass="sr-only" iconOnly value={locale()}
    options={locales.map(value => ({ value, label: localeNames[value] }))} onChange={setLocale}
    title={t("Language") + ": " + localeNames[locale()]}
    triggerClass={buttonVariants({ variant: "secondary", size: "icon" })}>
    <FiGlobe size={16} aria-hidden="true" />
  </SelectField>;
}
