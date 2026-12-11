import { useI18n } from "~/lib/i18n/context";
import { buttonVariants } from "~/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import { thinkingLevels, type ThinkingLevel } from "~/lib/thinking";

const labels: Record<ThinkingLevel, string> = { off: "Off", low: "Low", medium: "Medium", high: "High" };

export default function ThinkingLevelButton(props: { value: ThinkingLevel; disabled?: boolean; onChange: (value: ThinkingLevel) => void }) {
  const { t, label } = useI18n();
  return <Select
    options={[...thinkingLevels]}
    value={props.value}
    disabled={props.disabled}
    onChange={value => value && props.onChange(value)}
    placement="top-end"
    itemComponent={item => <SelectItem item={item.item}>{label(labels[item.item.rawValue])}</SelectItem>}
  >
    <SelectTrigger aria-label={t("Thinking level")} title={t("Thinking level for this conversation. Changes apply to the next turn; model support varies.")} class={`${buttonVariants({ variant: "secondary" })} w-auto`}>
      <SelectValue<ThinkingLevel>>{state => <>{t("Thinking ·")} {label(labels[state.selectedOption()])}</>}</SelectValue>
    </SelectTrigger>
    <SelectContent />
  </Select>;
}
