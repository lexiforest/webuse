import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import type { PythonAnalysis } from "../shared/lib/python-analysis";
import { projectGraph as buildGraph, type VisualGraph } from "../shared/lib/project-graph";

function projectGraph(files: { path: string; content: string }[]) {
  const parsed = spawnSync(process.platform === "win32" ? "python" : "python3", ["-I", "-S", resolve("src/lib/server/analyze-python.py")], { input: JSON.stringify(files), encoding: "utf8" });
  assert.equal(parsed.status, 0, parsed.stderr);
  return buildGraph(files, JSON.parse(parsed.stdout) as PythonAnalysis);
}

const file = (path: string, content: string) => ({ path, content });
const node = (graph: VisualGraph, label: string) => {
  const found = graph.nodes.find(node => node.label === label);
  assert.ok(found, `Missing ${label}`);
  return found;
};
const connects = (graph: VisualGraph, from: string, to: string) => {
  const start = node(graph, from).id;
  const end = node(graph, to).id;
  const visited = new Set<string>();
  const pending = [start];
  while (pending.length) {
    const id = pending.pop()!;
    if (id === end) return;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...graph.edges.filter(edge => edge.from === id).map(edge => edge.to));
  }
  assert.fail(`No path from ${from} to ${to}`);
};
const valid = (graph: VisualGraph) => {
  const ids = new Set(graph.nodes.map(node => node.id));
  assert.equal(ids.size, graph.nodes.length);
  for (const edge of graph.edges) assert.ok(ids.has(edge.from) && ids.has(edge.to), "Dangling edge");
};

const declarative = [
  file("webuse.yaml", "spiders:\n  books: {path: spiders/books.py}"),
  file("spiders/books.py", 'class BooksSpider(Spider):\n    spider_config_path = "spiders/books.yaml"'),
  file("spiders/books.yaml", `start_urls: [https://example.com/catalogue]
pages:
  listing:
    url_patterns: ['/catalogue']
    follow:
      - css: a.product
        page_type: detail
      - a.next
  detail:
    url_patterns: ['/product/']
    exclude_patterns: ['/private/']
    extract:
      book:
        item_css: article
        fields:
          title: h1
          price: .price
      summary:
        llm_extract: Summarize the book
        schema:
          type: object
          properties:
            description: {type: string}
pipelines:
  - class: pipelines.Clean
  - type: jsonl
    path: books.jsonl
`),
];
const yaml = projectGraph(declarative);
valid(yaml);
connects(yaml, "Start: books", "Page: listing");
connects(yaml, "Page: listing", "Page: detail");
connects(yaml, "Page: detail", "Item: book");
connects(yaml, "Item: book", "Pipeline: pipelines.Clean");
connects(yaml, "Pipeline: pipelines.Clean", "Pipeline: jsonl");
assert.equal(node(yaml, "Item: summary").detail, "description");
assert.equal(node(yaml, "Pipeline: jsonl").detail, "books.jsonl");
assert.deepEqual(node(yaml, "Pipeline: jsonl").items, ["book", "summary"]);
assert.deepEqual(node(yaml, "Pipeline: pipelines.Clean").items, ["book", "summary"]);
assert.ok(node(yaml, "Page: detail").detail?.includes("exclude: /private/"));
assert.ok(yaml.notes.some(note => note.includes("css: a.next")));
assert.ok(!yaml.nodes.some(node => ["follow", "extract"].includes(node.kind)), "Keep rule details out of separate cards");
assert.ok(yaml.notes.some(note => note.includes("spiders/books.yaml")));
assert.ok(!yaml.nodes.some(node => node.label === "Database"), "Do not invent a database destination");

