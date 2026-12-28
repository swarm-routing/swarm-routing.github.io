#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""/search.json, what the site's search box reads (#35).

  search_index.py --self-test

tools/render_hub.py calls `index(out, own, others, books)` once every page is
written. The file is {"docs": [...], "books": [...]}:

  docs   one entry per section of the hub's own pages, in the shape of mkdocs'
         search_index.json so that one scorer (shell.js) reads both: `location`
         (an address under the site root; with the anchor of its heading,
         except a page's first section), `title` (the heading), `page` (the
         page's title) and `text`. A page of another generator (the game, a
         protocol's play page) is one entry: its title and its description.
  books  every docs/ this build has, whose own search_index.json the browser
         loads beside this file: `name`, `at` (its address) and `gone`, the
         sections that index names but the published page does not have (two
         sources that build to one address: the page that lost is still in the
         index). The box leaves those out.

check_hub.py checks each address and anchor, and the size (BUDGET).
"""
from __future__ import annotations

import gzip
import html
import html.parser
import json
import os
import re
import sys
import urllib.parse

NAME = "search.json"
BUDGET = 100 * 1024  # bytes, gzipped (#35)
SKIP = {"script", "style", "svg", "noscript", "template", "button", "nav"}  # no prose to find
SKIP_CLASS = {"fig-cue", "fig-full"}  # a diagram's scroll cue and its link (tools/diagrams.py)
INLINE = {"a", "abbr", "b", "code", "em", "i", "kbd", "small", "strong", "sub", "sup", "wbr"}  # no space around these
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


class Sections(html.parser.HTMLParser):
    """The sections of a page's <main>: a new one at each h1, h2 or h3 that has an id."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = self.description = ""
        self.out: list[dict] = []
        self.main = self.in_title = False
        self.skip = 0       # open elements inside one of SKIP
        self.heading = ""   # the tag of the heading being read

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if self.skip:
            self.skip += tag not in VOID
            return
        if tag == "meta" and a.get("name") == "description":
            self.description = a.get("content") or ""
        elif tag == "title":
            self.in_title = True
        elif tag == "main":
            self.main = True
        elif tag in SKIP or a.get("class") in SKIP_CLASS:
            self.skip = 1
        elif self.main and tag in ("h1", "h2", "h3") and a.get("id"):
            self.out.append({"id": a["id"], "title": "", "text": ""})
            self.heading = tag
        elif tag not in INLINE:
            self.handle_data(" ")

    def handle_startendtag(self, tag, attrs):
        if tag == "meta":
            self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if self.skip:
            self.skip -= tag not in VOID
        elif tag == "title":
            self.in_title = False
        elif tag == "main":
            self.main = False
        elif tag == self.heading:
            self.heading = ""
        elif tag not in INLINE:
            self.handle_data(" ")

    def handle_data(self, data):
        if self.skip:
            return
        if self.in_title:
            self.title += data
        elif self.main and self.out:
            self.out[-1]["title" if self.heading else "text"] += data


def squeeze(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def text(out: str, at: str) -> str | None:
    """The file at the address `at` of the site in `out` (None when it is not there), and nothing outside it."""
    root = os.path.realpath(out)
    path = os.path.realpath(os.path.join(root, at, "index.html") if at.endswith("/") or not at else os.path.join(root, at))
    if not path.startswith(root + os.sep):
        raise SystemExit(f"search_index.py: {at} is not in the site")
    if not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as f:
        return f.read()


def read(out: str, at: str) -> Sections:
    """The page at the address `at`."""
    p = Sections()
    page = text(out, at)
    if page is None:
        raise SystemExit(f"search_index.py: no page at /{at}")
    p.feed(page)
    p.title = squeeze(p.title).removesuffix(" — Colony Arena").removesuffix(" — swarm-routing")
    return p


def entries(p: Sections, at: str) -> list[dict]:
    """A hub page's sections. The first is the page itself, so its address has no anchor."""
    out = []
    for i, s in enumerate(p.out):
        out.append({"location": at if i == 0 else f"{at}#{s['id']}", "title": p.title if i == 0 else squeeze(s["title"]),
                    "page": p.title, "text": squeeze(f"{s['title']} {s['text']}" if i == 0 else s["text"])})
    return out


def gone(out: str, at: str) -> list[str]:
    """The locations in the search index of the docs at `at` that are not on their published page."""
    listed = text(out, f"{at}search/search_index.json")
    if listed is None:
        raise SystemExit(f"search_index.py: /{at} has no search index")
    locations = [d["location"] for d in json.loads(listed)["docs"]]
    ids: dict[str, set[str] | None] = {}
    lost = []
    for where in locations:
        page, _, anchor = urllib.parse.unquote(where).partition("#")
        if page not in ids:
            found = text(out, at + page)
            ids[page] = None if found is None else {html.unescape(i) for i in re.findall(r'\sid="([^"]*)"', found)}
        if ids[page] is None or (anchor and anchor not in ids[page]):
            lost.append(where)
    return lost


def index(out: str, own, others, books) -> dict:
    """Write /search.json: `own` and `others` are addresses under the site root, `books` (name, address) pairs."""
    docs = []
    for at in own:
        found = entries(read(out, at), at)
        if not found:
            raise SystemExit(f"search_index.py: /{at} has no heading with an id, so nothing to find on it")
        docs += found
    for at in others:
        p = read(out, at)
        docs.append({"location": at, "title": p.title, "page": p.title, "text": squeeze(p.description)})
    data = {"docs": docs, "books": [{"name": n, "at": a, "gone": gone(out, a)} for n, a in books]}
    for b in data["books"]:
        if b["gone"]:
            print(f"search_index.py: {b['name']}: {len(b['gone'])} sections of its index are not on their page, left out: {', '.join(b['gone'])}")
    with open(os.path.join(out, NAME), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return data


def size(path: str) -> int:
    with open(path, "rb") as f:
        return len(gzip.compress(f.read(), 9, mtime=0))


def self_test() -> None:
    import tempfile
    page = ('<title>ARA — Colony Arena</title><meta name="description" content="An  ant &amp; its trail"><nav>Menu</nav><main><h1 id="p-t">ARA</h1>'
            '<p>One<br>two</p><svg><text>drawn<path d="M0"/></text></svg><section><h2 id="w-t">What <b>it</b> does</h2><p>Finds <a href="#">&lt;paths&gt;</a>, twice.</p>'
            '<h3>No id</h3><button>Copy</button><p class="fig-cue">Scroll</p><p class="fig-full"><a href="x.svg">Open<span>: x</span></a></p><img src="x"> end</section></main><footer>foot</footer>')
    with tempfile.TemporaryDirectory() as d:
        for at in ("projects/ARA", "ARA"):
            os.makedirs(os.path.join(d, at))
            with open(os.path.join(d, at, "index.html"), "w", encoding="utf-8") as f:
                f.write(page)
        os.makedirs(os.path.join(d, "ARA/docs/search"))
        os.makedirs(os.path.join(d, "ARA/docs/b"))
        with open(os.path.join(d, "ARA/docs/b/index.html"), "w", encoding="utf-8") as f:
            f.write('<h1 id="here">B</h1><h2 id="a&amp;b">C</h2>')
        with open(os.path.join(d, "ARA/docs/search/search_index.json"), "w", encoding="utf-8") as f:
            json.dump({"docs": [{"location": at} for at in ("b/", "b/#here", "b/#a%26b", "b/#lost", "no-page/")]}, f)
        got = index(d, ["projects/ARA/"], ["ARA/"], [("ARA docs", "ARA/docs/")])
        assert got["docs"] == [
            {"location": "projects/ARA/", "title": "ARA", "page": "ARA", "text": "ARA One two"},
            {"location": "projects/ARA/#w-t", "title": "What it does", "page": "ARA", "text": "Finds <paths>, twice. No id end"},
            {"location": "ARA/", "title": "ARA", "page": "ARA", "text": "An ant & its trail"}], got["docs"]
        assert got["books"] == [{"name": "ARA docs", "at": "ARA/docs/", "gone": ["b/#lost", "no-page/"]}], got["books"]
        with open(os.path.join(d, NAME), encoding="utf-8") as f:
            assert json.load(f) == got
        assert 0 < size(os.path.join(d, NAME)) < BUDGET
        os.makedirs(os.path.join(d, "X/docs/search"))
        with open(os.path.join(d, "X/docs/search/search_index.json"), "w", encoding="utf-8") as f:
            json.dump({"docs": [{"location": "../../../"}]}, f)
        with open(os.path.join(d, "index.html"), "w", encoding="utf-8") as f:
            f.write("<title>x</title><main><h1>no id</h1></main>")
        for own, others, books, why in (([""], [], [], "a page with nothing to find"), ([], ["../"], [], "a page outside the site"),
                                        ([], ["no/"], [], "a page that is not there"), ([], [], [("X", "X/docs/")], "a docs index that leads outside the site"),
                                        ([], [], [("N", "N/docs/")], "docs without an index")):
            try:
                index(d, own, others, books)
            except SystemExit:
                pass
            else:
                raise AssertionError(f"{why} is refused")
    print("search_index.py: self-test ok")


if __name__ == "__main__":
    if sys.argv[1:] != ["--self-test"]:
        sys.exit(__doc__)
    self_test()
