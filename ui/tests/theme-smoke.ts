import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { themeInitScript } from "../src/theme-init";
import { themeStorageKey } from "../shared/lib/theme";

// Exercise the actual pre-paint script, including unavailable/corrupt storage.
for (const [saved, expected] of [[null, "light"], ["light", "light"], ["dark", "dark"], ["invalid", "light"]]) {
  const document = { documentElement: { dataset: { theme: "" } } };
  runInNewContext(themeInitScript, {
    document,
    localStorage: { getItem: (key: string) => { assert.equal(key, themeStorageKey); return saved; } },
  });
  assert.equal(document.documentElement.dataset.theme, expected);
}
const document = { documentElement: { dataset: { theme: "" } } };
runInNewContext(themeInitScript, { document, localStorage: { getItem: () => { throw new Error("Storage disabled"); } } });
assert.equal(document.documentElement.dataset.theme, "light");
console.log("Theme startup passed: light default, saved modes, invalid preference, and blocked storage.");
