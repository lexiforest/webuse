import { useI18n } from "~/lib/i18n/context";
import { Show } from "solid-js";
import { FiMoon, FiSun } from "solid-icons/fi";
import { Button } from "~/components/ui/button";
import { useTheme } from "~/components/ThemeProvider";

export default function ThemeToggle() {
  const { t } = useI18n();
  const { mode, toggle } = useTheme();
  const label = () => mode() === "light" ? t("Switch to dark mode") : t("Switch to light mode");
  return <Button type="button" variant="secondary" size="icon"
    onClick={toggle} title={label()} aria-label={label()}>
    <Show when={mode() === "light"} fallback={<FiSun size={16} aria-hidden="true" />}><FiMoon size={16} aria-hidden="true" /></Show>
  </Button>;
}
