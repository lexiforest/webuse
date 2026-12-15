import { FiGlobe } from "solid-icons/fi";
import { buttonVariants } from "~/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "~/components/ui/select";
import { useI18n } from "~/lib/i18n/context";
import { localeNames, locales } from "~/lib/i18n/locales";

export default function LanguageSelect() {
  const { locale, setLocale, t } = useI18n();
  return <Select options={[...locales]} value={locale()} placement="bottom-end"
    optionTextValue={value => localeNames[value]} onChange={value => value && setLocale(value)}
    itemComponent={item => <SelectItem item={item.item}>{localeNames[item.item.rawValue]}</SelectItem>}>
    <SelectTrigger iconOnly aria-label={t("Language")} title={`${t("Language")}: ${localeNames[locale()]}`}
      class={buttonVariants({ variant: "secondary", size: "icon" })}>
      <FiGlobe size={16} aria-hidden="true" />
    </SelectTrigger>
    <SelectContent />
  </Select>;
}
