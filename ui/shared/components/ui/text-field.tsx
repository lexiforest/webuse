// Adapted from stefan-karger/solid-ui. See public/THIRD_PARTY_NOTICES.md.
import { createContext, useContext, type ParentProps } from "solid-js";
import type { ComponentProps } from "@solidjs/web";
import { Field, FieldLabel } from "@ui-sdk/solid/field";
import { Input } from "@ui-sdk/solid/input";
import { Textarea } from "@ui-sdk/solid/textarea";
import { cn } from "../../lib/utils";

type FieldProps = ParentProps<{
  class?: string;
  value?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
}>;
const FieldState = createContext<FieldProps>();

export function TextField(props: FieldProps) {
  return <FieldState value={props}>
    <Field class={cn("flex min-w-0 flex-col gap-1.5", props.class)} disabled={props.disabled}>
      {props.children}
    </Field>
  </FieldState>;
}

export function TextFieldInput(props: ComponentProps<typeof Input>) {
  const field = useContext(FieldState);
  return <Input type="text" value={field.value} onValueChange={field.onChange} required={field.required}
    {...props} class={cn("webuse-field", props.class)} />;
}

export function TextFieldTextArea(props: ComponentProps<typeof Textarea>) {
  const field = useContext(FieldState);
  return <Textarea value={field.value} onValueChange={field.onChange} required={field.required}
    {...props} class={cn("webuse-field h-auto resize-y", props.class)} />;
}

export function MarkdownTextArea(props: ComponentProps<typeof Textarea>) {
  return <TextFieldTextArea {...props} class={cn("min-h-40 max-w-2xl font-mono", props.class)} />;
}

export function TextFieldLabel(props: ComponentProps<typeof FieldLabel>) {
  return <FieldLabel {...props} class={cn("text-sm font-medium text-muted-foreground data-[invalid]:text-destructive", props.class)} />;
}
