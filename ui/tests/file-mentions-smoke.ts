import assert from "node:assert/strict";
import { fileMentionAt, fileMentionSuggestions, insertFileMention, referencedFiles, withFileReferences } from "../shared/lib/file-mentions";

const paths = ["spiders/books.py", "items.py", "docs/my notes.md", 'docs/"quoted".txt', "数据.json", "large.jsonl"];
assert.equal(fileMentionAt("email name@example.com", 22), undefined);
assert.equal(fileMentionAt("hello @items.py ", 16), undefined);
assert.equal(fileMentionAt('See @"docs/my notes.md" ', 23), undefined);
assert.deepEqual(fileMentionAt("Compare @spi", 12), { start: 8, end: 12, query: "spi" });
assert.deepEqual(fileMentionSuggestions(paths, "BOOK"), ["spiders/books.py"]);
assert.deepEqual(fileMentionSuggestions(paths, "数据"), ["数据.json"]);
assert.equal(fileMentionSuggestions(Array.from({ length: 20 }, (_, i) => `file${i}`), "").length, 10);
const inserted = insertFileMention("Compare @it and continue", fileMentionAt("Compare @it and continue", 11)!, "items.py");
assert.equal(inserted.value, "Compare @items.py and continue");
assert.equal(inserted.caret, 18);
const middle = insertFileMention("@spiders/old.py next", fileMentionAt("@spiders/old.py next", 5)!, "items.py");
assert.equal(middle.value, "@items.py next");
for (const path of paths) {
  const mention = insertFileMention("@", fileMentionAt("@", 1)!, path);
  assert.deepEqual(referencedFiles(mention.value, paths), [path]);
}
assert.deepEqual(referencedFiles('Compare @items.py, @spiders/books.py. @items.py and @"docs/my notes.md"', paths), ["items.py", "spiders/books.py", "docs/my notes.md"]);
assert.deepEqual(referencedFiles("name@items.py @../private @/absolute @unknown.py", paths), []);
assert.equal(withFileReferences("ordinary question", paths), "ordinary question");
assert.ok(withFileReferences("Inspect @large.jsonl", paths).includes('["large.jsonl"]'));
assert.ok(withFileReferences("Inspect @items.py", paths).startsWith("Inspect @items.py\n\n"));
console.log("File mentions passed: caret replacement, quoting, Unicode, filtering, boundaries, deduplication and prompt context.");
