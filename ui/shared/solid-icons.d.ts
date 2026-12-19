// solid-icons 2.0 still imports its SVG types from Solid 1's JSX namespace.
import "solid-icons/lib";

declare module "solid-icons/lib" {
  interface IconProps {
    class?: string;
  }
}
