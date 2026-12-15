"""Check a built documentation site using only the Python standard library."""

import argparse
import re
import tomllib
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/src/content/docs"
SKILLS = ("webuse-crawlers", "webuse-scrapy-migration")
VOID_TAGS = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}


class Page(HTMLParser):
    def __init__(self, content):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.ids = set()
        self.links = []
        self.images = []
        self.redirect = False
        self.feed(content)

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "meta" and attrs.get("http-equiv") == "refresh":
            self.redirect = True
        if attrs.get("id"):
            self.ids.add(attrs["id"])
        if tag == "img" and "src" in attrs:
            self.images.append(attrs["src"])
        if tag == "a" and "href" in attrs:
            self.links.append(
                {
                    **attrs,
                    "tab": any(
                        name == "nav"
                        and parent.get("aria-label") == "Documentation sections"
                        for name, parent in self.stack
                    ),
                    "sidebar": any(
                        parent.get("id") == "starlight__sidebar"
                        for _, parent in self.stack
                    ),
                    "pagination": any(
                        "pagination-links" in parent.get("class", "").split()
                        for _, parent in self.stack
                    ),
                }
            )
        if tag not in VOID_TAGS:
            self.stack.append((tag, attrs))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break

    @property
    def tabs(self):
        return [link for link in self.links if link["tab"]]

    @property
    def selected(self):
        current = [link["href"] for link in self.tabs if link.get("aria-current")]
        return current[0] if len(current) == 1 else None


def page_route(path):
    return "/" + path.removesuffix("index.html").rstrip("/")


def source_route(path):
    stem = path.removesuffix(".md")
    if stem == "index":
        return "/"
    if stem.endswith("/index"):
        stem = stem.removesuffix("/index")
    return f"/{stem}"


def check_build(directory, base="/"):
    root = directory.resolve()
    base = "/" + base.strip("/") + "/" if base.strip("/") else "/"
    pages = {
        page_route(path.relative_to(root).as_posix()): Page(
            path.read_text(encoding="utf-8")
        )
        for path in root.rglob("*.html")
    }
    errors = []
    if "/" not in pages:
        return [f"Missing built homepage in {root}"]
    tabs = [link["href"] for link in pages["/"].tabs]
    if len(tabs) != 4:
        errors.append("Expected four top-level documentation tabs")

    for route, page in pages.items():
        if route == "/404.html":
            continue
        if not page.redirect:
            if [link["href"] for link in page.tabs] != tabs or not page.selected:
                errors.append(f"{route}: inconsistent tabs or selected section")
            current = [
                link
                for link in page.links
                if link["sidebar"] and link.get("aria-current") == "page"
            ]
            if len(current) != 1:
                errors.append(f"{route}: expected one active sidebar entry")
        page_url = "https://docs.invalid" + (
            base.rstrip("/") + route.rstrip("/") or "/"
        )
        for link in page.links:
            href = link["href"]
            target = urlsplit(urljoin(page_url, href))
            if target.netloc != "docs.invalid" or target.scheme not in (
                "http",
                "https",
            ):
                continue
            path = unquote(target.path)
            if path != base.rstrip("/") and not path.startswith(base):
                errors.append(f"{route}: link outside base: {href}")
                continue
            if path != "/" and path.endswith("/"):
                errors.append(f"{route}: trailing slash in link: {href}")
                continue
            key = "/" + path[len(base) :]
            destination = pages.get(key)
            if destination is None:
                if not (root / key.lstrip("/")).is_file():
                    errors.append(f"{route}: missing link: {href}")
                continue
            if target.fragment and unquote(target.fragment) not in destination.ids:
                errors.append(f"{route}: missing fragment: {href}")
            if (
                link["sidebar"] or link["pagination"]
            ) and destination.selected != page.selected:
                errors.append(f"{route}: cross-section sidebar/pagination: {href}")

        for src in page.images:
            target = urlsplit(urljoin(page_url, src))
            if target.netloc != "docs.invalid" or target.scheme not in (
                "http",
                "https",
            ):
                continue
            path = unquote(target.path)
            if not path.startswith(base):
                errors.append(f"{route}: image outside base: {src}")
            elif not (root / path[len(base) :]).is_file():
                errors.append(f"{route}: missing image: {src}")

    index_path = root / "llms.txt"
    index = index_path.read_text(encoding="utf-8") if index_path.is_file() else ""
    version = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))[
        "project"
    ]["version"]
    if f"Source package version: {version}" not in index:
        errors.append("llms.txt is missing or has a stale package version")
    indexed_paths = {urlsplit(url).path for url in re.findall(r"\]\(([^)]+)\)", index)}
    expected_exports = set()
    for source in SOURCE.rglob("*.md"):
        route = source_route(source.relative_to(SOURCE).as_posix())
        if route not in pages:
            errors.append(f"Missing HTML page: {route}")
        relative = f"{route}/index.md".lstrip("/")
        expected_exports.add(relative)
        exported = root / relative
        if not exported.is_file() or exported.read_bytes() != source.read_bytes():
            errors.append(f"Missing or stale Markdown export: {relative}")
        if base + relative not in indexed_paths:
            errors.append(f"Missing Markdown index entry: {relative}")
    for skill in SKILLS:
        relative = f"skills/{skill}/SKILL.md"
        expected_exports.add(relative)
        exported = root / relative
        source = ROOT / "ui" / relative
        if not exported.is_file() or exported.read_bytes() != source.read_bytes():
            errors.append(f"Missing or stale skill export: {relative}")
        if base + relative not in indexed_paths:
            errors.append(f"Missing skill index entry: {relative}")
    actual_exports = {path.relative_to(root).as_posix() for path in root.rglob("*.md")}
    if extra := actual_exports - expected_exports:
        errors.append(f"Unexpected public Markdown exports: {sorted(extra)}")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--base", default="/")
    args = parser.parse_args()
    errors = check_build(args.directory, args.base)
    if errors:
        raise SystemExit("\n".join(errors))
    print(
        "Documentation links, images, navigation, Markdown/skill exports, and version checks passed."
    )


if __name__ == "__main__":
    main()
