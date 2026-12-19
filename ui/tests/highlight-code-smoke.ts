import assert from "node:assert/strict";
import { highlightCode } from "../shared/lib/highlight-code";

const docstring = '"""Describe the crawler.\nreturn and class are prose here.\n"""';
const python = highlightCode("spiders/books.py", `def crawl():\n    ${docstring}\n    return 1\n`);
assert.match(python, /<span class="hljs-string">&quot;&quot;&quot;Describe the crawler\.\nreturn and class are prose here\.\n&quot;&quot;&quot;<\/span>/);
assert.match(python, /<span class="hljs-keyword">return<\/span> <span class="hljs-number">1<\/span>/);
const unfinished = highlightCode("crawler.py", '"""Still typing\nreturn and class');
assert.match(unfinished, /<span class="hljs-string">&quot;&quot;&quot;Still typing\nreturn and class<\/span>/);
assert.match(highlightCode("README.MD", "# Crawler\n\n[Docs](https://example.com)"), /hljs-section/);
assert.match(highlightCode("items.json", '{"title": "<script>alert(1)</script>", "price": 12}'), /hljs-attr/);
assert.match(highlightCode("items.jsonl", '{"price": 12}\n{"price": 14}\n'), /hljs-number/);
assert.match(highlightCode("webuse.yml", 'url: "https://example.com/#section"'), /<span class="hljs-string">&quot;https:\/\/example.com\/#section&quot;<\/span>/);
for (const extension of ["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"]) {
  const result = highlightCode(`src/example.${extension}`, 'export const view = () => `Hello ${name}`;');
  assert.match(result, /hljs-keyword/);
  assert.match(result, /hljs-string/);
}
for (const extension of ["jsx", "tsx"]) {
  assert.match(highlightCode(`src/App.${extension}`, 'const view = <div className="card">Hello</div>;'), /hljs-tag/);
}
assert.match(highlightCode("types.d.ts", "interface Book { title: string; price: number }"), /hljs-built_in/);
assert.match(highlightCode("index.html", '<style>.card { color: red; }</style><script>const price = 12;</script>'), /hljs-attribute/);
assert.match(highlightCode("index.html", '<script>const price = 12;</script>'), /hljs-keyword/);
for (const [path, content, token] of [
  ["style.css", ".card { color: red; }", "hljs-selector-class"],
  ["icon.svg", '<svg viewBox="0 0 24 24" />', "hljs-tag"],
  ["deploy.sh", 'echo "$HOME"', "hljs-variable"],
  [".bashrc", 'export PATH="$HOME/bin:$PATH"', "hljs-variable"],
  ["pyproject.toml", '[project]\nname = "crawler"', "hljs-section"],
  ["config.ini", '[crawler]\nname = "books"', "hljs-section"],
  [".editorconfig", "root = true", "hljs-attr"],
  ["query.sql", "SELECT title FROM books WHERE price > 10;", "hljs-keyword"],
  ["query.graphql", "query Books { books { title } }", "hljs-keyword"],
  ["deploy/Dockerfile.dev", "FROM python:3.11\nRUN echo hello", "hljs-keyword"],
  ["Containerfile", "FROM python:3.11", "hljs-keyword"],
  ["changes.patch", "--- a/file\n+++ b/file\n-old\n+new\n", "hljs-addition"],
]) {
  assert.ok(highlightCode(path, content).includes(token), `Expected ${token} in ${path}`);
}
for (const path of ["notes.txt", "README", "unknown.constructor", "py"]) {
  assert.equal(highlightCode(path, "<img src=x onerror=alert(1)> & text\n"), "&lt;img src=x onerror=alert(1)&gt; &amp; text\n");
}
for (const path of ["README.md", "crawler.py", "items.json", "webuse.yaml", "notes.txt"]) {
  assert.equal(highlightCode(path, ""), "");
  assert.ok(!highlightCode(path, "<script>alert(1)</script>").includes("<script>"));
}
console.log("Highlighting passed: Python docstrings, JS/TS variants, JSX/TSX, embedded HTML languages, common project formats, escaped plain text, and empty files.");
