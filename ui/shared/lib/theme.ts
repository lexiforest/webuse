export type ThemeMode = "light" | "dark";
export const themeStorageKey = "webuse:theme";

export function themeMode(value: unknown): ThemeMode {
  return value === "dark" ? "dark" : "light";
}

// Canvas renderers need resolved values rather than CSS var() expressions.
export function themeColors(element: Element) {
  const style = getComputedStyle(element);
  const color = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    background: color("background"), foreground: color("foreground"),
    card: color("card"), muted: color("muted-foreground"),
    border: color("border"), secondary: color("secondary"),
    primary: color("primary"), selection: color("selection"),
    success: color("success"), warning: color("warning"),
    destructive: color("destructive"), info: color("info"),
  };
}

export type ThemeColors = ReturnType<typeof themeColors>;
