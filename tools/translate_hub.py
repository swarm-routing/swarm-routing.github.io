#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""The hub in Portuguese (#37): each page of pages() a second time under /pt-BR/, translated from the finished
English page, so no page is written twice.

site/hub/i18n/pt-BR.json maps an English text to its translation. A text is what a reader takes as one: a
paragraph, a heading, a list item, a button, or an attribute read aloud or shown (TEXT_ATTRS). In both, a tag
inside the text is <1>...</1> (<1/> without content), numbered from the left, and a number is {1}, {2}, ...:
one entry serves every page and every count, and a translation may move them, but keeps each. A line put together
from parts (PIECE: "Under construction: no release, {1} epics in progress") needs only its parts. The name of a
project, a scenario or an image is a {1} too: "{1} minus {2}". A text without
an entry stays English and is marked lang="en"; `--missing` lists them. Not translated: the UML diagrams, code, the names
in site/hub/projects.json, and what a page marks translate="no".

Usage: tools/translate_hub.py <site>            write <site>/pt-BR/, and the language links into the English pages
       tools/translate_hub.py --missing <site>  the texts without a translation, as JSON (a report: exit 0)
       tools/translate_hub.py --self-test
"""
from __future__ import annotations

import html
import json
import os
import posixpath
import re
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOGUE = os.path.join(ROOT, "site", "hub", "i18n", "pt-BR.json")
SITE = "https://swarm-routing.github.io"
LANG = "pt-BR"
PAGES = ("", "pipeline/", "search/", "projects/", "references/", "images/", "leaderboard/", "results/")  # addresses under the site root, with each project's page (pages()); every other link leads to the English page
DUEL = ("duel/", "duel/compare/")  # only in a build with two protocols' play pages (tools/duel_page.py)

TOKEN = re.compile(r"<!--.*?-->|<(script|style|pre|svg)\b.*?</\1>|<[^>]+>|[^<]+", re.DOTALL)
TAG = re.compile(r"<(/?)([a-zA-Z][\w-]*)")
ATTR = re.compile(r'(\s)([a-zA-Z][\w-]*)="([^"]*)"')
INLINE = {"a", "abbr", "b", "br", "cite", "code", "em", "i", "kbd", "mark", "q", "s", "small", "span", "strong", "sub",
          "sup", "time", "var", "wbr"}
VOID = {"br", "wbr"}
CODE = {"code", "kbd"}
TEXT_ATTRS = {"alt", "aria-label", "placeholder", "title"}
TEXT_META = {"description", "og:title", "og:description", "og:image:alt"}
URL_ATTRS = {"href", "src", "action", "data-root"}
NUMBER = re.compile(r"(?:(?<![A-Za-z\d])|(?<=\bv))(?:\d{4}-\d\d-\d\d|\d+(?:[.,]\d+)*)")  # not the 3 of ns3-dev: a name
PIECE = re.compile(r"(, |: |; |\. | · | — |(?:\.$))")
MARK = re.compile(r"</?\d+/?>|\{\d+\}")
IDENT = re.compile(r"[^\s<{:]*(?:\{\d+\}|:)[{}]*[^\s<:{}][^\s<:]*")  # one word with a number or a colon in it: a digest, a run
WORD = re.compile(r"[A-Za-z]{2,}")
MAIN = '<main id="main">'
CANONICAL = '<link rel="canonical"'
ENGLISH_MAX = 0.1  # the part of a translated page's words that may be English for a search engine to list it


class Book:
    """The catalogue, and the texts that were asked for and are not in it."""

    def __init__(self, entries: dict[str, str], names=(), inside=()):
        """`names`: a project's or repository's, the same in every language. `inside`: the names a line may hold (a
        project, a scenario, an image), each a {n} of its entry, as a number is: "{1} minus {2}"."""
        self.entries = entries
        self.names = {number(n, [])[0] for n in {*names, *inside}}
        held = sorted({r"\{\d+\}".join(map(re.escape, re.split(r"\{\d+\}", number(n, [])[0]))) for n in inside}, key=len, reverse=True)
        self.held = re.compile(r"(?<![\w-])(?:" + "|".join(held) + r")(?![\w-])|\{\d+\}" if held else r"\{\d+\}")
        self.missing: dict[str, None] = {}
        self.used: set[str] = set()
        self.words = self.english = 0  # of the page being translated, and those of them without a translation

    def find(self, key: str) -> str | None:
        got = self.look(key)
        if got is None:
            got = self.pieces(key)
        words = len(WORD.findall(MARK.sub("", key)))
        self.words += words
        if got is None:
            self.missing[key] = None
            self.english += words
        return got

    def look(self, key: str) -> str | None:
        if re.sub(r"</?\d+/?>", "", key).strip() in self.names or not WORD.search(MARK.sub("", key)) or IDENT.fullmatch(key):
            return key
        if key in self.entries:
            self.used.add(key)
            return self.entries[key]
        held: list[str] = []

        def hold(m: re.Match) -> str:
            held.append(m.group(0))
            return "{%d}" % len(held)
        general = self.held.sub(hold, key)
        if general == key:
            return None
        if not WORD.search(MARK.sub("", general)):
            return key
        if general not in self.entries:
            return None
        self.used.add(general)
        return fill(self.entries[general], held)

    def pieces(self, key: str) -> str | None:
        """A line put together from parts (a status, a place of the map, a page's title), when every part has a
        translation: the parts vary with each release, their combinations need no entry of their own. A part has its
        own tags and numbers, from 1; a tag that opens in one part and closes in another has no entry."""
        out = []
        for part in PIECE.split(key):
            seen: dict[str, list[str]] = {"{": [], "<": []}

            def own(m: re.Match) -> str:
                n, kind = re.search(r"\d+", m.group(0)).group(0), seen[m.group(0)[0]]
                if n not in kind:
                    kind.append(n)
                return m.group(0).replace(n, str(kind.index(n) + 1))
            got = self.look(MARK.sub(own, part))
            if got is None:
                return None

            def back(m: re.Match) -> str:
                n = re.search(r"\d+", m.group(0)).group(0)
                return m.group(0).replace(n, seen[m.group(0)[0]][int(n) - 1])
            out.append(MARK.sub(back, got))
        return "".join(out)

    def plain(self, text: str) -> str | None:
        """A text without tags, unescaped; None: no translation."""
        key, numbers = number(" ".join(text.split()), [])
        if not WORD.search(MARK.sub("", key)):
            return text
        got = self.find(key)
        return None if got is None else fill(got, numbers)


def number(text: str, numbers: list[str]) -> tuple[str, list[str]]:
    def one(m: re.Match) -> str:
        numbers.append(m.group(0))
        return "{%d}" % len(numbers)
    return NUMBER.sub(one, text), numbers


def fill(text: str, numbers: list[str]) -> str:
    return re.sub(r"\{(\d+)\}", lambda m: numbers[int(m.group(1)) - 1], text)


def check(entries: dict[str, str]) -> list[str]:
    """What is wrong with a catalogue: a translation has the tags and numbers of its text, each once, tags nested."""
    errs = []
    for key, text in entries.items():
        if not isinstance(text, str) or not text.strip():
            errs.append(f"no translation: {key!r}")
        elif sorted(MARK.findall(key)) != sorted(MARK.findall(text)):
            errs.append(f"not the tags and numbers of its text: {key!r}")
        else:
            opened = []
            for m in re.finditer(r"<(/?)(\d+)>", text):
                if not m.group(1):
                    opened.append(m.group(2))
                elif not opened or opened.pop() != m.group(2):
                    errs.append(f"its tags are not nested: {key!r}")
                    break
    return errs


# -- a page's texts --------------------------------------------------------------------
def kept(tag: str) -> bool:
    """An element whose content stays as it is: code, or what the page itself marks (an epic's title, a licence)."""
    return TAG.match(tag).group(2) in CODE or ' translate="no"' in tag


def segment(tokens: list[str], book: Book) -> str:
    """One text with its inline tags, translated; the English in a lang="en" when it has no translation."""
    lead = tokens[0][:len(tokens[0]) - len(tokens[0].lstrip())] if not tokens[0].startswith("<") else ""
    tail = tokens[-1][len(tokens[-1].rstrip()):] if not tokens[-1].startswith("<") else ""
    key, numbers, tags, opened, code = "", [], {}, [], 0
    for t in tokens:
        m = TAG.match(t)
        if not m:
            text = html.unescape(t)
            if code:
                tags[opened[-1]][1] += t
            else:
                key += number(text, numbers)[0]
        elif m.group(1):
            n = opened.pop()
            key += f"</{n}>"
            code -= kept(tags[n][0])
        else:
            n = str(len(tags) + 1)
            tags[n] = [t, "", m.group(2)]
            if m.group(2) in VOID:
                key += f"<{n}/>"
            else:
                key += f"<{n}>"
                opened.append(n)
                code += kept(t)
    key = " ".join(key.split())
    if not WORD.search(MARK.sub("", key)):
        return "".join(tokens)
    got = book.find(key)
    if got is None:
        return f'{lead}<span lang="en">{"".join(tokens).strip()}</span>{tail}'

    def mark(m: re.Match) -> str:
        s = m.group(0)
        if s[0] == "{":
            return html.escape(numbers[int(s[1:-1]) - 1])
        n = s.strip("</>")
        if s.startswith("</"):
            return f"</{tags[n][2]}>"
        return tags[n][0] + tags[n][1]
    out, at = "", 0
    for m in MARK.finditer(got):
        out += html.escape(got[at:m.start()], quote=False) + mark(m)
        at = m.end()
    return lead + out + html.escape(got[at:], quote=False) + tail


def run(tokens: list[str], book: Book) -> str:
    """Inline tokens between two block tags: one text when some of it stands outside every tag, else each
    element is a text of its own (the parts of a card, the links of a menu). An unpaired tag is a border."""
    pair, stack = {}, []
    for i, t in enumerate(tokens):
        m = TAG.match(t)
        if m and m.group(2) not in VOID:
            if not m.group(1):
                stack.append(i)
            elif stack:
                pair[stack.pop()] = i
    lone = {i for i, t in enumerate(tokens) if (m := TAG.match(t)) and m.group(2) not in VOID and i not in pair and i not in pair.values()}
    if lone:
        out, part = "", []
        for i, t in enumerate(tokens):
            if i in lone:
                out += (run(part, book) if part else "") + t
                part = []
            else:
                part.append(t)
        return out + (run(part, book) if part else "")
    depth, own = 0, False
    for t in tokens:
        m = TAG.match(t)
        if m and m.group(2) not in VOID:
            depth += -1 if m.group(1) else 1
        elif not m and not depth and WORD.search(html.unescape(t)):
            own = True
    if own:
        return segment(tokens, book)
    out, i = "", 0
    while i < len(tokens):
        if i in pair:
            inside = tokens[i + 1:pair[i]]
            out += tokens[i] + ("".join(inside) if kept(tokens[i]) or not inside else run(inside, book)) + tokens[pair[i]]
            i = pair[i] + 1
        else:
            out += tokens[i]
            i += 1
    return out


def attributes(tag: str, book: Book, link) -> str:
    """A tag with its shown attributes translated and its addresses turned by `link`. A button or a link whose spoken
    name stays English says so; on any other element `lang` would also mark the translated text inside it."""
    meta = tag.startswith("<meta") and any(f'="{n}"' in tag for n in TEXT_META)
    name = re.match(r'(<(?:a|button)\b)(?![^>]*\slang=)[^>]*\saria-label="([^"]*)"', tag)
    if name and book.plain(html.unescape(name.group(2))) is None:
        tag = f'{name.group(1)} lang="en"{tag[name.end(1):]}'

    def one(m: re.Match) -> str:
        name, value = m.group(2), html.unescape(m.group(3))
        if name in URL_ATTRS and not (tag.startswith("<link") and 'rel="canonical"' in tag):
            value = link(value)
        elif name in TEXT_ATTRS or meta and name == "content":
            value = book.plain(value) or value
        else:
            return m.group(0)
        return f'{m.group(1)}{name}="{html.escape(value)}"'
    return ATTR.sub(one, tag)


def labels(part: str, book: Book) -> str:
    """A drawing's labels, single lines. On the colony map a place's label is the start of its spoken name (WCAG
    2.5.3), so it stays English when that name does."""
    name = re.match(r'<a class="place[^>]* aria-label="([^"]*)"', part)
    if name and book.plain(html.unescape(name.group(1))) is None:
        return part.replace("<a ", '<a lang="en" ', 1)

    def one(m: re.Match) -> str:
        got = book.plain(html.unescape(m.group(3)))
        return f'{m.group(1)} lang="en"{m.group(2)}{m.group(3)}' if got is None else m.group(1) + m.group(2) + html.escape(got)
    return re.sub(r"(<(?:text|title)\b)([^>]*>)([^<]+)", one, part)


def texts(page: str, book: Book, link) -> str:
    out, part = [], []

    def flush() -> None:
        if part and out and out[-1] == "<title>":  # its content is text: no tag inside it
            title = html.unescape("".join(part))
            got = book.plain(title)
            if got is None:
                out[-1] = '<title lang="en">'
            out.append(html.escape(got or title, quote=False))
        elif part:
            out.append(run(part, book))
        part.clear()
    for m in TOKEN.finditer(page):
        t = m.group(0)
        name = TAG.match(t)
        if not name and not t.startswith("<"):
            part.append(t)
        elif name and not m.group(1) and name.group(2) in INLINE:
            part.append(attributes(t, book, link))
        else:
            flush()
            if m.group(1) == "svg":  # its name and its links; the drawing itself stays, but for a chart's and the colony map's labels
                if t.startswith('<svg class="rs-svg"'):  # a chart of /results/: its name, its sides, each seed's tooltip
                    t = labels(t, book)
                elif t.startswith('<svg class="colony '):
                    t = "".join(labels(p, book) for p in re.split(r'(<a class="place.*?</a>)', t, flags=re.DOTALL))
                t = re.sub(r"<[^>]+>", lambda k: attributes(k.group(0), book, link), t)
            elif m.group(1) == "script":
                t = re.sub(r'(from ")(\.\.?/[^"]*)(")', lambda k: k.group(1) + relative(link(k.group(2))) + k.group(3), t)
                t = re.sub(r"^<[^>]+>", lambda k: attributes(k.group(0), book, link), t)
            elif name and not m.group(1):
                t = attributes(t, book, link)
            out.append(t)
    flush()
    return "".join(out)


# -- a page's address -----------------------------------------------------------------
def relative(url: str) -> str:
    return url if url.startswith((".", "/")) else "./" + url


def mover(here: str, pages):
    """The addresses of the page at `here`, as its translation at /pt-BR/<here> writes them: a page that has a
    translation as the translated one, any other file as itself."""
    def link(url: str) -> str:
        if not url or re.match(r"[a-zA-Z][\w+.-]*:|//|#|\?", url):
            return url
        m = re.match(r"([^?#]*)(.*)", url)
        path, rest = m.group(1), m.group(2)
        to = posixpath.normpath(posixpath.join("/" + here, path)).lstrip("/")
        folder = path.endswith(("/", "/.", "/..")) or path in (".", "..")
        to += "/" if folder and to else ""
        if to in pages or to == "":
            to = f"{LANG}/{to}"
        new = posixpath.relpath("/" + to, f"/{LANG}/{here}")
        return (new + "/" if folder else new) + rest
    return link


def alternates(here: str) -> str:
    links = (("en", f"{SITE}/{here}"), (LANG, f"{SITE}/{LANG}/{here}"), ("x-default", f"{SITE}/{here}"))
    return "".join(f'<link rel="alternate" hreflang="{lang}" href="{url}">\n' for lang, url in links)


def switch(here: str, translated: bool) -> str:
    """The link to the same page in the other language; theme.js keeps the choice under the game's key."""
    url = f"/{here}" if translated else f"/{LANG}/{here}"
    at = f"/{LANG}/{here}" if translated else f"/{here}"
    to, name = ("en", "English") if translated else (LANG, "Português (Brasil)")
    return (f'<p class="ahn-lang"><a href="{posixpath.relpath(url, at)}/" hreflang="{to}" lang="{to}" '
            f'data-lang="{to}" translate="no">{name}</a></p>\n')


def once(text: str, old: str, new: str) -> str:
    if text.count(old) != 1:
        raise SystemExit(f"translate_hub.py: {old!r} is in the page {text.count(old)} times, expected once")
    return text.replace(old, new)


def paired(page: str, here: str, translated: bool, note: str = "") -> str:
    """A page with the links to its other language: the switch for a reader, hreflang for a search engine."""
    page = once(page, CANONICAL, alternates(here) + CANONICAL)
    return once(page, MAIN, MAIN + switch(here, translated) + note)


def translate(page: str, here: str, book: Book, pages) -> tuple[str, bool]:
    """The page at `here` in Portuguese, for /pt-BR/<here>, and whether a search engine may list it: a page with
    English left in it says so, and one with more than ENGLISH_MAX of its words in English is not listed."""
    book.words = book.english = 0
    out = texts(page, book, mover(here, pages))
    out = once(out, '<html lang="en">', f'<html lang="{LANG}">')
    out = out.replace(f'"{SITE}/{here}"', f'"{SITE}/{LANG}/{here}"')  # canonical, og:url and the JSON-LD's url
    listed = book.english <= ENGLISH_MAX * book.words
    note = '<p class="ahn-lang">Parte desta página ainda está em inglês.</p>\n' if book.english else ""
    if listed:
        return paired(out, here, True, note), True
    out = re.sub(re.escape(CANONICAL) + r"[^>]*>", '<meta name="robots" content="noindex">', out, count=1)
    return once(out, MAIN, MAIN + switch(here, True) + note), False


def sitemap(text: str, pages) -> str:
    """sitemap-hub.xml with the pages that have a listed translation, each beside its pair."""
    for here in pages:
        m = re.search(rf"<url><loc>{re.escape(f'{SITE}/{here}')}</loc>(.*?)</url>\n", text)
        if not m:
            raise SystemExit(f"translate_hub.py: sitemap-hub.xml does not name {SITE}/{here}")
        pair = alternates(here).replace("<link ", "<xhtml:link ").replace('">', '"/>').replace("\n", "")
        text = text.replace(m.group(0), "".join(f"<url><loc>{SITE}/{p}</loc>{m.group(1)}{pair}</url>\n" for p in (here, f"{LANG}/{here}")))
    return once(text, "<urlset ", '<urlset xmlns:xhtml="http://www.w3.org/1999/xhtml" ') if pages else text


def write(site: str, book: Book, pages) -> list[str]:
    """Writes the translations and returns the pages a search engine may list."""
    done = []
    if os.path.exists(os.path.join(site, LANG)):
        raise SystemExit(f"translate_hub.py: {site} has its translations already: build it again (tools/build-site.sh)")
    for here in pages:
        path = os.path.join(site, here, "index.html")
        with open(path, encoding="utf-8") as f:
            page = f.read()
        to = os.path.join(site, LANG, here)
        os.makedirs(to, exist_ok=True)
        text, listed = translate(page, here, book, pages)
        with open(os.path.join(to, "index.html"), "w", encoding="utf-8") as f:
            f.write(text)
        page = paired(page, here, False) if listed else once(page, MAIN, MAIN + switch(here, False))
        with open(path, "w", encoding="utf-8") as f:
            f.write(page)
        done += [here] if listed else []
    path = os.path.join(site, "sitemap-hub.xml")
    with open(path, encoding="utf-8") as f:
        text = sitemap(f.read(), done)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return done


def load() -> dict[str, str]:
    with open(CATALOGUE, encoding="utf-8") as f:
        entries = json.load(f)
    errs = check(entries)
    if errs:
        raise SystemExit("translate_hub.py: site/hub/i18n/pt-BR.json:\n  " + "\n  ".join(errs))
    return entries


def pages(site: str, root: str = ROOT) -> tuple[str, ...]:
    """The addresses to translate in this build: PAGES, each project's page, and the duel where the build has it."""
    with open(os.path.join(root, "site", "hub", "projects.json"), encoding="utf-8") as f:
        ids = {p["id"] for p in json.load(f)["projects"]}
    # The addresses are the build's own directories, never an id joined to a path; the others there are redirects.
    built = [d for d in sorted(os.listdir(os.path.join(site, "projects"))) if d in ids]
    if len(built) != len(ids):
        raise SystemExit(f"translate_hub.py: {site} has no page of {', '.join(sorted(ids.difference(built)))}")
    return (*PAGES, *(f"projects/{d}/" for d in built), *(duel for duel in DUEL if os.path.isfile(os.path.join(site, duel, "index.html"))))


def names(root: str = ROOT) -> tuple[set[str], set[str]]:
    """The names of the pages' data: the projects and repositories; and what a line may hold, the projects, the
    scenarios and the image packages. Without a data file, or with one that is none, its page says so, and holds no name."""
    def data(*path: str) -> dict:
        try:
            with open(os.path.join(root, *path), encoding="utf-8") as f:
                got = json.load(f)
        except (OSError, ValueError):
            return {}
        return got if isinstance(got, dict) else {}
    hub, runs = data("site", "hub", "projects.json"), data("data", "results.json")
    projects = {p.get("name", p["id"].replace("org-commons", "Org commons")) for p in hub["projects"]}  # as render_hub.py
    inside = projects | {"ns-3 AODV"}  # render_hub.py REFERENCE
    inside |= {p["name"] for p in data("data", "images.json").get("packages", []) if p.get("name")}
    for families in runs.get("runs", {}).values():
        inside |= {*families, *(arm.upper() for arms in families.values() for arm in arms)}
    return projects | {r["repo"] for r in hub["repos"]}, inside


# -- self-test ------------------------------------------------------------------------
def self_test() -> None:
    book = Book({"Read <1>the paper</1> of {1}.": "Leia <1>o artigo</1> de {1}.", "Home": "Início", "Play now": "Jogue já",
                 "{1} epics & more": "{1} épicos & mais", "Use <1></1> first": "Primeiro use <1></1>",
                 "<1>One</1> then <2>two</2>": "<2>dois</2> depois de <1>um</1>", "A line<1/>break": "Quebra<1/>de linha"})
    here = mover("a/", {"", "a/"})

    def t(s: str) -> str:
        return texts(s, book, here)
    # A paragraph is one text with its link; numbers are kept; what surrounds it stays.
    assert t('<p>Read <a href="../b/">the paper</a> of 2005.</p>') == '<p>Leia <a href="../../b/">o artigo</a> de 2005.</p>', t(
        '<p>Read <a href="../b/">the paper</a> of 2005.</p>')
    assert t("<p>1,234 epics &amp; more</p>") == "<p>1,234 épicos &amp; mais</p>"
    # Code keeps its content and is not part of the text; a translation may move the tags.
    assert t("<p>Use <code>a &lt; 12</code> first</p>") == "<p>Primeiro use <code>a &lt; 12</code></p>"
    assert t("<p><b>One</b> then <i>two</i></p>") == "<p><i>dois</i> depois de <b>um</b></p>"
    assert t("<p>A line<br>break</p>") == "<p>Quebra<br>de linha</p>"
    # Elements side by side with nothing between them are texts of their own; a block inside a link borders them.
    assert t('<a href="./"><svg><text>Home</text></svg><span>Home</span><span>Play now</span></a>') == (
        '<a href="./"><svg><text>Home</text></svg><span>Início</span><span>Jogue já</span></a>')
    # The colony map's labels are translated, a place's only together with its spoken name.
    colony = '<svg class="colony x"><text y="1">Home</text><a class="place" href="./" aria-label="{}"><text>Home</text></a></svg>'
    assert t(colony.format("Home: Play now")) == (
        '<svg class="colony x"><text y="1">Início</text><a class="place" href="./" aria-label="Início: Jogue já"><text>Início</text></a></svg>')
    assert t(colony.format("Home: new")) == colony.format("Home: new").replace("Home", "Início", 1).replace("<a ", '<a lang="en" '), t(colony.format("Home: new"))
    assert t('<svg class="colony x"><text y="1">Far</text></svg>') == '<svg class="colony x"><text lang="en" y="1">Far</text></svg>'
    # A page's title holds text only.
    assert t("<title>Home</title><title>Ants &amp; 2 bees</title>") == '<title>Início</title><title lang="en">Ants &amp; 2 bees</title>'
    # So does a button's or a link's spoken name; a list keeps the page's language for what is in it.
    assert t('<button type="button" aria-label="Far off">') == '<button lang="en" type="button" aria-label="Far off">'
    assert t('<button aria-label="Home">') == '<button aria-label="Início">' and t('<nav aria-label="Far off">') == '<nav aria-label="Far off">'
    book.missing.clear()
    # No translation: the English, marked as such, and listed once.
    assert t("<li>Not yet</li><li>Not yet</li>") == '<li><span lang="en">Not yet</span></li>' * 2 and list(book.missing) == ["Not yet"]
    assert t("<td>12</td><td>→</td><code>Home</code>") == "<td>12</td><td>→</td><code>Home</code>" and len(book.missing) == 1
    # A name and what the page keeps stay; a line of parts is translated by its parts, each with its own numbers.
    parts = Book({"No release": "Sem versão", "v{1} released": "v{1} lançada", "{1} epics of {2}": "{2}: {1} épicos"}, {"ns3-x"})
    assert number("ns3-dev, v0.3 of 2026-01-02, C++23, 1,234 in sha256", []) == (
        "ns3-dev, v{1} of {2}, C++{3}, {4} in sha256", ["0.3", "2026-01-02", "23", "1,234"])
    assert parts.plain("ns3-x: v0.2 released, 4 epics of 5.") == "ns3-x: v0.2 lançada, 5: 4 épicos.", parts.missing
    assert parts.plain("ns3-x: v0.2 released, one more") is None and list(parts.missing) == ["ns3-x: v{1} released, one more"]
    assert t('<li><a href="#x" translate="no">Home</a><br><b>Home</b></li>') == '<li><a href="#x" translate="no">Home</a><br><b>Início</b></li>'
    # The name of a protocol or a scenario in a line is a {n} of its entry; a name in a longer word is none.
    held = Book({"{1} minus {2}": "{1} menos {2}", "{1}<1>{2}, against {3}</1>": "{1}<1>{2}, contra {3}</1>", "seed {1}": "semente {1}",
                 "pin <1></1>": "fixe <1></1>", "{1} builds": "{1} builds", "run <1></1>": "execução <1></1>"}, (), {"ARA", "ns-3 AODV", "mesh", "mesh-hole-2"})
    assert held.plain("ARA minus ns-3 AODV: seed 7") == "ARA menos ns-3 AODV: semente 7", held.missing
    assert held.plain("ARA2 minus ARA") is None and held.plain("ARA: mesh-hole-2") == "ARA: mesh-hole-2", held.missing
    assert texts("<th>ARA<span>mesh-hole-2, against ns-3 AODV</span></th>", held, here) == "<th>ARA<span>mesh-hole-2, contra ns-3 AODV</span></th>", held.missing
    # A part of a line may hold tags of its own; one word with a number or a colon in it is a digest or a run.
    line = '<p>pin <code>a1</code> · 2 builds · run <a href="https://e.org/r" translate="no">r</a>.</p>'
    assert texts(line, held, here) == line.replace("pin", "fixe").replace("run", "execução"), texts(line, held, here)
    assert held.plain("2026-01-02-ara-v0.3-x") and held.plain("sha256:1a2b") and held.plain("Warning:") is None, held.missing
    # A chart's name, sides and tooltips.
    assert texts('<svg class="rs-svg"><title>ARA minus mesh</title><circle><title>seed 3</title></circle></svg>', held, here) == (
        '<svg class="rs-svg"><title>ARA menos mesh</title><circle><title>semente 3</title></circle></svg>')
    # Attributes, scripts, comments.
    assert t('<button title="Home" class="Home">12</button>') == '<button title="Início" class="Home">12</button>'
    assert t('<meta name="description" content="Home"><meta name="robots" content="Home">') == (
        '<meta name="description" content="Início"><meta name="robots" content="Home">')
    assert t('<script type="module">import { x } from "../arena/s.js?v=1"; x("Home");</script><!-- Home -->') == (
        '<script type="module">import { x } from "../../arena/s.js?v=1"; x("Home");</script><!-- Home -->')
    # Addresses: a translated page to its translation, anything else to itself, from one level deeper.
    for url, want in (("../", "../"), ("./", "./"), ("#x", "#x"), ("../#map", "../#map"), ("../b/c.svg", "../../b/c.svg"),
                      ("https://e.org/", "https://e.org/"), ("../b/", "../../b/"), ("../AntHocNet/?seed=1#manet", "../../AntHocNet/?seed=1#manet")):
        assert here(url) == want, (url, here(url))
    home = mover("", {"", "a/"})
    for url, want in (("./", "./"), ("a/", "a/"), ("a/#k", "a/#k"), ("b/", "../b/"), ("arena/x.css?v=1", "../arena/x.css?v=1")):
        assert home(url) == want, (url, home(url))
    # A whole page: its language, its own address, the pair of links and the switch.
    page = (f'<html lang="en"><head><link rel="canonical" href="{SITE}/a/"><script type="application/ld+json">{{"url":"{SITE}/a/"}}</script>'
            '</head><body><main id="main"><h1>Home</h1></main></body></html>')
    got, listed = translate(page, "a/", book, {"", "a/"})
    assert listed and "inglês" not in got and "noindex" not in got, got
    for want in ('<html lang="pt-BR">', f'rel="canonical" href="{SITE}/pt-BR/a/"', f'"url":"{SITE}/pt-BR/a/"', "<h1>Início</h1>",
                 f'hreflang="en" href="{SITE}/a/"', f'hreflang="pt-BR" href="{SITE}/pt-BR/a/"', 'href="../../a/" hreflang="en"'):
        assert want in got, (want, got)
    assert 'href="../pt-BR/a/" hreflang="pt-BR"' in switch("a/", False) and 'href="pt-BR/"' in switch("", False), switch("", False)
    assert 'href="../"' in switch("", True)
    # A built page holds the switch: its language's name is no text to translate, so --missing never lists it.
    seen = Book({})
    assert texts(switch("a/", False), seen, here) and not seen.missing, seen.missing
    # A page with little English in it says so and is listed; one with much is not: no address of its own, no pair.
    some, listed = translate(page.replace("</main>", "<p>Play now</p>" * 10 + "<p>Extra</p></main>"), "a/", book, {"", "a/"})
    assert listed and "ainda está em inglês" in some and 'hreflang="x-default"' in some, some
    much, listed = translate(page.replace("</main>", "<p>Not translated yet</p></main>"), "a/", book, {"", "a/"})
    assert not listed and "ainda está em inglês" in much and 'content="noindex"' in much and 'data-lang="en"' in much, much
    assert "canonical" not in much and "x-default" not in much, much
    # The sitemap: the page and its translation, each with the pair.
    got = sitemap(f'<urlset xmlns="x">\n<url><loc>{SITE}/</loc><lastmod>d</lastmod></url>\n<url><loc>{SITE}/a/</loc></url>\n</urlset>', ["a/"])
    assert got.count("<url>") == 3 and got.count("<xhtml:link ") == 6 and f"<loc>{SITE}/pt-BR/a/</loc><xhtml:link " in got, got
    assert f"<url><loc>{SITE}/</loc><lastmod>d</lastmod></url>" in got and "xmlns:xhtml=" in got, got
    # A catalogue that loses a tag or a number, or crosses its tags, is refused.
    assert not check(book.entries)
    for key, text in (("a {1}", "a"), ("<1>a</1>", "a"), ("a", ""), ("<1>a</1> <2>b</2>", "<1>a <2>b</1></2>")):
        assert len(check({key: text})) == 1, (key, text)
    # The names of the pages' data; a data file of another shape, or a package without a name, holds none and stops nothing.
    with tempfile.TemporaryDirectory() as root:
        def put(rel: str, what) -> None:
            os.makedirs(os.path.dirname(os.path.join(root, rel)), exist_ok=True)
            with open(os.path.join(root, rel), "w", encoding="utf-8") as f:
                json.dump(what, f)
        put("site/hub/projects.json", {"projects": [{"id": "ARA", "kind": "protocol"}, {"id": "x", "name": "Bench", "kind": "infra"}], "repos": [{"repo": "ns3-x"}]})
        assert names(root) == ({"ARA", "Bench", "ns3-x"}, {"ARA", "Bench", "ns-3 AODV"}), names(root)
        put("projects/ARA/index.html", "")
        put("projects/was/index.html", "")  # a redirect from an old address
        try:
            raise AssertionError(pages(root, root))
        except SystemExit as e:
            assert str(e).endswith("no page of x"), e
        put("projects/x/index.html", "")
        assert pages(root, root) == (*PAGES, "projects/ARA/", "projects/x/"), pages(root, root)
        put("duel/index.html", "")
        assert pages(root, root)[-1] == "duel/", pages(root, root)
        put("data/results.json", [])
        put("data/images.json", {"packages": [{}, {"name": "ns3-dev"}]})
        assert names(root)[1] == {"ARA", "Bench", "ns-3 AODV", "ns3-dev"}, names(root)
        put("data/results.json", {"runs": {"ARA": {"mesh": {"dsdv": {}}}}})
        assert names(root)[1] == {"ARA", "Bench", "ns-3 AODV", "ns3-dev", "mesh", "DSDV"}, names(root)
    print("translate_hub.py: self-test ok")


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    report = argv[:1] == ["--missing"]
    if len(argv) != 1 + report:
        print(__doc__, file=sys.stderr)
        return 2
    book = Book(load(), *names())
    todo = pages(argv[-1])
    if report:
        for here in todo:
            with open(os.path.join(argv[1], here, "index.html"), encoding="utf-8") as f:
                texts(f.read(), book, lambda url: url)
        print(json.dumps(dict.fromkeys(book.missing, ""), ensure_ascii=False, indent=1))
        return 0
    done = write(argv[0], book, todo)
    print(f"translate_hub.py: {len(todo)} pages in {LANG}, {len(done)} for search engines, {len(book.missing)} texts left in English")
    for key in book.missing:
        print(f"  not translated: {key}")
    unused = sorted(set(book.entries) - book.used)
    if unused:
        print(f"  {len(unused)} entries no page asked for: {'; '.join(k[:40] for k in unused)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
