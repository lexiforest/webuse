// Adapted from stefan-karger/solid-ui. See public/THIRD_PARTY_NOTICES.md.
import type { JSX, ValidComponent } from "solid-js";
import { splitProps } from "solid-js";
import * as ButtonPrimitive from "@kobalte/core/button";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "~/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap webuse-button rounded-md text-xs font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "border border-transparent bg-sky-700 text-white hover:bg-sky-800",
        secondary: "border border-gray-500/60 bg-transparent text-inherit hover:border-gray-400 hover:bg-gray-500/10",
        destructive: "border border-red-400/40 bg-transparent text-red-300 hover:border-red-400/60 hover:bg-red-400/10",
      },
      size: {
        default: "h-8 px-3 py-0",
        icon: "size-8 shrink-0 p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type ButtonProps<T extends ValidComponent = "button"> = ButtonPrimitive.ButtonRootProps<T> &
  VariantProps<typeof buttonVariants> & { class?: string; children?: JSX.Element };

function Button<T extends ValidComponent = "button">(props: PolymorphicProps<T, ButtonProps<T>>) {
  const [local, others] = splitProps(props as ButtonProps, [
    "variant",
    "size",
    "class",
    "children",
  ]);
  return (
    <ButtonPrimitive.Root
      class={cn(buttonVariants({ variant: local.variant, size: local.size }), local.class)}
      {...others}
    >
      {local.children}
    </ButtonPrimitive.Root>
  );
}

export { Button, buttonVariants };
export type { ButtonProps };
