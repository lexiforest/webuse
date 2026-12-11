import { createContext, createSignal, onCleanup, onMount, useContext, type Accessor, type ParentProps } from "solid-js";
import { themeMode, themeStorageKey, type ThemeMode } from "~/lib/theme";

const ThemeContext = createContext<{ mode: Accessor<ThemeMode>; toggle: () => void }>();

export function ThemeProvider(props: ParentProps) {
  const [mode, setMode] = createSignal<ThemeMode>("light");
  const apply = (next: ThemeMode) => {
    document.documentElement.dataset.theme = next;
    setMode(next);
  };
  onMount(() => {
    apply(themeMode(document.documentElement.dataset.theme));
    const sync = (event: StorageEvent) => {
      if (event.key === themeStorageKey || event.key === null) apply(themeMode(event.newValue));
    };
    window.addEventListener("storage", sync);
    onCleanup(() => window.removeEventListener("storage", sync));
  });
  const toggle = () => {
    const next = mode() === "light" ? "dark" : "light";
    apply(next);
    try { window.localStorage.setItem(themeStorageKey, next); } catch { /* Keep the in-memory choice. */ }
  };
  return <ThemeContext.Provider value={{ mode, toggle }}>{props.children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext)!;
}
