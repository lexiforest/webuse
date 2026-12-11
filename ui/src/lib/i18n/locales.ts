export const locales = ["en", "es", "fr", "ja", "ko", "zh-CN", "zh-TW"] as const;
export type Locale = typeof locales[number];
export const languageStorageKey = "webuse:language";
export const localeNames: Record<Locale, string> = {
  en: "English", es: "Español", fr: "Français", ja: "日本語", ko: "한국어",
  "zh-CN": "简体中文", "zh-TW": "繁體中文",
};
export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

// Match Hugame's browser-language precedence, including Chinese script variants.
export function inferLocale(header: string | readonly string[] | null | undefined): Locale {
  const requested = typeof header === "string" ? header.split(",")
    .map((part, index) => {
      const [tag, ...parameters] = part.trim().split(";");
      const quality = parameters.map(parameter => parameter.trim().match(/^q=(.*)$/i)?.[1]).find(value => value !== undefined);
      return { tag, quality: quality === undefined ? 1 : Number(quality), index };
    })
    .filter(item => item.quality > 0 && item.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map(item => item.tag) : header ?? [];
  for (const raw of requested) {
    const language = raw.toLowerCase().replaceAll("_", "-");
    if (/^zh-(?:tw|hk|mo)(?:-|$)/.test(language) || /^zh-.*hant/.test(language)) return "zh-TW";
    if (/^zh-(?:cn|sg)(?:-|$)/.test(language) || /^zh-.*hans/.test(language)) return "zh-CN";
    if (language === "zh") return "zh-TW";
    const base = language.split("-")[0];
    if (isLocale(base)) return base;
  }
  return "en";
}
