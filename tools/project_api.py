#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""A pinned C++ project's class docs at /<name>/api/ (#334).

    python3 tools/project_api.py <name> <checkout> <tag> <site-dir>
    python3 tools/project_api.py --self-test

<checkout> is the project at the commit protocols.lock or projects.lock pins.
Its Doxyfile is the one its .github/org-sync.toml names (`doxyfile`), else
docs/api/Doxyfile, as swarm-routing/.github's reusable-doxygen.yml reads it;
doxygen runs it from the checkout's root with PROJECT_VERSION=<tag>,
overriding only where the HTML goes. A project with no Doxyfile at its pin is
skipped with a warning: the build stays green (#334).

Each page then gets the site's one top bar and shell (render_hub.topbar, the
assets under /arena/), the site's icons, and `noindex`: Doxygen's pages are a
reference to browse, not pages to list (the project space links the index).
AntHocNet's /AntHocNet/api/ is built by its own build-pages.sh and is not
touched here.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_hub  # noqa: E402

DEFAULT = "docs/api/Doxyfile"


def doxyfile(checkout: str) -> str | None:
    """The project's Doxyfile, relative to its root: org-sync.toml's `doxyfile`, else docs/api/Doxyfile; None
    when that file is not in the checkout."""
    rel = DEFAULT
    toml = os.path.join(checkout, ".github", "org-sync.toml")
    if os.path.isfile(toml):
        try:
            with open(toml, "rb") as f:
                rel = tomllib.load(f).get("doxyfile", DEFAULT)  # a top-level key, as org_sync.py reads it
        except tomllib.TOMLDecodeError as e:
            print(f"::warning::project_api.py: {toml}: {e}; looking for {DEFAULT}")
        if not isinstance(rel, str):
            return None
    root = os.path.realpath(checkout)
    path = os.path.realpath(os.path.join(root, rel))
    if not path.startswith(root + os.sep):
        return None  # a path out of the checkout is not a Doxyfile of it
    return rel if os.path.isfile(path) else None


def run_doxygen(checkout: str, rel: str, tag: str, out: str) -> str:
    """Doxygen on the project's own Doxyfile, the output settings last (the last assignment wins), as the
    org's reusable-doxygen.yml; returns the HTML directory."""
    with open(os.path.join(checkout, rel), encoding="utf-8", errors="replace") as f:
        conf = f.read()
    conf += (f"\nOUTPUT_DIRECTORY = {out}\nHTML_OUTPUT = html\nGENERATE_HTML = YES\nGENERATE_LATEX = NO\n"
             f"WARN_LOGFILE = {os.path.join(out, 'warnings.log')}\n")
    os.makedirs(out, exist_ok=True)
    r = subprocess.run(["doxygen", "-"], input=conf, text=True, cwd=checkout, capture_output=True,
                       env={**os.environ, "PROJECT_VERSION": tag}, check=False)
    html = os.path.join(out, "html")
    if r.returncode or not os.path.isfile(os.path.join(html, "index.html")):
        sys.exit(f"project_api.py: doxygen failed on {rel} ({r.returncode}): {r.stderr.strip()[-400:]}")
    return html


def dress(page: str, name: str) -> str:
    """One Doxygen page under the site's top bar and shell, two levels below the site root."""
    root = "../../"
    head = render_hub.seo("", "", root, None, None)  # icons, theme-color, noindex
    head += "".join(f'<link rel="stylesheet" href="{root}arena/{c}">\n' for c in ("tokens.css", "shell.css"))
    head += f'<script src="{root}arena/theme.js"></script>\n'
    if "</head>" not in page or not re.search(r"<body[^>]*>", page):
        raise ValueError("no </head> or <body>")
    page = page.replace("</head>", head + "</head>", 1)
    bar = render_hub.topbar(root, "projects")
    crumb = (f'<div class="ahn-crumbbar"><nav class="ahn-crumb" aria-label="Breadcrumb"><ol><li><a href="{root}">Colony Arena</a></li>'
             f'<li><a href="{root}{render_hub.PROJECTS}/{render_hub.E(name)}/">{render_hub.E(name)}</a></li>'
             '<li><span aria-current="page">API reference</span></li></ol></nav></div>')
    page = re.sub(r"(<body[^>]*>)", lambda m: m.group(1) + "\n" + bar + "\n" + crumb + "\n", page, count=1)
    # initBar() wires the bar's day/night button (initTheme) as the hub's pages do; loading shell.js alone does not
    shell = f'<script type="module">import {{ initBar }} from "{root}arena/shell.js"; initBar();</script>\n'
    return page.replace("</body>", shell + "</body>", 1)


