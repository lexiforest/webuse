import { useI18n } from "~/lib/i18n/context";
import { buttonVariants } from "~/components/ui/button";
import { SelectField } from "~/components/ui/select";
import { thinkingLevels, type ThinkingLevel } from "~/lib/thinking";

const labels: Record<ThinkingLevel, string> = { off: "Off", low: "Low", medium: "Medium", high: "High" };

export default function ThinkingLevelButton(props: { value: ThinkingLevel; disabled?: boolean; onChange: (value: ThinkingLevel) => void }) {
  const { t, label } = useI18n();
  return <SelectField label={t("Thinking level")} labelClass="sr-only" value={props.value}
    options={thinkingLevels.map(value => ({ value, label: label(labels[value]) }))}
    onChange={props.onChange} disabled={props.disabled} side="top"
    title={t("Thinking level for this conversation. Changes apply to the next turn; model support varies.")}
    triggerClass={buttonVariants({ variant: "secondary" }) + " w-auto"}>
    {t("Thinking ·")} {label(labels[props.value])}
  </SelectField>;
}
