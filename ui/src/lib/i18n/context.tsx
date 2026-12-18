import { createContext, createSignal, onSettled, useContext, type ParentProps } from "solid-js";
import { inferLocale, isLocale, languageStorageKey, type Locale } from "./locales";
import { dictionaries, translate, type MessageKey, type MessageParams } from "./messages";

type I18nValue = {
  locale: () => Locale;
  setLocale: (locale: Locale) => void;
  t: (key: MessageKey, params?: MessageParams) => string;
  // For known UI labels supplied by data models; unknown diagnostics stay intact.
  label: (value: string) => string;
};
const I18nContext = createContext<I18nValue>();

export function I18nProvider(props: ParentProps) {
  const [locale, setLocaleSignal] = createSignal<Locale>(inferLocale(navigator.languages));
  const apply = (next: Locale) => {
    document.documentElement.lang = next;
    setLocaleSignal(next);
  };
  const setLocale = (next: Locale) => {
    if (!isLocale(next)) return;
    apply(next);
    try { localStorage.setItem(languageStorageKey, next); } catch { /* Retain the in-memory preference. */ }
  };
  onSettled(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(languageStorageKey); } catch { /* Browser language remains available. */ }
    apply(isLocale(stored) ? stored : inferLocale(navigator.languages));
    const sync = (event: StorageEvent) => {
      if (event.key === languageStorageKey || event.key === null) {
        apply(isLocale(event.newValue) ? event.newValue : inferLocale(navigator.languages));
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  });
  return <I18nContext value={{ locale, setLocale,
    t: (key, params) => translate(locale(), key, params),
    label: value => {
      if (Object.hasOwn(dictionaries.en, value)) return translate(locale(), value);
      const key = value.charAt(0).toUpperCase() + value.slice(1);
      const translated = translate(locale(), key);
      return translated === key ? translate(locale(), value) : translated;
    },
  }}>{props.children}</I18nContext>;
}
export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside I18nProvider");
  return context;
}
