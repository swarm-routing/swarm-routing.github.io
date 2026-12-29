#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Crawl the Colony Arena's own pages (everything outside /AntHocNet/, which
AntHocNet's check-site.py crawls) and fail on what a visitor would hit:
  * an internal link or asset (href/src) that resolves to no file, including
    links into /AntHocNet/ when that part was built, and the target of a
    redirect (<meta http-equiv="refresh">: an old address of a page, such as
    /arena/<id>/ or a renamed project's /projects/<was>/);
  * a #fragment with no matching id in its target page;
  * two elements with the same id on one page;
  * a page without <html lang>, <title> or a <main> landmark;
  * a generated status (data-status, from data/hub.json; #104) that is not one
    of live, building, planned, unknown; a page that shows a status other
    than unknown without the date of its data (<time data-asof datetime=
    YYYY-MM-DD>); a project page (<p class="status" data-status=...>) whose
    status links no GitHub issues, the source it was computed from.
  * a page without the site's one top bar, or with a bar that differs from
    the hub's (#97). The current-place marker may differ, and so may the
    relative depth of a link (links are compared by what they resolve to);
    AntHocNet's game, docs and API pages, when built, carry the same bar
    plus AntHocNet's own row.
  * no llms.txt or llms-full.txt at the root (tools/llms_txt.py, #234), one
    that does not open with its "# " title and "> " summary, or a link in it
    to this site (https://swarm-routing.github.io/...) that resolves to no file.
  * a page, anywhere in the site (the game, docs and API included), without
    exactly one Google Tag Manager loader for the site's container, with
    the Consent Mode v2 default before it, or a redirect with one
    (tools/gtm.py, #494, #499).
  * /search.json (tools/search_index.py, #35): missing, a section whose page,
    anchor or title is not there, a docs index that is not there, or a file
    over its size budget.
External links are not fetched. Stdlib only.

Usage:  python3 tools/check_hub.py <site-dir>
        python3 tools/check_hub.py --self-test
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import posixpath
import re
import shutil
import sys
import tempfile
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gtm  # noqa: E402
import search_index  # noqa: E402
import lock  # noqa: E402
import translate_hub  # noqa: E402


class Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[str] = []
        self.ids: list[str] = []
        self.lang = ""                   # <html lang>
        self.title = self.main = False
        self.pair: dict[str, str] = {}   # <link rel="alternate" hreflang> -> its href (#37)
        self.statuses: list[str] = []  # every data-status on the page
        self.own: str | None = None    # a project page's own status: <p class="status" data-status>
        self.own_links: list[str] = []  # the links inside that paragraph
        self.in_own = False
        self.asof: list[str] = []
        self.meta: dict[str, str] = {}   # <meta name|property> -> content
        self.rel: dict[str, str] = {}    # <link rel> -> its first href
        self.ld: list[str] = []          # every JSON-LD block's text
        self.in_ld = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "html" and a.get("lang"):
            self.lang = a["lang"]
        if tag == "title":
            self.title = True
        if tag == "main":
            self.main = True
        if a.get("id"):
            self.ids.append(a["id"])
        if "data-status" in a:
            self.statuses.append(a["data-status"] or "")
            if tag == "p" and "status" in (a.get("class") or "").split():
                self.own = a["data-status"] or ""
                self.in_own = True
        if tag == "meta" and (a.get("http-equiv") or "").lower() == "refresh":
            m = re.match(r"\s*\d+\s*;\s*url=(.+)$", a.get("content") or "", re.IGNORECASE)
            self.links.append(m.group(1).strip() if m else "#no-refresh-url")  # an old address: its target must exist
        if tag == "meta" and (a.get("name") or a.get("property")):
            self.meta.setdefault(a.get("name") or a.get("property"), a.get("content") or "")
        if tag == "link" and a.get("rel") == "alternate" and a.get("hreflang"):
            self.pair[a["hreflang"]] = a.get("href") or ""
        if tag == "link" and a.get("rel") and a.get("href"):
            self.rel.setdefault(a["rel"], a["href"])
        if tag == "script" and a.get("type") == "application/ld+json":
            self.ld.append("")
            self.in_ld = True
        if "data-asof" in a:
            self.asof.append(a.get("datetime") or "")
        for k in ("href", "src"):
            if a.get(k) and tag not in ("base",):
                self.links.append(a[k])
                if self.in_own:
                    self.own_links.append(a[k])

    def handle_endtag(self, tag):
        if tag == "p":
            self.in_own = False
        if tag == "script":
            self.in_ld = False

    def handle_data(self, data):
        if self.in_ld:
            self.ld[-1] += data


def parse(path: str) -> Page:
    p = Page()
    with open(path, encoding="utf-8") as f:
        p.feed(f.read())
    return p


def target(site: str, page: str, link: str) -> tuple[str | None, str]:
    u = urlsplit(link)
    if u.scheme or u.netloc or link.startswith(("mailto:", "data:", "javascript:")):
        return None, ""
    path = unquote(u.path)
    if not path:
        return page, u.fragment
    base = site if path.startswith("/") else os.path.dirname(page)
    f = os.path.normpath(os.path.join(base, path.lstrip("/")))
    if path.endswith("/") or os.path.isdir(f):
        f = os.path.join(f, "index.html")
    return f, u.fragment


BAR = re.compile(r'<header class="ahn-bar".*?</header>', re.DOTALL)
ROW2 = re.compile(r'[ \t]*<div class="ahn-row ahn-row2">.*?</div>\n(?=\s*</header>)', re.DOTALL)
LINK = re.compile(r'((?:href|action|data-root)=")([^"]*)(")')
AHN_SAMPLE = ("index.html", "workshop.html", "replay.html", "docs/index.html", "docs/places/lab/index.html",
              "api/index.html", "api/annotated.html")  # the game, the docs and the API reference
API_SAMPLE = ("index.html", "annotated.html")  # another project's class docs under /<id>/api/ (#334)
DOCS_SAMPLE = ("index.html",)  # another project's docs/ under /<id>/docs/ (#437), mkdocs' pages as AntHocNet's


def bar_of(site: str, page: str) -> str | None:
    """The page's top bar, made comparable: no current-place marker, no
    AntHocNet row, every internal link as the site path it resolves to."""
    with open(page, encoding="utf-8", errors="replace") as f:
        m = BAR.search(f.read())
    if not m:
        return None
    here = "/" + posixpath.dirname(os.path.relpath(page, site).replace(os.sep, "/"))

    def resolve(mm: re.Match) -> str:
        url = mm.group(2)
        if urlsplit(url).scheme or url.startswith("#"):
            return mm.group(0)
        path = posixpath.normpath(posixpath.join(here, url))
        return mm.group(1) + path + ("/" if url.endswith("/") and path != "/" else "") + mm.group(3)
    bar = re.sub(r' aria-current="(?:page|true)"', "", ROW2.sub("", m.group(0)))
    return LINK.sub(resolve, bar)


def not_built(site: str, f: str) -> bool:
    """True when `f` is under a pinned protocol's pages (/AntHocNet/, /ARA/) and this build has none of
    them: they are built from the protocol's own code, which a hub-only build (SKIP_ANTHOCNET) skips."""
    return any(f.startswith(d + os.sep) and not os.path.isdir(d) for d in (os.path.join(site, name) for name in lock.read()))


def check(site: str) -> list[str]:
    site = os.path.abspath(site)
    skip = os.path.join(site, "AntHocNet")
    # Another project's class docs (tools/project_api.py, #334): Doxygen's pages, sampled for the top bar
    # (API_SAMPLE) as AntHocNet's API is, not crawled one by one; they are noindex and in no sitemap.
    apis = sorted(os.path.join(site, n, "api") for n in os.listdir(site) if n != "AntHocNet"
                  and os.path.isfile(os.path.join(site, n, "api", "index.html")))
    # ... and its docs/ (tools/project_docs.py, #437): mkdocs' pages, sampled as AntHocNet's docs are.
    docs = sorted(os.path.join(site, n, "docs") for n in os.listdir(site) if n != "AntHocNet"
                  and os.path.isfile(os.path.join(site, n, "docs", "index.html")))
    errs: list[str] = []
    cache: dict[str, Page] = {}
    pages = []
    listed: list[str] = []  # the address of every page a sitemap must name
    for d, dirs, files in os.walk(site):
        if os.path.abspath(d).startswith(skip) or any(os.path.abspath(d) == a or os.path.abspath(d).startswith(a + os.sep) for a in apis + docs):
            dirs[:] = []
            continue
        pages += [os.path.join(d, f) for f in files if f.endswith(".html") and f != "404.html"]
    lost = os.path.join(site, "404.html")  # no page of the sitemap, but it names the same style sheets and scripts
    if os.path.isfile(lost):
        errs += check_assets(site, lost)
    for page in sorted(pages):
        rel = os.path.relpath(page, site)
        p = cache.setdefault(page, parse(page))
        for flag, what in ((p.lang, "<html lang>"), (p.title, "<title>"), (p.main, "<main>")):
            if not flag:
                errs.append(f"{rel}: no {what}")
        seen = set()
        for i in p.ids:
            if i in seen:
                errs.append(f"{rel}: duplicate id {i!r}")
            seen.add(i)
        errs += [f"{rel}: {e}" for e in generated(p)]
        if "http-equiv=\"refresh\"" not in open(page, encoding="utf-8").read():  # an old address has no head of its own
            errs += [f"{rel}: {e}" for e in head(p, site, rel)]
            errs += check_assets(site, page)
            if p.meta.get("robots") != "noindex":
                listed.append(address(rel))
        for link in p.links:
            f, frag = target(site, page, link)
            if f is None:
                continue
            if not f.startswith(site):
                errs.append(f"{rel}: {link} leaves the site")
                continue
            if not_built(site, f):
                continue  # SKIP_ANTHOCNET build: the protocols' pages are not there to check
            if not os.path.isfile(f):
                errs.append(f"{rel}: {link} -> missing {os.path.relpath(f, site)}")
                continue
            if frag and f.endswith(".html"):
                t = cache.setdefault(f, parse(f))
                if frag not in t.ids:
                    errs.append(f"{rel}: {link} -> no id {frag!r}")
    if not pages:
        errs.append("no pages found")
    errs += check_llms(site, skip)
    errs += check_places(site)
    errs += check_sitemap(site, skip, listed)
    errs += check_languages(site, {p: cache[p] for p in pages})
    # One top bar (#97): every page's, and AntHocNet's when that half is built; a translated page's (#37) as its own hub's.
    want, want_pt = (bar_of(site, h) if os.path.isfile(h) else None
                     for h in (os.path.join(site, "index.html"), os.path.join(site, translate_hub.LANG, "index.html")))
    redirects = {p for p in pages if 'http-equiv="refresh"' in open(p, encoding="utf-8").read()}
    sample = [os.path.join(skip, n) for n in AHN_SAMPLE] + [os.path.join(a, n) for a in apis for n in API_SAMPLE]
    sample += [os.path.join(a, n) for a in docs for n in DOCS_SAMPLE]
    for page in sorted(set(pages) - redirects) + sample:
        if not os.path.isfile(page):
            continue
        got = bar_of(site, page)
        rel = os.path.relpath(page, site)
        if got is None:
            errs.append(f"{rel}: no top bar")
        elif want is not None and got != (want_pt if rel.startswith(translate_hub.LANG + os.sep) else want):
            errs.append(f"{rel}: its top bar differs from the hub's")
        if page.startswith(skip + os.sep):
            # #29: the game, docs and API pages say where they live and what they are.
            p = cache.setdefault(page, parse(page))
            url = SITE + "/" + rel.replace(os.sep, "/").removesuffix("index.html")
            if p.rel.get("canonical") != url:
                errs.append(f"{rel}: canonical is {p.rel.get('canonical')!r}, expected {url}")
            if not p.meta.get("description"):
                errs.append(f"{rel}: no meta description")
            # AntHocNet's own check leaves its links to the site's other pages (/pipeline/, /duel/) unread (#113).
            for link in p.links:
                f, _ = target(site, page, link) if link.startswith("/") else (None, "")
                if f is not None and not not_built(site, f) and not os.path.isfile(f):
                    errs.append(f"{rel}: {link} -> missing {os.path.relpath(f, site)}")
    return errs


SITE = "https://swarm-routing.github.io"
MD_LINK = re.compile(r"\]\((https?://[^)\s]*)\)")


ASSET = re.compile(r'["\'](?:\.{0,2}/)*arena/([\w-]+\.(?:css|js))(?:\?([^"\']*))?["\']')


def check_assets(site: str, page: str) -> list[str]:
    """#34: a hub page names each style sheet and script of /arena/ by its content's hash, so none is served stale."""
    with open(page, encoding="utf-8") as f:
        named = set(ASSET.findall(f.read()))
    errs = []
    for name, v in sorted(named):
        path = os.path.join(site, "arena", name)
        if os.path.isfile(path):  # a missing one is a dead link, reported as that
            with open(path, "rb") as f:
                want = hashlib.sha256(f.read()).hexdigest()[:12]
            if v != f"v={want}":
                errs.append(f"{os.path.relpath(page, site)}: arena/{name} has ?{v or '(no version)'}, its content is v={want}")
    return errs


def check_search(site: str) -> list[str]:
    """/search.json (#35): every section it names is there, anchor included, every docs index too, within the size budget."""
    path = os.path.join(site, search_index.NAME)
    if not os.path.isfile(path):
        return [f"no {search_index.NAME}"]
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    errs = []
    cache: dict[str, Page] = {}
    for d in data["docs"]:
        f, frag = target(site, os.path.join(site, "index.html"), "/" + d["location"])
        if not os.path.isfile(f):
            errs.append(f"{search_index.NAME}: {d['location']} -> missing {os.path.relpath(f, site)}")
        elif frag and frag not in cache.setdefault(f, parse(f)).ids:
            errs.append(f"{search_index.NAME}: {d['location']} -> no id {frag!r}")
        if not d["title"]:
            errs.append(f"{search_index.NAME}: {d['location']} has no title")
    errs += [f"{search_index.NAME}: {b['at']} has no search index" for b in data["books"]
             if not os.path.isfile(os.path.join(site, b["at"], "search", "search_index.json"))]
    n = search_index.size(path)
    if n > search_index.BUDGET:
        errs.append(f"{search_index.NAME}: {n} bytes gzipped, over its budget of {search_index.BUDGET}")
    return errs


NAV = re.compile(r'<nav[^>]* aria-label="(All projects|Connected to|Previous and next project)">(.*?)</nav>', re.DOTALL)
PLACE = re.compile(r'<a href="\.\./\.\./projects/([^"/]+)/"([^>]*)>')


def check_places(site: str) -> list[str]:
    """The project pages reach each other (#31): each one's menu links every project and marks itself, "Connected
    to" goes both ways, and previous/next make one chain through all of them."""
    navs: dict[str, dict[str, list]] = {}
    top = os.path.join(site, "projects")
    for name in sorted(os.listdir(top)) if os.path.isdir(top) else []:
        page = os.path.join(top, name, "index.html")
        if os.path.isfile(page):
            with open(page, encoding="utf-8") as f:
                text = f.read()
            if 'http-equiv="refresh"' not in text:  # a renamed project's old address
                navs[name] = {label: PLACE.findall(body) for label, body in NAV.findall(text)}
    errs = []
    after: dict[str, str] = {}
    before: dict[str, list[str]] = {}
    for name, nav in navs.items():
        rel = f"projects/{name}/index.html"
        menu = nav.get("All projects", [])
        if sorted(n for n, _ in menu) != sorted(navs):
            errs.append(f"{rel}: its menu links {len(menu)} projects, the site has {len(navs)}")
        if [n for n, a in menu if 'aria-current="page"' in a] != [name]:
            errs.append(f"{rel}: its menu does not mark this page as the current one")
        for n, _ in nav.get("Connected to", []):
            if name not in [m for m, _ in navs.get(n, {}).get("Connected to", [])]:
                errs.append(f"{rel}: connected to {n}, which is not connected to it")
        for n, a in nav.get("Previous and next project", []):
            if 'rel="next"' in a:
                after[name] = n
            else:
                before.setdefault(name, []).append(n)
    for name in navs:
        want = [n for n in after if after[n] == name]
        if before.get(name, []) != want:
            errs.append(f"projects/{name}/index.html: its previous project is {before.get(name, [])}, but the next link to it is on {want}")
    first = [n for n in navs if n not in after.values()]
    seen: list[str] = []
    at = first[0] if len(first) == 1 else None
    while at in navs and at not in seen:
        seen.append(at)
        at = after.get(at)
    if navs and (len(seen) != len(navs) or at is not None):
        again = f", then {at} again" if at in seen else ""
        errs.append(f"projects/: previous/next do not make one chain through the {len(navs)} projects (it reaches {len(seen)}{again})")
    return errs


def check_llms(site: str, skip: str) -> list[str]:
    """What is wrong with the site's llms.txt and llms-full.txt (none: [])."""
    errs = []
    for name in ("llms.txt", "llms-full.txt"):
        f = os.path.join(site, name)
        if not os.path.isfile(f):
            errs.append(f"no {name}")
            continue
        with open(f, encoding="utf-8") as fh:
            text = fh.read()
        lines = [x for x in text.splitlines() if x.strip()]
        if len(lines) < 2 or not lines[0].startswith("# ") or not lines[1].startswith("> "):
            errs.append(f"{name}: does not open with a '# ' title and a '> ' summary")
        for link in MD_LINK.findall(text):
            if not (link == SITE or link.startswith(SITE + "/")):
                continue
            t, _ = target(site, os.path.join(site, "index.html"), link[len(SITE):] or "/")
            if not_built(site, t):
                continue  # SKIP_ANTHOCNET build
            if not os.path.isfile(t):
                errs.append(f"{name}: {link} -> missing {os.path.relpath(t, site)}")
    return errs


def address(rel: str) -> str:
    """The address of the page at `rel` (a path under the site): its directory for an index.html, else its
    own file (a protocol's experiment.html, #432)."""
    rel = rel.replace(os.sep, "/")
    if posixpath.basename(rel) == "index.html":
        here = posixpath.dirname(rel)
        return SITE + "/" + (here + "/" if here else "")
    return SITE + "/" + rel


def head(p: Page, site: str, rel: str) -> list[str]:
    """What is wrong with a hub page's <head> for a browser, a search engine and a link preview (#29; none: []).
    Every page: a description, an icon, theme-color. A page a search engine may index: a canonical link to its
    own address, Open Graph and Twitter tags, an og:image that is a file of this site, and JSON-LD that parses."""
    errs = [f"no {what}" for what, ok in (("meta description", p.meta.get("description")), ("icon", p.rel.get("icon")),
                                           ("theme-color", p.meta.get("theme-color"))) if not ok]
    if p.meta.get("robots") == "noindex":
        return errs + (["noindex, yet a canonical link"] if p.rel.get("canonical") else [])
    if "cite-t" in p.ids:  # a page that says how to cite a project says it to a reference manager too (#103)
        errs += [f"a cite block, yet no {k}" for k in ("citation_title", "citation_author") if not p.meta.get(k)]
    url = address(rel)
    if p.rel.get("canonical") != url:
        errs.append(f"canonical is {p.rel.get('canonical')!r}, expected {url}")
    errs += [f"no {k}" for k in ("og:title", "og:description", "og:type", "og:image", "twitter:card") if not p.meta.get(k)]
    if p.meta.get("og:url") != url:
        errs.append(f"og:url is {p.meta.get('og:url')!r}, expected {url}")
    image = p.meta.get("og:image") or ""
    if image and not (image.startswith(SITE + "/") and os.path.isfile(os.path.join(site, image[len(SITE) + 1:]))):
        errs.append(f"og:image {image} is not a file of this site")
    for text in p.ld:
        try:
            doc = json.loads(text)
        except ValueError as e:
            errs.append(f"JSON-LD does not parse: {e}")
            continue
        if not isinstance(doc, dict) or doc.get("@context") != "https://schema.org" or not doc.get("@type"):
            errs.append("JSON-LD without @context https://schema.org or without @type")
        elif doc.get("url") != url:
            errs.append(f"JSON-LD url is {doc.get('url')!r}, expected {url}")
    return errs


def check_languages(site: str, pages: dict[str, Page]) -> list[str]:
    """What is wrong with the translated pages (#37; none: []): a page under /pt-BR/ says it is Portuguese, and no
    other page does; a page with hreflang links names itself in its own language, and each page it names is there
    and names the same ones."""
    errs = []
    at = {address(os.path.relpath(f, site)): p for f, p in pages.items()}
    for url, p in sorted(at.items()):
        rel = url[len(SITE) + 1:] or "/"
        if (p.lang == translate_hub.LANG) != rel.startswith(translate_hub.LANG + "/"):
            errs.append(f"{rel}: <html lang> is {p.lang!r}")
        if p.pair and p.pair.get(p.lang) != url:
            errs.append(f"{rel}: hreflang {p.lang} is {p.pair.get(p.lang)!r}, expected its own address")
        for lang, to in p.pair.items():
            if to not in at:
                errs.append(f"{rel}: hreflang {lang} -> missing {to}")
            elif at[to].pair != p.pair:
                errs.append(f"{rel}: hreflang {lang} -> {to}, which does not name the same pages")
    return errs


LOC = re.compile(r"<loc>([^<]*)</loc>")


def check_sitemap(site: str, skip: str, listed: list[str]) -> list[str]:
    """What is wrong with robots.txt and the sitemaps (#29; none: []): robots.txt names /sitemap.xml, an index
    whose sitemaps are files of this site; together they name every page in `listed`, and nothing that is missing."""
    def read(name: str) -> str | None:
        f = os.path.join(site, name)
        if not os.path.isfile(f):
            return None
        with open(f, encoding="utf-8") as fh:
            return fh.read()
    errs = []
    robots = read("robots.txt")
    if robots is None or f"Sitemap: {SITE}/sitemap.xml" not in robots.splitlines():
        errs.append(f"robots.txt: {'missing' if robots is None else 'no line Sitemap: ' + SITE + '/sitemap.xml'}")
    index = read("sitemap.xml")
    if index is None:
        return errs + ["no sitemap.xml"]
    named: set[str] = set()
    for loc in LOC.findall(index):
        loc = html.unescape(loc)
        text = read(loc[len(SITE) + 1:]) if loc.startswith(SITE + "/") else None
        if text is None:
            errs.append(f"sitemap.xml: {loc} is not a file of this site")
            continue
        for u in map(html.unescape, LOC.findall(text)):
            named.add(u)
            t, _ = target(site, os.path.join(site, "index.html"), u[len(SITE):] or "/") if u == SITE or u.startswith(SITE + "/") else (None, "")
            if t is None:
                errs.append(f"{loc[len(SITE) + 1:]}: {u} is not an address of this site")
            elif not os.path.isfile(t) and not not_built(site, t):
                errs.append(f"{loc[len(SITE) + 1:]}: {u} -> missing {os.path.relpath(t, site)}")
    errs += [f"the sitemaps omit {u}" for u in sorted(set(listed) - named)]
    return errs


STATUSES = ("live", "building", "planned", "unknown")
ISSUES = re.compile(r"^https://github\.com/[^/]+/[^/]+/issues\b")


def generated(p: Page) -> list[str]:
    """What is wrong with a page's generated status fields (none: [])."""
    errs = [f"data-status {s!r} is not one of {', '.join(STATUSES)}" for s in p.statuses if s not in STATUSES]
    errs += [f"data-asof {d!r} is not a YYYY-MM-DD date" for d in p.asof if not re.match(r"^\d{4}-\d\d-\d\d$", d)]
    if any(s != "unknown" for s in p.statuses) and not p.asof:
        errs.append("a generated status without the date of its data (<time data-asof>)")
    if p.own is not None and not any(ISSUES.match(link) for link in p.own_links):
        errs.append("a project status that links no GitHub issues (its source)")
    return errs


def test_assets() -> None:
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "arena"))
        with open(os.path.join(d, "arena", "arena.css"), "w", encoding="utf-8") as f:
            f.write("a{}")
        v = hashlib.sha256(b"a{}").hexdigest()[:12]
        page = os.path.join(d, "index.html")
        for ref, ok in ((f'"../arena/arena.css?v={v}"', True), ('"arena/arena.css"', False), ('"/arena/arena.css?v=000000000000"', False),
                        ('"arena/arena.css?v=old"', False), (f'"arena/arena.css?{v}"', False),
                        (f'"./arena/arena.css?v={v}"', True)):
            with open(page, "w", encoding="utf-8") as f:
                f.write(f"<link href={ref}>")
            assert (check_assets(d, page) == []) == ok, (ref, check_assets(d, page))
        with open(os.path.join(d, "404.html"), "w", encoding="utf-8") as f:
            f.write('<link href="/arena/arena.css?v=000000000000">')
        assert any(e.startswith("404.html: arena/arena.css") for e in problems(d))


def test_places() -> None:
    def page(name, menu, near, prev, nxt):
        a = lambda n, x="": f'<a href="../../projects/{n}/"{x}>{n}</a>'  # noqa: E731
        m = "".join(a(n, ' aria-current="page"' if n == name else "") for n in menu)
        ends = (a(prev, ' rel="prev"') if prev else "") + (a(nxt, ' rel="next"') if nxt else "")
        return (f'<nav aria-label="All projects">{m}</nav><nav class="x" aria-label="Connected to">{"".join(map(a, near))}</nav>'
                f'<nav aria-label="Previous and next project">{ends}</nav>')
    def mislabelled(site):  # a current page that is not marked as one
        for name in good:
            p = os.path.join(site, "projects", name, "index.html")
            with open(p, encoding="utf-8") as f:
                text = f.read()
            with open(p, "w", encoding="utf-8") as f:
                f.write(text.replace('aria-current="page"', 'aria-current="false"'))
    good = {"A": ("ABC", "B", "", "B"), "B": ("ABC", "A", "A", "C"), "C": ("ABC", "", "B", "")}
    cases = [({}, None), ({"A": ("AB", "B", "", "B")}, "its menu links 2 projects"), ({"B": ("ABC", "", "A", "C")}, "not connected to it"),
             ({"B": ("ABC", "A", "A", "")}, "one chain"), ({"C": ("ABC", "", "A", "")}, "its previous project is ['A']"),
             ({"B": ("ABC", "A", "", "C")}, "its previous project is []"), ({"C": ("ABC", "", "B", "B")}, "B again"),
             ({"C": ("ABC", "", "B", "A")}, "one chain")]
    for change, why in cases:
        with tempfile.TemporaryDirectory() as d:
            for name, args in {**good, **change}.items():
                os.makedirs(os.path.join(d, "projects", name))
                with open(os.path.join(d, "projects", name, "index.html"), "w", encoding="utf-8") as f:
                    f.write(page(name, *args))
            os.makedirs(os.path.join(d, "projects", "old"))
            with open(os.path.join(d, "projects", "old", "index.html"), "w", encoding="utf-8") as f:
                f.write('<meta http-equiv="refresh" content="0; url=../A/">')
            got = check_places(d)
            assert (not got) if why is None else any(why in e for e in got), (why, got)
            if not change:
                mislabelled(d)
                assert len([e for e in check_places(d) if "does not mark this page" in e]) == 3


def test_search() -> None:
    """/search.json (#35): a good one passes; a dead page, anchor or docs index, a nameless section and an oversized file fail."""
    ok = {"location": "a/#x", "title": "X", "page": "A", "text": ""}
    cases = [({}, None), ({"docs": [{**ok, "location": "b/"}]}, "missing b/index.html"), ({"docs": [{**ok, "location": "a/#y"}]}, "no id 'y'"),
             ({"docs": [{**ok, "title": ""}]}, "has no title"), ({"books": [{"name": "D", "at": "D/docs/"}]}, "D/docs/ has no search index"),
             ({"docs": [{**ok, "text": os.urandom(search_index.BUDGET).hex()}]}, "over its budget")]
    for change, why in cases:
        with tempfile.TemporaryDirectory() as d:
            assert check_search(d) == ["no search.json"]
            os.makedirs(os.path.join(d, "a"))
            with open(os.path.join(d, "a", "index.html"), "w", encoding="utf-8") as f:
                f.write('<h1 id="x">X</h1>')
            with open(os.path.join(d, search_index.NAME), "w", encoding="utf-8") as f:
                json.dump({"docs": [ok], "books": [], **change}, f)
            got = check_search(d)
            assert (not got) if why is None else (len(got) == 1 and why in got[0]), (why, got)


def self_test() -> None:
    test_assets()
    test_search()
    test_places()
    # Every page carries the GTM loader (#494): main() fails on a page tools/gtm.py has not tagged.
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "AntHocNet", "api"))
        for rel in ("index.html", os.path.join("AntHocNet", "api", "index.html")):
            with open(os.path.join(d, rel), "w", encoding="utf-8") as f:
                f.write('<html lang="en"><head><title>t</title></head><main></main></html>')
        assert len(gtm.missing(d)) == 2 and all("0 GTM loaders" in e for e in gtm.missing(d)), gtm.missing(d)
        assert sum("GTM" in e for e in problems(d)) == 2, problems(d)
        gtm.tag(d)
        assert not any("GTM" in e for e in problems(d)), problems(d)
        # ... with the consent mode default before the loader (#499): a page without it, or with it after, fails.
        api = os.path.join(d, "AntHocNet", "api", "index.html")
        with open(api, encoding="utf-8") as f:
            text = f.read()
        for bad, why in ((text.replace(gtm.CONSENT, ""), "no consent mode default"),
                         (text.replace(gtm.CONSENT + "\n" + gtm.LOADER, gtm.LOADER + "\n" + gtm.CONSENT),
                          "does not come before the GTM loader")):
            with open(api, "w", encoding="utf-8") as f:
                f.write(bad)
            assert [e for e in problems(d) if "consent" in e] == [e for e in problems(d) if why in e] != [], problems(d)
        gtm.tag(d)
        assert not any("GTM" in e or "consent" in e for e in problems(d)), problems(d)
    # A page's own address: its directory for an index.html, its own file otherwise (#432).
    assert address("index.html") == SITE + "/" and address("ARA/index.html") == SITE + "/ARA/"
    assert address("ARA/experiment.html") == SITE + "/ARA/experiment.html", address("ARA/experiment.html")
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "a"))
        def bar(hub, ahn, on="", row2=""):
            return (f'<header class="ahn-bar" role="banner">\n  <div class="ahn-row">\n    <a href="{hub}">Colony Arena</a>'
                    f'<a href="{ahn}"{on}>Play</a><a href="https://e.org/">GitHub</a>\n  </div>\n{row2}</header>')
        row2 = '  <div class="ahn-row ahn-row2">\n    <a href="./docs/" aria-current="page">Lab</a>\n  </div>\n'
        def ahd(rel):  # the head of a page of AntHocNet's half (#29)
            return f'<meta name="description" content="d"><link rel="canonical" href="{SITE}/AntHocNet/{rel.removesuffix("index.html")}">'
        def hd(path, root, ld='{"@context":"https://schema.org","@type":"Thing","url":"URL"}'):  # a page's head (#29)
            url = f"{SITE}/{path}"
            return (f'<meta name="description" content="d"><link rel="icon" href="{root}og.png"><meta name="theme-color" content="c">'
                    f'<link rel="canonical" href="{url}"><meta property="og:title" content="t"><meta property="og:description" content="d">'
                    f'<meta property="og:type" content="website"><meta property="og:url" content="{url}">'
                    f'<meta property="og:image" content="{SITE}/og.png"><meta name="twitter:card" content="summary">'
                    f'<script type="application/ld+json">{ld.replace("URL", url)}</script>')
        def put(name, text):
            with open(os.path.join(d, name), "w") as f:
                f.write(text)
        put("og.png", "")
        put("robots.txt", f"User-agent: *\nAllow: /\n\nSitemap: {SITE}/sitemap.xml\n")
        put("sitemap.xml", f"<sitemapindex><sitemap><loc>{SITE}/sitemap-hub.xml</loc></sitemap></sitemapindex>")
        put("sitemap-hub.xml", f"<urlset><url><loc>{SITE}/</loc></url><url><loc>{SITE}/a/</loc></url></urlset>")
        ok = ('<html lang="en"><title>x</title>' + hd("", "./") + bar("./", "AntHocNet/")
              + '<main id="m"><a href="a/">a</a><a href="#m">m</a></main></html>')
        with open(os.path.join(d, "index.html"), "w") as f:
            f.write(ok)
        a_ok = ('<html lang="en"><title>a</title>' + hd("a/", "../") + bar("../", "../AntHocNet/", ' aria-current="page"')
                + '<main><a href="../#m">x</a><a href="/">r</a><a href="https://e.org/">e</a></main></html>')
        # The head (#29): each tag is required, the addresses are the page's own, the image and the sitemaps are files.
        cited = a_ok.replace("<main>", '<main id="cite-t">')
        for tag in ("citation_title", "citation_author"):
            cited = cited.replace("<title>a</title>", f'<title>a</title><meta name="{tag}" content="x">')
        seo = [(cited.replace('name="citation_author"', 'name="x"'), "a/index.html: a cite block, yet no citation_author"),
               (a_ok.replace('<meta name="description" content="d">', ""), "a/index.html: no meta description"),
               (a_ok.replace('<link rel="icon" href="../og.png">', ""), "a/index.html: no icon"),
               (a_ok.replace('<meta name="theme-color" content="c">', ""), "a/index.html: no theme-color"),
               (a_ok.replace(f'rel="canonical" href="{SITE}/a/"', f'rel="canonical" href="{SITE}/"'), "a/index.html: canonical is"),
               (a_ok.replace('<meta property="og:title" content="t">', ""), "a/index.html: no og:title"),
               (a_ok.replace('<meta name="twitter:card" content="summary">', ""), "a/index.html: no twitter:card"),
               (a_ok.replace(f'property="og:url" content="{SITE}/a/"', 'property="og:url" content="/a/"'), "a/index.html: og:url is"),
               (a_ok.replace(f"{SITE}/og.png", f"{SITE}/nope.png"), "og:image https://swarm-routing.github.io/nope.png is not a file"),
               (a_ok.replace(f"{SITE}/og.png", "https://e.org/og.png"), "og:image https://e.org/og.png is not a file"),
               (a_ok.replace('{"@context"', '{@context'), "a/index.html: JSON-LD does not parse"),
               (a_ok.replace('"@type":"Thing",', ""), "a/index.html: JSON-LD without"),
               (a_ok.replace(f'"url":"{SITE}/a/"', f'"url":"{SITE}/"'), "a/index.html: JSON-LD url is"),
               (a_ok.replace("<title>a</title>", '<title>a</title><meta name="robots" content="noindex">'), "noindex, yet a canonical link")]
        put(os.path.join("a", "index.html"), cited)
        assert not any("citation_" in e for e in check(d)), check(d)
        for text, want in seo:
            put(os.path.join("a", "index.html"), text)
            assert any(want in e for e in check(d)), (want, check(d))
        put(os.path.join("a", "index.html"), a_ok)
        maps = [("robots.txt", "User-agent: *\n", "robots.txt: no line Sitemap:"),
                ("sitemap.xml", f"<sitemapindex><sitemap><loc>{SITE}/gone.xml</loc></sitemap></sitemapindex>", "gone.xml is not a file of this site"),
                ("sitemap-hub.xml", f"<urlset><url><loc>{SITE}/</loc></url></urlset>", "the sitemaps omit https://swarm-routing.github.io/a/"),
                ("sitemap-hub.xml", f"<urlset><url><loc>{SITE}/</loc></url><url><loc>{SITE}/a/</loc></url><url><loc>{SITE}/b/</loc></url></urlset>",
                 "sitemap-hub.xml: https://swarm-routing.github.io/b/ -> missing b/index.html"),
                ("sitemap-hub.xml", f"<urlset><url><loc>{SITE}/</loc></url><url><loc>{SITE}/a/</loc></url><url><loc>https://e.org/</loc></url></urlset>",
                 "https://e.org/ is not an address of this site")]
        for name, text, want in maps:
            with open(os.path.join(d, name)) as f:
                keep = f.read()
            put(name, text)
            assert any(want in e for e in check(d)), (want, check(d))
            put(name, keep)
        # A page and its translation (#37): each names itself and the other.
        def lang_page(path, lang, *pair):
            p = Page()
            p.feed(f'<html lang="{lang}">' + "".join(f'<link rel="alternate" hreflang="{k}" href="{SITE}/{v}">' for k, v in pair))
            return os.path.join(d, path, "index.html"), p
        both = (("en", "a/"), ("pt-BR", "pt-BR/a/"))
        assert not check_languages(d, dict([lang_page("a", "en", *both), lang_page("pt-BR/a", "pt-BR", *both), lang_page("b", "en")]))
        for other, wrong in ((lang_page("pt-BR/a", "en", *both), "<html lang> is 'en'"),
                             (lang_page("pt-BR/a", "pt-BR"), "a/: hreflang pt-BR -> https://swarm-routing.github.io/pt-BR/a/, which does not"),
                             (lang_page("pt-BR/a", "pt-BR", both[0], ("pt-BR", "a/")), "pt-BR/a/: hreflang pt-BR is"),
                             (lang_page("b", "en"), "a/: hreflang pt-BR -> missing")):
            got = check_languages(d, dict([lang_page("a", "en", *both), other]))
            assert any(wrong in e for e in got), (wrong, got)
        os.rename(os.path.join(d, "sitemap.xml"), os.path.join(d, "s.xml"))
        assert "no sitemap.xml" in check(d), check(d)
        os.rename(os.path.join(d, "s.xml"), os.path.join(d, "sitemap.xml"))
        with open(os.path.join(d, "a", "index.html"), "w") as f:
            f.write('<html lang="en"><title>a</title>' + hd("a/", "../") + bar("../", "../AntHocNet/", ' aria-current="page"')
                    + '<main><a href="../#m">x</a><a href="/">r</a><a href="https://e.org/">e</a></main></html>')
        for name in ("llms.txt", "llms-full.txt"):
            with open(os.path.join(d, name), "w") as f:
                f.write(f"# X\n\n> x\n\n- [a]({SITE}/a/)\n- [g]({SITE}/AntHocNet/docs/)\n- [e](https://e.org/)\n")
        assert check(d) == [], check(d)
        with open(os.path.join(d, "llms.txt"), "w") as f:
            f.write(f"no title\n- [n]({SITE}/nope/)\n")
        os.remove(os.path.join(d, "llms-full.txt"))
        got = check(d)
        for want in ("llms.txt: does not open", "llms.txt: https://swarm-routing.github.io/nope/ -> missing nope/index.html",
                     "no llms-full.txt"):
            assert any(want in e for e in got), (want, got)
        for name in ("llms.txt", "llms-full.txt"):
            with open(os.path.join(d, name), "w") as f:
                f.write(f"# X\n\n> x\n\n- [a]({SITE}/a/)\n- [g]({SITE}/AntHocNet/docs/)\n")
        # AntHocNet's half: the same bar plus its own row, the hub root-absolute
        os.makedirs(os.path.join(d, "AntHocNet", "docs"))
        for rel, text in (("index.html", bar("/", "./", ' aria-current="page"', row2)),
                          ("docs/index.html", bar("/", "../", ' aria-current="true"', row2.replace("./docs/", "./")))):
            with open(os.path.join(d, "AntHocNet", rel), "w") as f:
                f.write(ahd(rel) + text)
        assert check(d) == [], check(d)
        with open(os.path.join(d, "AntHocNet", "docs", "index.html"), "w") as f:
            f.write(ahd("index.html") + bar("/", "../", "", row2).replace("Play", "Jogar"))
        with open(os.path.join(d, "AntHocNet", "workshop.html"), "w") as f:
            f.write("<html><body>no bar</body></html>")
        got = check(d)
        for want in ("AntHocNet/docs/index.html: its top bar differs from the hub's", "AntHocNet/workshop.html: no top bar",
                     # #29: a game, docs or API page names its own address and says what it is
                     f"AntHocNet/docs/index.html: canonical is '{SITE}/AntHocNet/', expected {SITE}/AntHocNet/docs/",
                     "AntHocNet/workshop.html: canonical is None", "AntHocNet/workshop.html: no meta description"):
            assert any(want in e for e in got), (want, got)
        shutil.rmtree(os.path.join(d, "AntHocNet"))
        # another project's docs/ (#437): mkdocs' pages, not crawled (no site head of theirs is required), their
        # index sampled for the top bar
        os.makedirs(os.path.join(d, "p", "docs", "adr"))
        put(os.path.join("p", "docs", "index.html"), '<html lang="en"><title>p</title>' + bar("../../", "../../AntHocNet/") + "</html>")
        put(os.path.join("p", "docs", "adr", "index.html"), "<html><title>no site head, no bar</title></html>")
        assert check(d) == [], check(d)
        put(os.path.join("p", "docs", "index.html"), "<html><title>p</title></html>")
        assert any("p/docs/index.html: no top bar" in e for e in check(d)), check(d)
        shutil.rmtree(os.path.join(d, "p"))
        # a redirect (an old address) must land on a page; it needs no top bar of its own
        os.makedirs(os.path.join(d, "old"))
        stub = '<html lang="en"><title>o</title><meta http-equiv="refresh" content="0; url={}"><main></main></html>'
        with open(os.path.join(d, "old", "index.html"), "w") as f:
            f.write(stub.format("../a/"))
        assert check(d) == [], check(d)
        with open(os.path.join(d, "old", "index.html"), "w") as f:
            f.write(stub.format("../gone/"))
        assert any("old/index.html: ../gone/ -> missing gone/index.html" in e for e in check(d)), check(d)
        shutil.rmtree(os.path.join(d, "old"))
        with open(os.path.join(d, "a", "index.html"), "w") as f:
            f.write('<html><title>a</title><main id="x"><i id="x"></i><a href="../nope/">n</a>'
                    '<a href="../#zz">z</a></main></html>')
        got = check(d)
        for want in ("no <html lang>", "duplicate id 'x'", "missing nope/index.html", "no id 'zz'", "a/index.html: no top bar"):
            assert any(want in e for e in got), (want, got)
        # the generated status fields
        t = '<time data-asof datetime="2026-11-13">2026-11-13</time>'
        src = '<a href="https://github.com/o/r/issues?q=label%3Aepic">epics</a>'
        cases = [
            (f'<p class="status" data-status="building">x {src}</p>{t}<i data-status="planned"></i>', None),
            ('<p class="status" data-status="unknown"><a href="https://github.com/o/r/issues">i</a></p>', None),
            ('<i data-status="unknown"></i>', None),  # no data: no date to show
            (f'<i data-status="live"></i>{src}', "without the date"),
            (f'<i data-status="done"></i>{t}', "'done' is not one of"),
            ('<i data-status="live"></i><time data-asof datetime="yesterday">y</time>', "not a YYYY-MM-DD date"),
            (f'<p class="status" data-status="live">x <a href="https://github.com/o/r">repo</a></p>{t}', "links no GitHub issues"),
            # an issues link elsewhere on the page is not the status's source
            (f'<p class="status" data-status="live">x</p>{src}{t}', "links no GitHub issues"),
        ]
        for body, want in cases:
            with open(os.path.join(d, "a", "index.html"), "w") as f:
                f.write(f'<html lang="en"><title>a</title>{hd("a/", "../")}<main>{body}</main></html>')
            got = [e for e in check(d) if "top bar" not in e]  # the bar has its own case above
            assert (got == []) if want is None else any(want in e for e in got), (body, want, got)
    print("check_hub.py self-test: ok")


def problems(site: str) -> list[str]:
    """check(), the search index (#35) and the GTM loader on every page of the site (#494)."""
    return check(site) + check_search(site) + gtm.missing(site)


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    errs = problems(argv[0])
    for e in errs:
        print(e, file=sys.stderr)
    print(f"check_hub.py: {'FAIL, ' + str(len(errs)) + ' problems' if errs else 'ok'}")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
