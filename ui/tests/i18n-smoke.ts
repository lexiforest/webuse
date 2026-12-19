import assert from "node:assert/strict";
import { dictionaries, translate } from "../shared/lib/i18n/messages";
import { inferLocale, isLocale, locales } from "../shared/lib/i18n/locales";

for (const [requested, expected] of [
  ["zh-TW,zh;q=0.9,en;q=0.8", "zh-TW"], ["zh-Hant-HK", "zh-TW"],
  ["zh-HK", "zh-TW"], ["zh-CN,zh-Hans;q=0.9", "zh-CN"], ["zh_SG", "zh-CN"],
  ["zh", "zh-TW"], ["ja-JP", "ja"], ["es-MX", "es"], ["fr-CA", "fr"],
  ["ko-KR", "ko"], ["de-DE", "en"], ["fr;q=0.5,es;q=0.9", "es"],
  ["ja;q=0,en;q=0.8", "en"], ["fr;q=bogus,ko;q=0.7", "ko"],
] as const) assert.equal(inferLocale(requested), expected, requested);
assert.equal(inferLocale(["de-DE", "ja-JP"]), "ja");
assert.equal(inferLocale(null), "en");
assert.equal(isLocale("constructor"), false);

const placeholders = (text: string) => [...text.matchAll(/{{\s*(\w+)\s*}}/g)].map(match => match[1]).sort();
for (const locale of locales) {
  assert.deepEqual(Object.keys(dictionaries[locale]).sort(), Object.keys(dictionaries.en).sort());
  for (const key of Object.keys(dictionaries.en) as (keyof typeof dictionaries.en)[]) {
    assert.ok(dictionaries[locale][key].trim(), `${locale}: ${key}`);
    if (locale.startsWith("zh-") && /\btokens?\b/i.test(key)) {
      assert.match(dictionaries[locale][key], /\btoken\b/i, `${locale}: ${key}`);
    }
    assert.deepEqual(placeholders(dictionaries[locale][key]), placeholders(dictionaries.en[key]), `${locale}: ${key}`);
  }
  // Interpolated user content is literal, including strings that resemble templates.
  const path = "/tmp/{{count}}/<crawler>";
  assert.ok(translate(locale, "Edit {{path}}", { path }).includes(path));
  assert.equal(translate(locale, "Unrecognized server diagnostic"), "Unrecognized server diagnostic");
  assert.equal(translate(locale, "constructor"), "constructor");
}
assert.equal(translate("fr", "New project"), "Nouveau projet");
assert.equal(translate("ja", "New project"), "新規プロジェクト");
assert.equal(translate("en", "New project"), "New project");
console.log(`I18n passed: ${locales.length} complete catalogs, language negotiation, placeholders, literal user data, and fallback.`);