// Project #8's shape: referenced YAML seeds/pipeline, Python dispatch, returned lists/tuples and pagination.
const python = projectGraph([
  file("webuse.yaml", "spiders:\n  forum: {path: spiders/forum.py}"),
  file("spiders/forum.yaml", "start_urls: [https://example.com/hot]\npipelines:\n  - type: jsonl\n    path: forum.jsonl"),
  file("items.py", "from pydantic import BaseModel\nclass QuestionItem(BaseModel): pass\nclass AnswerItem(BaseModel): pass\nclass CommentItem(BaseModel): pass"),
  file("spiders/forum.py", `from items import QuestionItem, AnswerItem, CommentItem
class ForumSpider(Spider):
    spider_config_path = "spiders/forum.yaml"
    def parse(self, response):
        return self.parse_hot(response)
    def parse_hot(self, response):
        """Read the hot list and discover questions."""
        return [response.follow(url, page_type="question") for url in urls]
    def parse_question(self, response):
        items = [QuestionItem(id="1")]
        items.append(AnswerItem(id="2"))
        return items, [response.follow(url, page_type="comments")]
    async def parse_comments(self, response):
        items = []
        items.append(CommentItem(id="3"))
        return items, [response.follow(next_url, page_type="comments")]
`),
  file("scripts/unrelated.py", "def parse_secret(response):\n    yield SecretItem()"),
]);
valid(python);
connects(python, "Start: forum", "parse_hot");
connects(python, "parse_hot", "parse_question");
assert.equal(node(python, "parse_hot").docstring, "Read the hot list and discover questions.");
connects(python, "parse_question", "parse_comments");
connects(python, "parse_comments", "Pipeline: jsonl");
assert.equal(python.nodes.length, 6, "Keep items inside handler cards");
assert.ok(node(python, "parse_question").items?.includes("QuestionItem"));
assert.ok(node(python, "parse_question").items?.includes("AnswerItem"));
assert.ok(node(python, "parse_comments").items?.includes("CommentItem"));
assert.deepEqual(node(python, "Pipeline: jsonl").items, ["AnswerItem", "CommentItem", "QuestionItem"]);
assert.ok(python.notes.some(note => note.includes("pagination")));
assert.ok(python.notes.some(note => note.includes("AST")));
assert.deepEqual(node(python, "Start: forum").seedUrls, ["https://example.com/hot"]);

const mixed = projectGraph([
  file("webuse.yaml", "spiders:\n  first: spiders/a.yaml\n  second: spiders/b.py\n  missing: missing.yaml\n  invalid: bad.yaml"),
  file("spiders/a.yaml", "start_urls: [https://example.com]\npages:\n  default:\n    follow: a\n    extract:\n      title:\n        fields: {title: h1}"),
  file("spiders/b.py", 'class B(Spider):\n    routes = {"other": "parse_custom"}\n    def parse(self, response):\n        yield response.follow(url, page_type="other")\n    def parse_custom(self, response):\n        yield OtherItem()'),
  file("bad.yaml", "pages: ["),
]);
valid(mixed);
connects(mixed, "Start: first", "Item: title");
connects(mixed, "Start: second", "parse_custom");
assert.ok(mixed.edges.every(edge => edge.from.split("-")[0] === edge.to.split("-")[0]), "Spiders must remain independent");
assert.ok(mixed.notes.some(note => note.includes("missing.yaml")));
assert.ok(mixed.notes.some(note => note.includes("invalid YAML")));
const invalid = projectGraph([file("webuse.yaml", "spiders: [")]);
assert.equal(invalid.nodes[0].kind, "note");
assert.ok(invalid.notes.length);
console.log("Project graph passed: compact YAML flow, AST Python handlers, mixed spiders and invalid files.");

const selected = projectGraph([
  file("webuse.yaml", "spiders:\n  selected: spiders.multi:Second"),
  file("spiders/multi.py", 'from webuse import Spider\nclass First(Spider):\n    spider_config_path = "first.yaml"\nclass Second(Spider):\n    spider_config_path = "second.yaml"'),
  file("second.yaml", 'start_urls: [https://second.example]'),
]);
assert.deepEqual(node(selected, "Start: selected").seedUrls, ["https://second.example"]);

const seeds = projectGraph([
  file("webuse.yaml", `spiders:
  catalog:
    start_urls:
      - "https://example.com/%E4%B9%A6?q=first%20edition&tag=C%2B%2B"
      - "https://example.com/%E4%ZZ"
  api: {path: spiders/api.py}
`),
  file("spiders/api.py", 'class Api(Spider):\n    start_urls = ["https://example.com/caf%C3%A9/%2520"]'),
]);
assert.deepEqual(node(seeds, "Start: catalog").seedUrls, [
  "https://example.com/书?q=first edition&tag=C++",
  "https://example.com/%E4%ZZ",
]);
assert.deepEqual(node(seeds, "Start: api").seedUrls, ["https://example.com/café/%20"]);

