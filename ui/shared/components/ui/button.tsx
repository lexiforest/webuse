// Adapted from stefan-karger/solid-ui. See public/THIRD_PARTY_NOTICES.md.
import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap webuse-button rounded-md text-xs font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "border border-transparent bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "border border-input/60 bg-transparent text-inherit hover:border-input hover:bg-muted-foreground/10",
        destructive: "border border-destructive/40 bg-transparent text-destructive hover:border-destructive/60 hover:bg-destructive/10",
      },
      size: {
        default: "h-8 px-3 py-0",
        icon: "size-8 shrink-0 p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type StyleProps = VariantProps<typeof buttonVariants> & { class?: string };
type ButtonProps = Omit<ComponentProps<"button">, "class"> & StyleProps;

export function Button(props: ButtonProps) {
  return <button type="button" {...omit(props, "variant", "size", "class")}
    class={cn(buttonVariants({ variant: props.variant, size: props.size }), props.class)} />;
}

export function ButtonLink(props: Omit<ComponentProps<"a">, "class"> & StyleProps) {
  return <a {...omit(props, "variant", "size", "class")}
    class={cn(buttonVariants({ variant: props.variant, size: props.size }), props.class)} />;
}
