import { themeStorageKey } from "../shared/lib/theme";

// Runs before styles and rendering so returning visitors see their saved mode
// on the first paint. Storage may be unavailable in restricted browser contexts.
export const themeInitScript = `(() => {
  let mode = "light";
  try { if (localStorage.getItem("${themeStorageKey}") === "dark") mode = "dark"; } catch {}
  document.documentElement.dataset.theme = mode;
})();`;