const chains = projectGraph([file("webuse.yaml", `spiders:
  first:
    pages:
      default:
        extract: {record: {fields: {title: h1}}}
      detail:
        extract: {record: {fields: {title: h1}}}
    pipelines: [{type: jsonl, path: first.jsonl}]
  second:
    pages:
      default:
        extract: {other: {fields: {id: .id}}}
    pipelines: [{type: jsonl, path: second.jsonl}]
  unknown:
    pipelines: [{type: jsonl, path: unknown.jsonl}]
`)]);
assert.deepEqual(chains.nodes.filter(node => node.kind === "pipeline").map(node => node.detail), [
  "first.jsonl",
  "second.jsonl",
  "unknown.jsonl · Source items: determined at runtime",
]);

assert.deepEqual(chains.nodes.filter(node => node.kind === "pipeline").map(node => node.items), [["record"], ["other"], []]);

const inherited = projectGraph([
  file("webuse.yaml", "spiders:\n  api: {path: 'spiders/api.py:Api'}"),
  file("spiders/api.py", "from webuse import Spider\nfrom pages import Pages\nclass Api(Pages, Spider):\n    def parse(self, response):\n        return self.parse_openapi(response)"),
  file("pages.py", 'class Pages:\n    start_urls = ["https://example.com/api", "https://example.com/next"]\n    def parse_openapi(self, response):\n        """Inherited API handler."""\n        return self.parse_missing(response)\n    def parse_dynamic(self, response):\n        return getattr(self, choose_handler())(response)'),
]);
valid(inherited);
connects(inherited, "Start: api", "parse_openapi");
connects(inherited, "parse_openapi", "parse_missing");
assert.equal(node(inherited, "parse_openapi").docstring, "Inherited API handler.");
assert.equal(node(inherited, "parse_missing").detail, "Unresolved implementation");
assert.equal(node(inherited, "Dynamic handler dispatch").kind, "note");
assert.deepEqual(node(inherited, "Start: api").seedUrls, ["https://example.com/api", "https://example.com/next"]);

const selectedOutputs = projectGraph([
  file("webuse.yaml", `spiders:
  selected:
    path: spiders/selected.py
`),
  file("spiders/selected.py", `from webuse import Spider
from models import QuestionItem as Question, AnswerItem, OtherItem
class Selected(Spider):
    spider_config_path = "selected.yaml"
    def parse(self, response):
        return [Question(), AnswerItem(), OtherItem()]
`),
  file("models.py", "from pydantic import BaseModel\nclass QuestionItem(BaseModel): pass\nclass AnswerItem(BaseModel): pass\nclass OtherItem(BaseModel): pass"),
  file("selected.yaml", `pipelines:
  - class: pipelines.Clean
  - type: jsonl
    path: questions.jsonl
    items: [QuestionItem]
  - type: jsonl
    path: answers.jsonl
    items: [models.AnswerItem]
  - type: jsonl
    path: all.jsonl
`),
]);
valid(selectedOutputs);
const [clean, questions, answers, all] = selectedOutputs.nodes.filter(node => node.kind === "pipeline");
assert.deepEqual(questions.items, ["QuestionItem"]);
assert.deepEqual(answers.items, ["AnswerItem"]);
assert.deepEqual(all.items, ["AnswerItem", "OtherItem", "QuestionItem"]);
for (const [from, to] of [[clean, questions], [clean, answers], [clean, all], [questions, all], [answers, all]]) {
  assert.ok(selectedOutputs.edges.some(edge => edge.from === from.id && edge.to === to.id));
}
assert.ok(!selectedOutputs.edges.some(edge => edge.from === questions.id && edge.to === answers.id), "Disjoint selections must branch, not feed each other");

const qualifiedOutputs = projectGraph([
  file("webuse.yaml", "spiders:\n  names: {path: spiders/names.py}"),
  file("spiders/names.py", `from webuse import Spider
from first import Record as First
from second import Record as Second
class Names(Spider):
    spider_config_path = "names.yaml"
    def parse(self, response):
        return self.parse_first(response), self.parse_second(response)
    def parse_first(self, response): return First()
    def parse_second(self, response): return Second()
`),
  file("first.py", "from pydantic import BaseModel\nclass Record(BaseModel): pass"),
  file("second.py", "from pydantic import BaseModel\nclass Record(BaseModel): pass"),
  file("names.yaml", "pipelines:\n  - type: jsonl\n    path: first.jsonl\n    items: [first.Record]"),
]);
connects(qualifiedOutputs, "parse_first", "Pipeline: jsonl");
assert.ok(!qualifiedOutputs.edges.some(edge => edge.from === node(qualifiedOutputs, "parse_second").id && edge.to === node(qualifiedOutputs, "Pipeline: jsonl").id));
