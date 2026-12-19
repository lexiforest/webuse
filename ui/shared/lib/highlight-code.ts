import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import graphql from "highlight.js/lib/languages/graphql";
import ini from "highlight.js/lib/languages/ini";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

for (const [name, grammar] of Object.entries({ bash, css, diff, dockerfile, graphql, ini, javascript, json, markdown, python, sql, typescript, xml, yaml })) {
  hljs.registerLanguage(name, grammar);
}

const languages = new Map([
  ["py", "python"], ["yaml", "yaml"], ["yml", "yaml"], ["json", "json"],
  ["jsonl", "json"], ["md", "markdown"], ["markdown", "markdown"],
  ["js", "javascript"], ["mjs", "javascript"], ["cjs", "javascript"], ["jsx", "javascript"],
  ["ts", "typescript"], ["mts", "typescript"], ["cts", "typescript"], ["tsx", "typescript"],
  ["html", "xml"], ["htm", "xml"], ["xml", "xml"], ["svg", "xml"], ["css", "css"],
  ["sh", "bash"], ["bash", "bash"], ["toml", "ini"], ["ini", "ini"],
  ["sql", "sql"], ["graphql", "graphql"], ["gql", "graphql"],
  ["diff", "diff"], ["patch", "diff"], ["dockerfile", "dockerfile"],
]);

const filenames = new Map([
  [".bashrc", "bash"], [".bash_profile", "bash"], [".profile", "bash"],
  [".gitconfig", "ini"], [".editorconfig", "ini"],
]);

export function highlightCode(path: string, content: string): string {
  const filename = path.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = /\.([^.]+)$/.exec(filename)?.[1];
  const language = /^(?:dockerfile|containerfile)(?:\.|$)/.test(filename)
    ? "dockerfile"
    : filenames.get(filename) ?? (extension && languages.get(extension));
  if (language) return hljs.highlight(content, { language, ignoreIllegals: true }).value;
  return content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
