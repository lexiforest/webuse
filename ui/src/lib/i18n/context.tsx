import { createContext, createSignal, onCleanup, onMount, useContext, type ParentProps } from "solid-js";
import { getRequestEvent, isServer } from "solid-js/web";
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
export function requestLocale(): Locale {
  if (isServer) return inferLocale(getRequestEvent()?.request.headers.get("accept-language"));
  // Hydrate the exact server language before applying the saved preference.
  return isLocale(document.documentElement.lang) ? document.documentElement.lang : inferLocale(navigator.languages);
}
export function I18nProvider(props: ParentProps) {
  const [locale, setLocaleSignal] = createSignal<Locale>(requestLocale());
  const apply = (next: Locale) => {
    document.documentElement.lang = next;
    setLocaleSignal(next);
  };
  const setLocale = (next: Locale) => {
    if (!isLocale(next)) return;
    apply(next);
    try { localStorage.setItem(languageStorageKey, next); } catch { /* Retain the in-memory preference. */ }
  };
  onMount(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(languageStorageKey); } catch { /* Browser language remains available. */ }
    apply(isLocale(stored) ? stored : inferLocale(navigator.languages));
    const sync = (event: StorageEvent) => {
      if (event.key === languageStorageKey || event.key === null) {
        apply(isLocale(event.newValue) ? event.newValue : inferLocale(navigator.languages));
      }
    };
    window.addEventListener("storage", sync);
    onCleanup(() => window.removeEventListener("storage", sync));
  });
  return <I18nContext.Provider value={{ locale, setLocale,
    t: (key, params) => translate(locale(), key, params),
    label: value => {
      if (Object.hasOwn(dictionaries.en, value)) return translate(locale(), value);
      const key = value.charAt(0).toUpperCase() + value.slice(1);
      const translated = translate(locale(), key);
      return translated === key ? translate(locale(), value) : translated;
    },
  }}>{props.children}</I18nContext.Provider>;
}
export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside I18nProvider");
  return context;
}
