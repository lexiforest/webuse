export type ThemeMode = "light" | "dark";
export const themeStorageKey = "webuse:theme";

export function themeMode(value: unknown): ThemeMode {
  return value === "dark" ? "dark" : "light";
}

// Runs before styles and hydration so returning visitors see their saved mode
// on the first paint. Storage may be unavailable in restricted browser contexts.
export const themeInitScript = `(() => {
  let mode = "light";
  try { if (localStorage.getItem("${themeStorageKey}") === "dark") mode = "dark"; } catch {}
  document.documentElement.dataset.theme = mode;
})();`;

// Canvas renderers need resolved values rather than CSS var() expressions.
export function themeColors() {
  const style = getComputedStyle(document.documentElement);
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
