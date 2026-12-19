import type { ComponentProps } from "@solidjs/web";
import { CollapsiblePanel } from "@ui-sdk/solid/collapsible";
import { cn } from "../../lib/utils";

export { Collapsible, CollapsibleTrigger } from "@ui-sdk/solid/collapsible";

export function CollapsibleContent(props: ComponentProps<typeof CollapsiblePanel>) {
  return <CollapsiblePanel {...props} class={cn("overflow-hidden", props.class)} />;
}
