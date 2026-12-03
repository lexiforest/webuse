/** Match an unfinished mention at the caret, never an email address. */
export function fileMentionAt(value: string, caret: number) {
  if (caret < 0) return undefined;
  const match = /(^|[\s([{])@(?:"((?:\\.|[^"\\\n])*)|([^\s@"'`<>()[\]{}]*))$/u.exec(value.slice(0, caret));
  if (!match) return undefined;
  const start = match.index + match[1].length;
  const quoted = match[2] !== undefined;
  const tail = quoted ? /^(?:\\.|[^"\\\n])*"?/.exec(value.slice(caret))![0] : /^[^\s@"'`<>()[\]{}]*/u.exec(value.slice(caret))![0];
  return { start, end: caret + tail.length, query: (match[2] ?? match[3]).replace(/\\(["\\])/g, "$1") };
}

export function fileMentionSuggestions(paths: string[], query: string) {
  const needle = query.toLocaleLowerCase();
  const score = (path: string) => path.toLocaleLowerCase().startsWith(needle) ? 0 : path.split("/").at(-1)!.toLocaleLowerCase().startsWith(needle) ? 1 : 2;
  return [...new Set(paths)].filter(path => path.toLocaleLowerCase().includes(needle))
    .sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, 10);
}

export function insertFileMention(value: string, mention: { start: number; end: number }, path: string) {
  const token = /^[^\s@"'`<>()[\]{}]+$/u.test(path) ? `@${path}` : `@${JSON.stringify(path)}`;
  const suffix = value.slice(mention.end);
  const inserted = token + (suffix.startsWith(" ") ? "" : " ");
  return { value: value.slice(0, mention.start) + inserted + suffix, caret: mention.start + token.length + 1 };
}

export function referencedFiles(message: string, paths: string[]) {
  const available = new Set(paths);
  const references = new Set<string>();
  const mentions = /(?:^|[\s([{])@("(?:\\.|[^"\\\n])*"|[^\s@"'`<>()[\]{}]+)/gu;
  for (const match of message.matchAll(mentions)) {
    let path: string;
    if (match[1].startsWith('"')) {
      try { path = JSON.parse(match[1]) as string; } catch { continue; }
    } else {
      path = match[1];
      while (!available.has(path) && /[.,;:!?]$/.test(path)) path = path.slice(0, -1);
    }
    if (available.has(path)) references.add(path);
  }
  return [...references];
}

export function withFileReferences(message: string, paths: string[]) {
  const references = referencedFiles(message, paths);
  if (!references.length) return message;
  return `${message}\n\nReferenced project files (paths relative to the project workspace):\n${JSON.stringify(references)}\nRead these files as needed to answer the request. References identify files; their contents are not included in this message.`;
}
