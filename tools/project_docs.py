#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""A pinned project's docs/ at /<name>/docs/ (#437), as AntHocNet's are at /AntHocNet/docs/.

    python3 tools/project_docs.py <name> <checkout> <ref> <owner/repo> <site-dir>
    python3 tools/project_docs.py --self-test

<checkout> is the project at the commit protocols.lock or projects.lock pins,
and <ref> that commit (build-site.sh passes it), where links out of docs/ point.
Its docs/ is rendered by mkdocs-material (AntHocNet's pinned version) from a
config written here: the projects keep no mkdocs.yml of their own, and the org
documentation standard (swarm-routing/.github#1043) gives every repository the
same docs/README.md map, which becomes the index. A project without
docs/README.md at its pin is skipped with a warning: the build stays green.

The pages wear the game's docs theme: the shell's Material override
(site/anthocnet/shell/mkdocs/, which drops Material's tabs) and docs.css (which
hides Material's header and maps its colours to the site's tokens); then each
page gets the site's one top bar (render_hub.topbar), a breadcrumb and the shell
(/arena/). A link out of docs/ (to ../core/x.h, say) cannot be served from the
site, so it becomes the file on GitHub at the pinned commit; this file is also the
mkdocs hook that does it (on_page_markdown: inline links with or without a
title or <angle brackets>, and reference definitions; fenced and inline code
are left byte for byte).

AntHocNet's /AntHocNet/docs/ is built by its own build-pages.sh and is not
touched here.
"""
from __future__ import annotations

import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_hub  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
THEME = os.path.join(ROOT, "site", "anthocnet", "shell", "mkdocs")
SITE = "https://swarm-routing.github.io/"
# the hook's inputs (mkdocs loads this file as a module; build() sets them for its run)
ENV_REPO, ENV_REF = "PROJECT_DOCS_REPO", "PROJECT_DOCS_REF"
FENCE = re.compile(r" {0,3}(`{3,}|~{3,})")  # a line that opens a fenced block (matched at its start)
TICKS = re.compile(r"`+")  # a run of backticks: an inline code span opens and closes on runs of the same length
# A link's destination: inline `](dest "title")` / `](<dest>)`, or a reference definition `[id]: dest "title"`.
INLINE = re.compile(r"(\]\(\s*<?)([^)\s<>]+)(>?(?:\s+(?:\"[^\"]*\"|'[^']*'|\([^)]*\)))?\s*\))")
REFDEF = re.compile(r"^( {0,3}\[[^\]\n]+\]:[ \t]*<?)([^\s<>]+)", re.M)


def config(name: str, docs_dir: str) -> dict:
    """The mkdocs config: AntHocNet's theme and extensions, the project's own name and repository; no nav, so
    mkdocs lists the pages from the tree, with docs/README.md as the index."""
    return {
        "site_name": f"{name} docs",
        "site_url": f"{SITE}{name}/docs/",
        # no repo_url: Material would ask api.github.com for the repository's facts on every page, for a header
        # docs.css hides; the project space links the repository
        "docs_dir": docs_dir,
        "hooks": [os.path.abspath(__file__)],
        "theme": {"name": "material", "custom_dir": THEME, "font": False,
                  "features": ["navigation.sections", "navigation.top", "content.code.copy", "toc.follow"],
                  "palette": [{"media": "(prefers-color-scheme: light)", "scheme": "default"},
                              {"media": "(prefers-color-scheme: dark)", "scheme": "slate"}]},
        "markdown_extensions": ["tables", {"toc": {"permalink": True}}, "admonition", "attr_list", "md_in_html",
                                "pymdownx.superfences"],
    }


def outside(target: str, page: str, repo: str, ref: str) -> str:
    """A link target from the page at docs-relative path `page`: unchanged inside docs/, else the file on GitHub at
    `ref`. Absolute URLs, anchors and mail links are unchanged."""
    if re.match(r"^[a-z][a-z0-9+.-]*:", target, re.I) or target.startswith(("#", "/")):
        return target
    path, _, frag = target.partition("#")
    if not path:
        return target
    in_repo = posixpath.normpath(posixpath.join("docs", posixpath.dirname(page), path))
    if in_repo == "docs" or in_repo.startswith("docs/"):
        return target
    if in_repo.startswith(".."):
        return target  # out of the repository too: left as it is (mkdocs reports it)
    kind, slash = ("tree", "/") if path.endswith("/") else ("blob", "")
    return f"https://github.com/{repo}/{kind}/{ref}/{in_repo}{slash}" + (f"#{frag}" if frag else "")


def rewrite(markdown: str, page: str, repo: str, ref: str) -> str:
    """Every link destination in `markdown` (the docs-relative file `page`) through outside(); code untouched."""
    def links(text: str) -> str:
        text = INLINE.sub(lambda m: m.group(1) + outside(m.group(2), page, repo, ref) + m.group(3), text)
        return REFDEF.sub(lambda m: m.group(1) + outside(m.group(2), page, repo, ref), text)
    out, at = [], 0
    for start, end in code(markdown):
        out += [links(markdown[at:start]), markdown[start:end]]
        at = end
    return "".join(out + [links(markdown[at:])])


def code(markdown: str) -> list[tuple[int, int]]:
    """Where the code is, as (start, end) offsets in order: fenced blocks (``` or ~~~, to the closing fence of
    the same character and at least the same length, or the end) and inline spans (a run of backticks to the
    next run of the same length). One pass over the lines and one over the backtick runs: no backtracking."""
    spans, prose, pos, fence = [], [], 0, None
    for line in markdown.splitlines(keepends=True):
        end = pos + len(line)
        if fence:
            indent = len(line) - len(line.lstrip(" "))  # spaces only: a tab is 4 columns, past the limit
            body = line[indent:].rstrip(" \t\r\n")
            if indent <= 3 and body and set(body) == {fence[0]} and len(body) >= len(fence):
                spans.append((spans.pop()[0], end))
                fence = None
            else:
                spans[-1] = (spans[-1][0], end)
        elif m := FENCE.match(line):
            fence = m.group(1)
            spans.append((pos, end))
        else:
            if prose and prose[-1][1] == pos:
                prose[-1] = (prose[-1][0], end)
            else:
                prose.append((pos, end))
        pos = end
    for start, end in prose:
        runs = list(TICKS.finditer(markdown, start, end))
        i = 0
        while i < len(runs):
            n = len(runs[i].group(0))
            close = next((j for j in range(i + 1, len(runs)) if len(runs[j].group(0)) == n), None)
            if close is None:
                i += 1  # a run with no partner is literal backticks
                continue
            spans.append((runs[i].start(), runs[close].end()))
            i = close + 1
    return sorted(spans)


def on_page_markdown(markdown: str, page, config, files) -> str:
    """mkdocs' hook, before mkdocs resolves links to its own pages: the destinations are still as written,
    relative to the source file."""
    repo, ref = os.environ.get(ENV_REPO), os.environ.get(ENV_REF)
    if not repo or not ref:
        return markdown
    return rewrite(markdown, page.file.src_uri, repo, ref)


def dress(page: str, name: str, root: str) -> str:
    """One mkdocs page under the site's top bar and shell; `root` is the relative path to the site root."""
    head = "".join(f'<link rel="stylesheet" href="{root}arena/{c}">\n' for c in ("tokens.css", "shell.css", "docs.css"))
    head += f'<script src="{root}arena/theme.js"></script>\n'
    if "</head>" not in page or not re.search(r"<body[^>]*>", page):
        raise ValueError("no </head> or <body>")
    page = page.replace("</head>", head + "</head>", 1)
    bar = render_hub.topbar(root, "projects")
    crumb = (f'<div class="ahn-crumbbar"><nav class="ahn-crumb" aria-label="Breadcrumb"><ol><li><a href="{root}">Colony Arena</a></li>'
             f'<li><a href="{root}{render_hub.PROJECTS}/{render_hub.E(name)}/">{render_hub.E(name)}</a></li>'
             '<li><span aria-current="page">Documentation</span></li></ol></nav></div>')
    page = re.sub(r"(<body[^>]*>)", lambda m: m.group(1) + "\n" + bar + "\n" + crumb + "\n", page, count=1)
    # initPage(), as AntHocNet's docs: the bar (day/night, which also sets Material's scheme, and the menu), its
    # search, and Material's scrolling tables and code reachable by keyboard (axe scrollable-region-focusable)
    shell = f'<script type="module">import {{ initPage }} from "{root}arena/shell.js"; initPage();</script>\n'
    return page.replace("</body>", shell + "</body>", 1)


def build(name: str, checkout: str, ref: str, repo: str, site: str) -> bool:
    """/<name>/docs/ in `site`; False (and a warning) when the project has no docs/README.md at its pin."""
    if not os.path.isfile(os.path.join(checkout, "docs", "README.md")):
        print(f"::warning::project_docs.py: {name} has no docs/README.md at its pin ({ref[:12]}); /{name}/docs/ is not built")
        return False
    dest = os.path.join(site, name, "docs")
    with tempfile.TemporaryDirectory() as tmp:
        docs = os.path.join(tmp, "docs")
        shutil.copytree(os.path.join(checkout, "docs"), docs, symlinks=False)
        for lost, kept in clashes(docs):
            print(f"::warning::project_docs.py: {repo}: docs/{lost} is not published: docs/{kept} has the same address")
        cfg = os.path.join(tmp, "mkdocs.yml")
        with open(cfg, "w", encoding="utf-8") as f:
            json.dump(config(name, docs), f, indent=1)  # JSON is YAML
        env = dict(os.environ, **{ENV_REPO: repo, ENV_REF: ref}, NO_MKDOCS_2_WARNING="1")
        out = os.path.join(tmp, "site")
        subprocess.run(["mkdocs", "build", "-q", "-f", cfg, "--site-dir", out], check=True, env=env)
        os.remove(os.path.join(out, "404.html"))  # the site has one /404.html (#32)
        shutil.rmtree(dest, ignore_errors=True)
        shutil.copytree(out, dest)
    pages = 0
    for d, _, files in os.walk(dest):
        root = os.path.relpath(site, d).replace(os.sep, "/") + "/"
        for f in files:
            if f.endswith(".html"):
                p = os.path.join(d, f)
                with open(p, encoding="utf-8", errors="replace") as fh:
                    text = fh.read()
                with open(p, "w", encoding="utf-8") as fh:
                    fh.write(dress(text, name, root))
                pages += 1
    print(f"project_docs.py: /{name}/docs/ from docs/ at {ref[:12]}, {pages} pages")
    return True


def clashes(docs: str) -> list[tuple[str, str]]:
    """The pages mkdocs writes to one address, as (lost, kept) paths under `docs`: x.md beside x/README.md or
    x/index.md. mkdocs says nothing and the second replaces the first (AntHocNet's benchmarks.md, #35)."""
    out = []
    for d, _, files in os.walk(docs):
        page = d + ".md"
        kept = next((f for f in ("index.md", "README.md") if f in files), None)
        if d != docs and kept and os.path.isfile(page):
            out.append((os.path.relpath(page, docs).replace(os.sep, "/"), os.path.relpath(os.path.join(d, kept), docs).replace(os.sep, "/")))
    return sorted(out)


def self_test() -> None:
    with tempfile.TemporaryDirectory() as d:
        for f in ("README.md", "a.md", "a/README.md", "a/b.md", "a/b/index.md", "a/b/README.md", "c/README.md", "d.md", "d/e.md"):
            os.makedirs(os.path.dirname(os.path.join(d, f)), exist_ok=True)
            open(os.path.join(d, f), "w", encoding="utf-8").close()
        assert clashes(d) == [("a.md", "a/README.md"), ("a/b.md", "a/b/index.md")], clashes(d)
    r, t = "o/p", "v1"
    for target, page, want in (
        ("fidelity.md", "README.md", "fidelity.md"),
        ("adr/", "README.md", "adr/"),
        ("../README.md#x", "adr/0001.md", "../README.md#x"),          # still inside docs/
        ("../core/x.h", "README.md", "https://github.com/o/p/blob/v1/core/x.h"),
        ("../../LICENSING.md#a", "adr/0001.md", "https://github.com/o/p/blob/v1/LICENSING.md#a"),
        ("../core/", "README.md", "https://github.com/o/p/tree/v1/core/"),
        ("https://doi.org/10.1/x", "README.md", "https://doi.org/10.1/x"),
        ("mailto:a@b", "README.md", "mailto:a@b"),
        ("#top", "README.md", "#top"),
        ("/abs", "README.md", "/abs"),
        ("../../x", "README.md", "../../x"),                           # out of the repository: left alone
    ):
        got = outside(target, page, r, t)
        assert got == want, (target, page, got)
    gh = "https://github.com/o/p/blob/v1/core/"
    # every link form, in and out of docs/; code (fenced, inline) byte for byte
    md = ("See [core](../core/x.h) and [titled](../core/t.h \"Header\") and [angle](<../core/a.h>) and [map](README.md)"
          " and ![i](img.png) and `[code](../core/c.h)` and ``a `[x](../core/d.h)` b``.\n\n"
          "[ref]: ../core/r.h \"Ref\"\n  [in]: fidelity.md\n\n"
          "```md\n[fenced](../core/f.h)\n[fr]: ../core/g.h\n```\n\n"
          "~~~~\n[tilde](../core/h.h)\n~~~~\nafter [z](../core/z.h)\n")
    want = (f"See [core]({gh}x.h) and [titled]({gh}t.h \"Header\") and [angle](<{gh}a.h>) and [map](README.md)"
            " and ![i](img.png) and `[code](../core/c.h)` and ``a `[x](../core/d.h)` b``.\n\n"
            f"[ref]: {gh}r.h \"Ref\"\n  [in]: fidelity.md\n\n"
            "```md\n[fenced](../core/f.h)\n[fr]: ../core/g.h\n```\n\n"
            f"~~~~\n[tilde](../core/h.h)\n~~~~\nafter [z]({gh}z.h)\n")
    os.environ[ENV_REPO], os.environ[ENV_REF] = r, t
    try:
        class P:
            class file:
                src_uri = "README.md"
        out = on_page_markdown(md, P, None, None)
    finally:
        del os.environ[ENV_REPO], os.environ[ENV_REF]
    assert out == want, out
    assert rewrite("```\n[open](../core/o.h)\n", "README.md", r, t) == "```\n[open](../core/o.h)\n"  # an unclosed fence
    # a shorter fence does not close a longer one; a lone backtick is literal, so the link after it is a link
    md2 = "````\n```\n[in](../core/i.h)\n````\na ` b [out](../core/o.h) `` c [x](../core/x.h)\n"
    assert rewrite(md2, "README.md", r, t) == md2.replace("(../core/o.h)", f"({gh}o.h)").replace("(../core/x.h)", f"({gh}x.h)")
    assert code("x `a` y ``b ` c`` z") == [(2, 5), (8, 17)], code("x `a` y ``b ` c`` z")
    # a tab before a closing marker is indentation past 3 columns: it does not close the fence (CommonMark)
    md3 = "~~~text\n\t~~~\n[example](../core/x.h)\n~~~\nafter [z](../core/z.h)\n"
    assert rewrite(md3, "README.md", r, t) == md3.replace("(../core/z.h)", f"({gh}z.h)"), rewrite(md3, "README.md", r, t)
    assert on_page_markdown(md, P, None, None) == md, "no repo, no rewrite"
    page = '<html><head><title>X</title></head><body dir="ltr"><div class="md-container"></div></body></html>'
    out = dress(page, "ARA", "../../../")
    assert out.count('class="ahn-bar"') == 1 and 'href="../../../arena/docs.css"' in out, out
    assert 'href="../../../projects/ARA/"' in out and "initPage();" in out and out.index("ahn-bar") < out.index("md-container")
    try:
        dress("<p>no head</p>", "ARA", "../")
        raise AssertionError("a page with no head was dressed")
    except ValueError:
        pass
    cfg = config("ARA", "/x/docs")
    assert cfg["site_url"] == "https://swarm-routing.github.io/ARA/docs/" and cfg["theme"]["custom_dir"] == THEME
    assert "repo_url" not in cfg  # no api.github.com request from the pages
    assert os.path.isfile(os.path.join(THEME, "main.html")), THEME
    with tempfile.TemporaryDirectory() as d:  # no docs/README.md: a warning, nothing built, no failure
        os.makedirs(os.path.join(d, "p", "docs"))
        assert build("p", os.path.join(d, "p"), "v1", r, os.path.join(d, "site")) is False
        assert not os.path.exists(os.path.join(d, "site", "p"))
    print("project_docs.py self-test: ok")


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) == 5 and re.fullmatch(r"[A-Za-z0-9-]+", argv[0]) and re.fullmatch(r"[\w.-]+/[\w.-]+", argv[3]):
        build(*argv)
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
