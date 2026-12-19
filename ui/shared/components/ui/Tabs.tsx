// Adapted from stefan-karger/solid-ui. See public/THIRD_PARTY_NOTICES.md.
import type { ComponentProps } from "@solidjs/web";
import * as Primitive from "@ui-sdk/solid/tabs";
import { omit } from "solid-js";
import { cn } from "../../lib/utils";

export function Tabs(props: Omit<ComponentProps<typeof Primitive.Tabs>, "class"> & { class?: string }) {
  return <Primitive.Tabs {...props}
    class={cn("flex min-w-0 flex-col gap-4", props.class)} />;
}

export function TabsList(props: Omit<ComponentProps<typeof Primitive.TabsList>, "class"> & { class?: string; variant?: "default" | "line" }) {
  return <Primitive.TabsList {...omit(props, "variant")} data-variant={props.variant ?? "default"}
    class={cn(
      "inline-flex h-9 w-fit shrink-0 items-center justify-center rounded-md bg-muted p-1 text-muted-foreground",
      props.variant === "line" &&
        "rounded-none bg-transparent p-0 [&_[role=tab]]:h-full [&_[role=tab]]:rounded-none [&_[role=tab]]:border-b-2 [&_[role=tab]]:border-transparent [&_[role=tab]]:bg-transparent [&_[role=tab]]:shadow-none [&_[role=tab][data-selected]]:border-brand",
      props.class,
    )} />;
}

export function TabsTrigger(props: Omit<ComponentProps<typeof Primitive.TabsTab>, "class"> & { class?: string }) {
  return <Primitive.TabsTab {...props}
    class={cn(
      "inline-flex h-full shrink-0 items-center justify-center whitespace-nowrap rounded-sm px-3 py-2 text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[selected]:bg-background data-[selected]:text-brand data-[selected]:shadow-sm",
      props.class,
    )} />;
}

export function TabsContent(props: Omit<ComponentProps<typeof Primitive.TabsPanel>, "class"> & { class?: string }) {
  return <Primitive.TabsPanel {...props}
    class={cn(
      "min-w-0 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      props.class,
    )} />;
}
