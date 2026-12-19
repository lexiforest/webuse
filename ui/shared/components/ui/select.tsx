// Adapted from stefan-karger/solid-ui. See public/THIRD_PARTY_NOTICES.md.
import { For, Show, type ParentProps } from "solid-js";
import {
  Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText,
  SelectLabel, SelectTrigger, SelectValue,
} from "@ui-sdk/solid/select";
import { FiCheck, FiChevronsDown } from "solid-icons/fi";
import { cn } from "../../lib/utils";

type SelectProps<T> = ParentProps<{
  label: string;
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  placeholder?: string;
  title?: string;
  class?: string;
  labelClass?: string;
  triggerClass?: string;
  iconOnly?: boolean;
  side?: "top" | "bottom";
}>;

export function SelectField<T extends string | number>(props: SelectProps<T>) {
  let field!: HTMLDivElement;
  return (
    <div ref={field} class={cn("flex min-w-0 flex-col gap-1.5", props.class)}>
      <Select<T> items={props.options} value={props.value} disabled={props.disabled}
        placeholder={props.placeholder} onValueChange={value => { if (value !== null) props.onChange(value); }}>
        <SelectLabel class={cn("text-sm font-medium text-muted-foreground", props.labelClass)}>{props.label}</SelectLabel>
        <SelectTrigger title={props.title}
          class={cn("webuse-field flex cursor-pointer items-center justify-between gap-2 [&>span]:truncate", props.triggerClass)}>
          {props.children ?? <SelectValue />}
          <Show when={!props.iconOnly}><FiChevronsDown size={14} aria-hidden="true" /></Show>
        </SelectTrigger>
        <SelectContent container={field?.closest(".webuse-ui")} side={props.side} align={props.children ? "end" : "start"}
          class="z-50 max-h-64 min-w-32 max-w-[90vw] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <For each={props.options}>{option => (
            <SelectItem value={option.value}
              class="relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pr-8 pl-2 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground">
              <SelectItemText class="wrap-anywhere">{option.label}</SelectItemText>
              <SelectItemIndicator class="absolute right-2"><FiCheck size={16} aria-hidden="true" /></SelectItemIndicator>
            </SelectItem>
          )}</For>
        </SelectContent>
      </Select>
    </div>
  );
}
