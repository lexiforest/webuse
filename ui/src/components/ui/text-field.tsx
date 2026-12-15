// Adapted from stefan-karger/solid-ui. See public/THIRD_PARTY_NOTICES.md.
import type { ValidComponent } from "solid-js";
import { splitProps } from "solid-js";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import * as Primitive from "@kobalte/core/text-field";
import { cn } from "~/lib/utils";

function TextField<T extends ValidComponent = "div">(
  props: PolymorphicProps<T, Primitive.TextFieldRootProps<T> & { class?: string }>,
) {
  const [local, others] = splitProps(props as Primitive.TextFieldRootProps & { class?: string }, [
    "class",
  ]);
  return <Primitive.Root class={cn("flex min-w-0 flex-col gap-1.5", local.class)} {...others} />;
}
function TextFieldInput<T extends ValidComponent = "input">(
  props: PolymorphicProps<
    T,
    Primitive.TextFieldInputProps<T> & {
      class?: string;
      type?: "text" | "email" | "password" | "month" | "number";
    }
  >,
) {
  const [local, others] = splitProps(
    props as Primitive.TextFieldInputProps & {
      class?: string;
      type?: "text" | "email" | "password" | "month" | "number";
    },
    ["class", "type"],
  );
  return (
    <Primitive.Input
      type={local.type ?? "text"}
      class={cn("webuse-field", local.class)}
      {...others}
    />
  );
}
type TextAreaProps = PolymorphicProps<"textarea", Primitive.TextFieldTextAreaProps<"textarea"> & { class?: string }>;

function TextFieldTextArea(props: TextAreaProps) {
  const [local, others] = splitProps(props, ["class"]);
  return <Primitive.TextArea class={cn("webuse-field h-auto resize-y", local.class)} {...others} />;
}
function MarkdownTextArea(props: TextAreaProps) {
  const [local, others] = splitProps(props, ["class"]);
  return <TextFieldTextArea class={cn("min-h-40 max-w-2xl font-mono", local.class)} {...others} />;
}
function TextFieldLabel<T extends ValidComponent = "label">(
  props: PolymorphicProps<T, Primitive.TextFieldLabelProps<T> & { class?: string }>,
) {
  const [local, others] = splitProps(props as Primitive.TextFieldLabelProps & { class?: string }, [
    "class",
  ]);
  return (
    <Primitive.Label
      class={cn("text-sm font-medium text-muted-foreground data-[invalid]:text-destructive", local.class)}
      {...others}
    />
  );
}
export { TextField, TextFieldInput, TextFieldLabel, TextFieldTextArea, MarkdownTextArea };
