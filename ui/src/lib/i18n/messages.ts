import en from "./en.json";
import es from "./es.json";
import fr from "./fr.json";
import ja from "./ja.json";
import ko from "./ko.json";
import zhCN from "./zh-CN.json";
import zhTW from "./zh-TW.json";
import type { Locale } from "./locales";

// English source text is the key, so copy stays readable at the call site.
export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
export type MessageParams = Record<string, string | number>;
export const dictionaries = { en, es, fr, ja, ko, "zh-CN": zhCN, "zh-TW": zhTW } satisfies Record<Locale, Messages>;
export function translate(locale: Locale, key: string, params: MessageParams = {}): string {
  const dictionary = dictionaries[locale];
  const message = Object.hasOwn(dictionary, key) ? dictionary[key as MessageKey] : key;
  return message.replace(/{{\s*(\w+)\s*}}/g, (match, name: string) => Object.hasOwn(params, name) ? String(params[name]) : match);
}