def build(name: str, checkout: str, tag: str, site: str) -> bool:
    """/<name>/api/ in `site`; False (and a warning) when the project has no Doxyfile at its pin."""
    rel = doxyfile(checkout)
    if rel is None:
        print(f"::warning::project_api.py: {name} has no Doxyfile at its pin ({tag}); /{name}/api/ is not built")
        return False
    dest = os.path.join(site, name, "api")
    with tempfile.TemporaryDirectory() as tmp:
        # A copy outside the site's build/: the org's Doxyfiles exclude */build/*, and the site keeps its
        # checkouts under build/src/, where every input would match that pattern.
        src = os.path.join(tmp, "src", name)
        shutil.copytree(checkout, src, ignore=shutil.ignore_patterns(".git"), symlinks=True)
        html = run_doxygen(src, rel, tag, os.path.join(tmp, "out"))
        shutil.rmtree(dest, ignore_errors=True)
        shutil.copytree(html, dest)
    pages = 0
    for d, _, files in os.walk(dest):
        for f in files:
            if f.endswith(".html"):
                p = os.path.join(d, f)
                with open(p, encoding="utf-8", errors="replace") as fh:
                    text = fh.read()
                with open(p, "w", encoding="utf-8") as fh:
                    fh.write(dress(text, name))
                pages += 1
    print(f"project_api.py: /{name}/api/ from {rel} at {tag}, {pages} pages")
    return True


def self_test() -> None:
    with tempfile.TemporaryDirectory() as d:
        repo = os.path.join(d, "proj")
        os.makedirs(os.path.join(repo, ".github"))
        assert doxyfile(repo) is None, "no Doxyfile is None"
        os.makedirs(os.path.join(repo, "docs", "api"))
        with open(os.path.join(repo, DEFAULT), "w") as f:
            f.write("PROJECT_NAME = p\n")
        assert doxyfile(repo) == DEFAULT
        with open(os.path.join(repo, ".github", "org-sync.toml"), "w") as f:
            f.write('doxyfile = "api/Doxyfile"\n[settings]\nhomepage = "x"\n')
        assert doxyfile(repo) is None, "the named Doxyfile is missing"
        os.makedirs(os.path.join(repo, "api"))
        with open(os.path.join(repo, "api", "Doxyfile"), "w") as f:
            f.write("PROJECT_NAME = p\n")
        assert doxyfile(repo) == "api/Doxyfile"
        with open(os.path.join(repo, ".github", "org-sync.toml"), "w") as f:
            f.write("doxyfile = 'api/Doxyfile'\n")  # TOML's literal string
        assert doxyfile(repo) == "api/Doxyfile"
        with open(os.path.join(repo, ".github", "org-sync.toml"), "w") as f:
            f.write('[review]\ndoxyfile = "api/Doxyfile"\n')  # not the top-level key: the default
        assert doxyfile(repo) == DEFAULT
        with open(os.path.join(repo, ".github", "org-sync.toml"), "w") as f:
            f.write('doxyfile = "api/Doxyfile\n')  # not TOML: a warning, the default
        assert doxyfile(repo) == DEFAULT
        with open(os.path.join(repo, ".github", "org-sync.toml"), "w") as f:
            f.write("doxyfile = 3\n")
        assert doxyfile(repo) is None, "a doxyfile that is not a path"
        with open(os.path.join(repo, ".github", "org-sync.toml"), "w") as f:
            f.write('doxyfile = "../outside/Doxyfile"\n')
        assert doxyfile(repo) is None, "a Doxyfile outside the checkout"
        # no Doxyfile: a warning, nothing built, no failure
        assert build("p", os.path.join(d, "empty"), "v1", os.path.join(d, "site")) is False
    page = '<html><head><title>X</title></head><body class="b"><div id="top"></div></body></html>'
    out = dress(page, "swarm-core")
    assert out.count('class="ahn-bar"') == 1 and 'name="robots" content="noindex"' in out
    assert out.index('<body class="b">') < out.index('class="ahn-bar"') < out.index('<div id="top">')
    assert 'href="../../projects/swarm-core/"' in out and 'href="../../arena/tokens.css"' in out and "arena/shell.js" in out
    try:
        dress("<p>no head</p>", "x")
    except ValueError:
        pass
    else:
        raise AssertionError("a page with no head was dressed")
    print("project_api.py self-test: ok")


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    build(*argv)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
