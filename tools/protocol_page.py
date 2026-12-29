#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""A protocol's play page from the game shell (ADR-0002 items 4 and 7).

The page at /<Name>/ is the shell under site/anthocnet/site/ (its index.html,
css/, js/ and i18n/) with three things of the protocol's own:

  * js/protocol.js      site/<name>/site/js/protocol.js, in place of the shell's
  * <name>.js, .wasm    the protocol's module, built from its own core/ at the
                        commit protocols.lock pins (site/<name>/CMakeLists.txt)
  * its words           site/<name>/site/i18n/<lang>.json, put under "<name>" in
                        the page's copy of the shell's i18n/<lang>.json

index.html is the shell's with every block between <!--AHN-ONLY--> and
<!--/AHN-ONLY--> left out (the modes that are AntHocNet's: campaign, drills,
bench, ns-3 kit, the results and source links, the game's icon), the hub's top bar, and the
head a hub page has (canonical, Open Graph, icons). A block marked
<!--AHN-ONLY trails--> (the pheromone overlay, the strongest route, the
watched destination) stays when the built module says it reports routes,
which it does once the pinned core can be read without changing it. Blocks
marked <!--AHN-ONLY docs--> and <!--AHN-ONLY api--> (the footer's links) stay
when <out-dir>/docs/ and <out-dir>/api/ are there: tools/project_docs.py and
tools/project_api.py write them first, and this script keeps them (#437). The title and the
description are the protocol's own strings from i18n/en.json, so they are
written once. Nothing here names a protocol but the argument.

experiment.html is the shell's experiment page made the same way (ADR-0002
item 8, #432): its title and description are the protocol's own
"experiment.*" strings, and the ns-3 kit's card is an AHN-ONLY block; the page
builds its form from the module's tunables().

Every protocol page plays offline (#436, the maintainer's option (a)): it keeps
the <!--AHN-ONLY offline--> blocks (the manifest link, js/offline.js), gets a
manifest.webmanifest of its own and the game's sw.js, scoped to /<Name>/, with
this page's files, build id and cache name ("<name>-game-") filled in, as
site-manifest.py fills it for /AntHocNet/.

Last, it writes <out-dir>/size-report.json (as site-manifest.py does for
/AntHocNet/; "precached" lists what the worker caches) and stops the build when
the page is over its own line in site/anthocnet/size-budget.json (ADR-0002 item 4).

Usage:  protocol_page.py <Name> <module-dir> <out-dir>   write <out-dir> (emptied first)
        protocol_page.py --self-test
"""
import gzip
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_hub  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHELL = os.path.join(ROOT, "site", "anthocnet", "site")
ASSETS = os.path.join(ROOT, "site", "anthocnet", "shell")
BUDGET = os.path.join(ROOT, "site", "anthocnet", "size-budget.json")  # data, one line per module (ADR-0002 item 4)
STRIP = os.path.join(ROOT, "site", "anthocnet", "tools", "strip-comments.mjs")  # run by Node, on the built page
# A block of the shell that is AntHocNet's; with a word after ONLY, one any protocol's page keeps when it
# has that: "trails" is the module reporting routes (its inspect(), ADR-0002 item 7).
ONLY = re.compile(r"[ \t]*<!--AHN-ONLY(?: (\w+))?-->\n?(.*?)<!--/AHN-ONLY-->\n", re.DOTALL)
IMPORT = "import createAntHocNet from '../anthocnet.js';"
# What app.js looks up by id on every protocol's page: a block dropped by mistake fails here, not in a browser.
NEEDED = ("view", "map", "world", "seed", "lang", "step", "hub", "hubPlay", "tools", "inspBody", "inspHint", "worldBlurb",
          "worldHonest", "legend", "log", "news", "toast", "clock", "stDelivered", "stDropped", "stBudget",
          "health", "healthBar", "share", "toExperiment", "reset", "rotL", "rotR", "zoomIn", "zoomOut", "center", "ovLinks", "ovLabels",
          "logHello", "logData", "logAnts", "logRoutes", "mapTitle", "worldTitle", "menuMore", "hud", "dock", "campaign")
TRAILS = ("ovRoute", "ovPheromone", "watch", "stRoutes")  # the controls of a page whose module reports routes
# What experiment.js looks up by id on every protocol's page (#432); the ns-3 kit's card is AntHocNet's.
EXPERIMENT = ("expForm", "expWorld", "expProto", "expParam", "expDoc", "expValues", "expAdd", "expAddValue", "expAddBtn",
              "expDefault", "expSeeds", "expTime", "expRun", "expStatus", "expProgress", "expHonest", "expMetrics", "expSub",
              "expCoreNote", "expChanges", "expChangesText", "expUnchange", "expPlot", "expKey", "expTableBox", "expTable", "expLink", "expCopy", "expCsv", "expKeepSay")
# Each page a protocol gets from the shell: its file, the i18n scope of its title and description, the ids its script reads.
PAGES = {"index": ("index.html", "ui", NEEDED), "experiment": ("experiment.html", "experiment", EXPERIMENT)}


def words(name: str, lang: str = "en") -> dict:
    """The protocol's own strings in `lang`: site/<name>/site/i18n/<lang>.json. They live beside the
    protocol, not in the shell's files, so AntHocNet's game downloads no other protocol's words."""
    path = os.path.join(ROOT, "site", name.lower(), "site", "i18n", f"{lang}.json")
    if not os.path.isfile(path):
        sys.exit(f"protocol_page.py: {os.path.relpath(path, ROOT)} is missing: {name} has no words in {lang}")
    with open(path, encoding="utf-8") as f:
        scope = json.load(f)
    if not scope:
        sys.exit(f"protocol_page.py: {os.path.relpath(path, ROOT)} is empty")
    return scope


def languages(name: str, out: str) -> None:
    """The page's i18n/<lang>.json: the shell's strings with the protocol's own under "<name>", the scope
    its protocol.js names (i18n.js reads '<scope>.<key>' before '<key>'). Every language says the same keys."""
    low = name.lower()
    keys = sorted(k for k, _ in flat(words(name)))
    for file in sorted(os.listdir(os.path.join(SHELL, "i18n"))):
        lang = file.removesuffix(".json")
        own = words(name, lang)
        if sorted(k for k, _ in flat(own)) != keys:
            diff = sorted(set(keys) ^ {k for k, _ in flat(own)})
            sys.exit(f"protocol_page.py: site/{low}/site/i18n/{file} and en.json differ in their keys: {', '.join(diff)}")
        with open(os.path.join(SHELL, "i18n", file), encoding="utf-8") as f:
            strings = json.load(f)
        if low in strings:
            sys.exit(f'protocol_page.py: the shell\'s i18n/{file} has a "{low}" key of its own')
        strings[low] = own
        with open(os.path.join(out, "i18n", file), "w", encoding="utf-8") as f:
            json.dump(strings, f, ensure_ascii=False, separators=(",", ":"))


def flat(scope: dict, prefix: str = "") -> list[tuple[str, str]]:
    """A scope's strings as (key, text) pairs: {"ui": {"title": "x"}} is [("ui.title", "x")]."""
    out = []
    for k, v in scope.items():
        out += flat(v, f"{prefix}{k}.") if isinstance(v, dict) else [(prefix + k, v)]
    return out


def page(html: str, name: str, has: frozenset = frozenset(), kind: str = "index") -> str:
    """The shell's index.html (or, with kind="experiment", its experiment.html, #432) as `name`'s page;
    `has` names what its module has ("trails"). Fails on a shell it no longer understands."""
    file, scope, needed = PAGES[kind]

    def need(ok: bool, what: str) -> None:
        if not ok:
            sys.exit(f"protocol_page.py: the shell's {file} changed: {what}")
    own = words(name)
    title, desc = own.get(scope, {}).get("title"), own.get(scope, {}).get("description")
    need(bool(title and desc), f'no "{scope}.title" or "{scope}.description" in site/{name.lower()}/site/i18n/en.json')
    need(html.count("<!--AHN-ONLY") == html.count("<!--/AHN-ONLY-->"), "an <!--AHN-ONLY--> block that is not closed")
    html, dropped = ONLY.subn(lambda m: m.group(2) if m.group(1) in has else "", html)
    need(dropped > 0 and "AHN-ONLY" not in html, "no <!--AHN-ONLY--> block, or one that is not closed")
    for pattern, text in ((rf'(<title data-i18n="{scope}\.title">).*?(</title>)', title),
                          (rf'(<meta name="description" data-i18n-attr="content:{scope}\.description" content=").*?(">)', desc)):
        html, n = re.subn(pattern, lambda m: m.group(1) + render_hub.E(text) + m.group(2), html, count=1, flags=re.DOTALL)
        need(n == 1, f"no {pattern}")
    # The breadcrumb: the site, this protocol's project page, this page.
    need(html.count('href="/projects/AntHocNet/"') == 2, "the breadcrumb's two links to the project page")
    html = html.replace('href="/projects/AntHocNet/"', f'href="/projects/{name}/"')
    # The protocol's own words, written into the markup too: what a reader without scripts and a
    # crawler see is what the page shows once its strings load.
    for key, text in flat(own):
        html = re.sub(rf'(data-i18n="{re.escape(key)}"[^>]*>)[^<]*(<)', lambda m: m.group(1) + render_hub.E(text) + m.group(2), html)
        html = re.sub(rf'(<(\w+)[^>]*data-i18n-html="{re.escape(key)}"[^>]*>).*?(</\2>)', lambda m: m.group(1) + text + m.group(3),
                      html, flags=re.DOTALL)
    need(html.count("<!--AHN-TOPBAR-->") == 1, "the top bar's marker")
    html = html.replace("<!--AHN-TOPBAR-->", render_hub.topbar("../"))
    sheet = '<link rel="stylesheet" href="css/learn.css">'
    need(html.count(sheet) == 1, "the style sheet link")
    # The head of a hub page (#29), then the tokens before the page's own sheet; theme.js is a
    # plain script, so the page never paints in the wrong theme.
    head = render_hub.seo(title, desc, "../", f"{name}/" + ("" if kind == "index" else file), None)
    head += '<link rel="stylesheet" href="shell/tokens.css"><link rel="stylesheet" href="shell/shell.css">\n  ' + sheet
    head += '\n  <script src="shell/theme.js"></script>'
    html = html.replace(sheet, head)
    rest = re.sub(r'<header class="ahn-bar".*?</header>', "", html, flags=re.DOTALL)
    need("AntHocNet" not in rest and "anthocnet" not in rest, "AntHocNet is named outside an AHN-ONLY block")
    for i in needed + (TRAILS if kind == "index" and "trails" in has else ()):
        need(f'id="{i}"' in html, f'id="{i}" is gone, and its script reads it')
    return html


def module_has(glue: str) -> frozenset:
    """What the built module says it has, asked of the module itself (in Node): "trails" when its inspect()
    reports routes. The page follows the protocol's pinned core, with nothing typed here."""
    ask = ("import(process.argv[1]).then(({ default: create }) => create())"
           ".then((M) => console.log(JSON.stringify({ trails: !!M.trails })))")
    # A file URL, encoded: a "#" or a "?" in the path is part of the path, not a fragment or a query.
    r = subprocess.run(["node", "-e", ask, pathlib.Path(os.path.abspath(glue)).as_uri()], capture_output=True, text=True, check=False)
    if r.returncode:
        sys.exit(f"protocol_page.py: the module {glue} did not load in Node: {r.stderr.strip()}")
    return frozenset(k for k, v in json.loads(r.stdout).items() if v)


def strip_comments(*paths: str) -> None:
    """Take the comments out of the page's scripts, as AntHocNet's build-site.sh does (#647); needs the emsdk."""
    if subprocess.run(["node", STRIP, *paths]).returncode:
        sys.exit("protocol_page.py: the comments of the page's scripts were not removed (above)")


def build(name: str, module: str, out: str, strip=strip_comments) -> None:
    low = name.lower()
    own = os.path.join(ROOT, "site", low, "site", "js", "protocol.js")
    for f in (own, os.path.join(module, f"{low}.js"), os.path.join(module, f"{low}.wasm")):
        if not os.path.isfile(f):
            sys.exit(f"protocol_page.py: {f} is missing")
    # The page's own files are written afresh; the project's docs/ and api/ beside them (#334, #437) are kept.
    keep = ("api", "docs")
    if os.path.isdir(out):
        for entry in os.listdir(out):
            path = os.path.join(out, entry)
            if entry in keep and os.path.isdir(path):
                continue
            shutil.rmtree(path) if os.path.isdir(path) and not os.path.islink(path) else os.remove(path)
    os.makedirs(os.path.join(out, "css"))
    shutil.copyfile(os.path.join(SHELL, "css", "learn.css"), os.path.join(out, "css", "learn.css"))
    shutil.copytree(os.path.join(SHELL, "js"), os.path.join(out, "js"))
    os.makedirs(os.path.join(out, "i18n"))
    languages(name, out)
    os.makedirs(os.path.join(out, "shell"))
    for a in render_hub.SHELL_ASSETS:
        shutil.copyfile(os.path.join(ASSETS, a), os.path.join(out, "shell", a))
    shutil.copyfile(own, os.path.join(out, "js", "protocol.js"))
    # The module and its glue arrive as a pair: both URLs carry the WASM's hash (as AntHocNet's build-site.sh).
    with open(os.path.join(module, f"{low}.wasm"), "rb") as f:
        wasm = f.read()
    v = hashlib.sha256(wasm).hexdigest()[:12]
    with open(os.path.join(out, f"{low}.wasm"), "wb") as f:
        f.write(wasm)
    with open(os.path.join(module, f"{low}.js"), encoding="utf-8") as f:
        glue = f.read()
    if f"{low}.wasm" not in glue:
        sys.exit(f"protocol_page.py: {low}.js does not name {low}.wasm")
    with open(os.path.join(out, f"{low}.js"), "w", encoding="utf-8") as f:
        f.write(glue.replace(f"{low}.wasm", f"{low}.wasm?v={v}"))
    engine = os.path.join(out, "js", "engine.js")
    with open(engine, encoding="utf-8") as f:
        src = f.read()
    if src.count(IMPORT) != 1:
        sys.exit("protocol_page.py: engine.js no longer imports the module as expected")
    with open(engine, "w", encoding="utf-8") as f:
        f.write(src.replace(IMPORT, f"import createAntHocNet from '../{low}.js?v={v}';"))
    has = module_has(os.path.join(module, f"{low}.js"))
    has |= {d for d in keep if os.path.isfile(os.path.join(out, d, "index.html"))}  # the footer links them (#437)
    has |= {"offline"}  # every protocol page plays offline (#436): its manifest link and offline.js
    with open(os.path.join(SHELL, "index.html"), encoding="utf-8") as f:
        html = page(f.read(), name, has)
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)
    # The experiment page (ADR-0002 item 8, #432): the same runs on this page's module.
    shutil.copyfile(os.path.join(SHELL, "css", "experiment.css"), os.path.join(out, "css", "experiment.css"))
    with open(os.path.join(SHELL, "experiment.html"), encoding="utf-8") as f:
        html = page(f.read(), name, has, kind="experiment")
    with open(os.path.join(out, "experiment.html"), "w", encoding="utf-8") as f:
        f.write(html)
    print(f"protocol_page.py: /{name}/ in {out} (module {low}.wasm, {len(wasm) // 1024} KiB, v={v}; "
          f"it has: {', '.join(sorted(has)) or 'no routes to show'})")
    strip(os.path.join(out, "js"), os.path.join(out, "shell"))  # before offline(): the build id is the files' hash
    precached = offline(name, out, v)
    strip(os.path.join(out, "sw.js"))
    size_report(low, out, precached=precached)


def shell_files(out: str) -> tuple[list[str], list[str]]:
    """The page's own files, as paths under `out`: what a first visit downloads, and the languages other than
    English, fetched on use (#428). The project's docs/ and api/ beside the page are not the page (#437)."""
    now, later = [], []
    for root, dirs, names in os.walk(out):
        if root == out:
            dirs[:] = sorted(d for d in dirs if d not in ("api", "docs"))
        for n in sorted(names):
            rel = os.path.relpath(os.path.join(root, n), out).replace(os.sep, "/")
            if rel != "size-report.json":
                (later if rel.startswith("i18n/") and rel != "i18n/en.json" else now).append(rel)
    return now, later


def offline(name: str, out: str, v: str) -> list[str]:
    """Offline play (#436, the maintainer's option (a)): the page's own service worker, scoped to /<Name>/, and
    its web manifest. sw.js is the game's (site/anthocnet/site/sw.js) with this page's files, build id and cache
    name filled in, as site-manifest.py fills it for /AntHocNet/: the cache is "<name>-game-<build>", so no page's
    worker deletes another's cache. Returns what it precaches (the module under its ?v= URL)."""
    low = name.lower()
    own = words(name).get("ui", {})
    manifest = {"name": f"{name} — Colony Arena", "short_name": name, "description": own.get("description", ""),
                "start_url": "./", "scope": "./", "display": "standalone",
                "background_color": render_hub.token("bg"), "theme_color": render_hub.token("accent"),
                "icons": [{"src": "../arena/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any"}]}
    with open(os.path.join(out, "manifest.webmanifest"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    with open(os.path.join(SHELL, "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    if any(k not in sw for k in ("'__AHN_BUILD__'", "__AHN_SHELL__", "__AHN_LAZY__", "'__AHN_CACHE__'")):
        sys.exit("protocol_page.py: the shell's sw.js changed: a placeholder is missing")
    now, lazy = shell_files(out)
    h = hashlib.sha256()
    for rel in now + lazy:
        with open(os.path.join(out, rel), "rb") as f:
            h.update(rel.encode() + b"\0" + f.read())  # every file, so any change is a new build
    # sw.js is written after this list, so it is not in it: the browser fetches a worker itself, never from its cache
    urls = [f"{r}?v={v}" if r in (f"{low}.js", f"{low}.wasm") else r for r in now]
    sw = (sw.replace("'__AHN_BUILD__'", json.dumps(h.hexdigest()[:12])).replace("__AHN_SHELL__", json.dumps(urls))
          .replace("__AHN_LAZY__", json.dumps(lazy)).replace("'__AHN_CACHE__'", json.dumps(f"{low}-game-")))
    with open(os.path.join(out, "sw.js"), "w", encoding="utf-8") as f:
        f.write(sw)
    return urls


def size_report(low: str, out: str, budget: dict | None = None, precached: list[str] | None = None) -> dict:
    """Write <out>/size-report.json and stop the build when the page is over its line in size-budget.json.

    The same report as AntHocNet's site-manifest.py writes for /AntHocNet/ (ADR-0002 item 4, #431): every file
    the page publishes counts, but a language other than English (listed under on_use): a viewer fetches it on
    top of English when they pick it, or when their browser asks for it first, as /AntHocNet/'s shell also leaves
    it out (#428). The page has no service worker, so the total is what a first visit in English can download
    at most; the HTML is measured before stamp_build.py adds its build marker (a few dozen bytes per page)."""
    if budget is None:
        with open(BUDGET, encoding="utf-8") as f:
            lines = json.load(f)["modules"]
        if low not in lines:
            sys.exit(f"protocol_page.py: {os.path.relpath(BUDGET, ROOT)} has no line for {low}")
        budget = lines[low]
    def row(rel: str) -> dict:
        with open(os.path.join(out, rel), "rb") as f:
            data = f.read()
        return {"file": rel, "bytes": len(data), "gzip": len(gzip.compress(data, 9, mtime=0))}
    now, on_use = shell_files(out)
    rows, later = [row(r) for r in now], [row(r) for r in on_use]
    raw, gz = sum(r["bytes"] for r in rows), sum(r["gzip"] for r in rows)
    report = {"files": len(rows), "raw_bytes": raw, "gzip_bytes": gz,
              "budget_raw_kb": budget["raw_kb"], "budget_gzip_kb": budget["gzip_kb"],
              "largest": sorted(rows, key=lambda r: (-r["bytes"], r["file"]))[:8],
              "by_gzip": sorted(rows, key=lambda r: (-r["gzip"], r["file"])),
              "on_use": sorted(later, key=lambda r: r["file"]),
              # what the page's service worker precaches (#436): the first visit's files, sw.js itself aside
              "precached": precached if precached is not None else []}
    with open(os.path.join(out, "size-report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)
    print(f"protocol_page.py: /{os.path.basename(os.path.normpath(out))}/ {len(rows)} files, {raw / 1024:.0f} KB raw / "
          f"{gz / 1024:.0f} KB gzipped (budget {budget['raw_kb']} / {budget['gzip_kb']} KB)")
    over = [f"raw {raw / 1024:.0f} KB > {budget['raw_kb']} KB"] if raw > budget["raw_kb"] * 1024 else []
    over += [f"gzip {gz / 1024:.0f} KB > {budget['gzip_kb']} KB"] if gz > budget["gzip_kb"] * 1024 else []
    if over:
        top = "".join(f"\n  {r['bytes'] / 1024:7.1f} KB  {r['gzip'] / 1024:6.1f} KB gz  {r['file']}" for r in report["largest"])
        sys.exit(f"protocol_page.py: the page is over its download budget ({low} in "
                 f"{os.path.relpath(BUDGET, ROOT)}): {'; '.join(over)}{top}\n"
                 "Shrink it, or raise its line in a commit that says why (#428: evidence first).")
    return report


def self_test() -> None:
    """The real shell, as ARA's page: what must hold without a browser."""
    with open(os.path.join(SHELL, "index.html"), encoding="utf-8") as f:
        shell = f.read()
    html = page(shell, "ARA")
    own = words("ARA")
    assert f"<title data-i18n=\"ui.title\">{render_hub.E(own['ui']['title'])}</title>" in html, html[:400]
    assert f'<link rel="canonical" href="{render_hub.SITE}/ARA/">' in html and 'property="og:title"' in html
    assert html.count('class="ahn-bar"') == 1 and "ahn-row2" not in html and 'href="../AntHocNet/"' in html
    assert 'href="/projects/ARA/"' in html and "AHN-" not in html
    assert f">{render_hub.E(own['ui']['hub']['intro'])}</p>" in html and f">{own['ui']['inspHint']}</p>" in html, "its own words in the markup"
    assert 'data-i18n="crumb.project">ARA</a>' in html
    assert "Field guide" not in html, "a page with no docs beside it names no Field guide (its ui.mapHelp)"
    for gone in ('id="missionWin"', 'id="benchWin"', 'id="kitExport"', 'id="hubCampaign"', 'id="ovPheromone"',
                 'href="docs/', 'href="api/', "manifest.webmanifest", "offline.js", "<noscript>"):
        assert gone not in html, gone
    assert html.index("shell/tokens.css") < html.index("css/learn.css") < html.index("shell/theme.js")
    # A module that reports routes keeps the trail controls, and only those.
    for i in TRAILS:
        assert f'id="{i}"' not in html, i
    with_trails = page(shell, "ARA", frozenset({"trails"}))
    assert all(f'id="{i}"' in with_trails for i in TRAILS) and 'id="kitExport"' not in with_trails and "AHN-" not in with_trails
    # A page with its project's docs/ and api/ beside it links them in its footer, and nothing more of AntHocNet's (#437).
    with_docs = page(shell, "ARA", frozenset({"docs", "api"}))
    assert 'href="docs/"' in with_docs and 'href="api/"' in with_docs and "AHN-" not in with_docs
    assert 'href="docs/benchmarks/"' not in with_docs and "github.com/swarm-routing/AntHocNet" not in with_docs
    assert 'href="api/"' not in page(shell, "ARA", frozenset({"docs"})), "the API link only with api/"
    # Offline play (#436): the manifest link and the worker's registration, and nothing else of AntHocNet's.
    off = page(shell, "ARA", frozenset({"offline"}))
    assert 'href="manifest.webmanifest"' in off and "js/offline.js" in off and 'href="img/icon.svg"' not in off and "AHN-" not in off
    # The experiment page (#432): the protocol's own title, no ns-3 kit card, no offline shell, no AntHocNet.
    with open(os.path.join(SHELL, "experiment.html"), encoding="utf-8") as f:
        exp_shell = f.read()
    exp = page(exp_shell, "ARA", kind="experiment")
    exp_title = own["experiment"]["title"]
    assert f"<title data-i18n=\"experiment.title\">{render_hub.E(exp_title)}</title>" in exp, exp[:400]
    assert f'<link rel="canonical" href="{render_hub.SITE}/ARA/experiment.html">' in exp and 'href="/projects/ARA/"' in exp
    for gone in ('id="expKit"', 'id="expCmd"', 'id="expTake"', "offline.js", "manifest.webmanifest", "AHN-"):
        assert gone not in exp, gone
    assert all(f'id="{i}"' in exp for i in EXPERIMENT) and "css/experiment.css" in exp
    try:
        page(exp_shell.replace('id="expRun"', 'id="x"'), "ARA", kind="experiment")
    except SystemExit as e:
        assert "the shell's experiment.html changed" in str(e) and "expRun" in str(e), e
    else:
        raise AssertionError("an experiment page without its run button was accepted")
    # A shell it no longer understands is refused, not guessed at.
    for broken in (shell.replace("<!--/AHN-ONLY-->", "", 1), shell.replace("<!--AHN-TOPBAR-->", ""),
                   shell.replace('id="inspBody"', 'id="x"'), shell.replace("<!--AHN-ONLY-->\n  <noscript>", "  <noscript>")):
        try:
            page(broken, "ARA")
        except SystemExit as e:
            assert "the shell's index.html changed" in str(e), e
        else:
            raise AssertionError("a broken shell was accepted")
    try:
        words("NoSuchProtocol")
    except SystemExit as e:
        assert "NoSuchProtocol has no words in en" in str(e), e
    else:
        raise AssertionError("a protocol with no strings was accepted")
    # The page's language files: the shell's strings, and the protocol's own under its scope, in every language.
    with tempfile.TemporaryDirectory() as out:
        os.makedirs(os.path.join(out, "i18n"))
        languages("ARA", out)
        for file in os.listdir(os.path.join(SHELL, "i18n")):
            with open(os.path.join(out, "i18n", file), encoding="utf-8") as f:
                merged = json.load(f)
            with open(os.path.join(SHELL, "i18n", file), encoding="utf-8") as f:
                shell_words = json.load(f)
            assert "ara" not in shell_words, "the shell carries no protocol's words"
            assert merged.pop("ara") == words("ARA", file.removesuffix(".json")) and merged == shell_words, file
    # The whole page, from a stand-in module: a glue that loads in Node and says what it has, and a .wasm of any bytes.
    with tempfile.TemporaryDirectory() as tmp:
        module, out = os.path.join(tmp, "a module#1"), os.path.join(tmp, "ARA")  # a path Node must not read as a fragment
        stripped = []

        def strip(*paths: str) -> None:  # the real one needs the emsdk; its own --self-test runs after the build
            assert all(os.path.exists(p) for p in paths), paths
            stripped.extend(os.path.relpath(p, out) for p in paths)
        os.makedirs(module)
        try:
            build("ARA", module, out, strip)
        except SystemExit as e:
            assert "ara.js is missing" in str(e), e
        else:
            raise AssertionError("a module directory with no module was accepted")
        with open(os.path.join(module, "ara.wasm"), "wb") as f:
            f.write(b"\0asm stand-in")
        v = hashlib.sha256(b"\0asm stand-in").hexdigest()[:12]
        glue = os.path.join(module, "ara.js")
        with open(glue, "w", encoding="utf-8") as f:
            f.write("export default async () => ({ trails: 1 });\n")
        try:
            build("ARA", module, out, strip)
        except SystemExit as e:
            assert "ara.js does not name ara.wasm" in str(e), e
        else:
            raise AssertionError("a glue that does not name its .wasm was accepted")
        with open(glue, "w", encoding="utf-8") as f:
            f.write("const wasm = 'ara.wasm';\nexport default async () => ({ trails: 1, wasm });\n")
        # the project's docs/ beside the page (#437), written before it, and an old file of the page's own
        os.makedirs(os.path.join(out, "docs"), exist_ok=True)
        with open(os.path.join(out, "docs", "index.html"), "w", encoding="utf-8") as f:
            f.write("<html>docs " + "x" * 4096 + "</html>")
        with open(os.path.join(out, "stale.txt"), "w", encoding="utf-8") as f:
            f.write("from an older page")
        build("ARA", module, out, strip)
        assert os.path.isfile(os.path.join(out, "docs", "index.html")) and not os.path.exists(os.path.join(out, "stale.txt"))
        assert stripped == ["js", "shell", "sw.js"], stripped
        for file in ("index.html", "ara.wasm", "css/learn.css", "js/app.js", "i18n/en.json", "shell/tokens.css"):
            assert os.path.isfile(os.path.join(out, file)), file
        with open(os.path.join(out, "ara.js"), encoding="utf-8") as f:
            assert f"'ara.wasm?v={v}'" in f.read(), "the glue asks for the .wasm by its hash"
        with open(os.path.join(out, "js", "engine.js"), encoding="utf-8") as f:
            engine = f.read()
        assert f"import createAntHocNet from '../ara.js?v={v}';" in engine and IMPORT not in engine
        with open(os.path.join(out, "js", "protocol.js"), encoding="utf-8") as f, \
                open(os.path.join(ROOT, "site", "ara", "site", "js", "protocol.js"), encoding="utf-8") as own_js:
            assert f.read() == own_js.read(), "the page's protocol.js is ARA's own"
        with open(os.path.join(out, "index.html"), encoding="utf-8") as f:
            built = f.read()
        assert all(f'id="{i}"' in built for i in TRAILS), "a module that reports routes gets the trail controls"
        assert 'href="docs/"' in built and 'href="api/"' not in built, "the footer links the docs/ beside it, no api/"
        # Offline (#436): its own worker and manifest, the game's sw.js filled with this page's files and cache name.
        assert 'href="manifest.webmanifest"' in built and "js/offline.js" in built
        with open(os.path.join(out, "sw.js"), encoding="utf-8") as f:
            sw = f.read()
        assert "__AHN_" not in sw and "const PREFIX = \"ara-game-\";" in sw, sw[:600]
        shell_list = json.loads(re.search(r"const SHELL = (\[.*?\]);", sw).group(1))
        assert f"ara.wasm?v={v}" in shell_list and f"ara.js?v={v}" in shell_list and "index.html" in shell_list
        assert "sw.js" not in shell_list and not any(x.startswith("docs/") for x in shell_list), shell_list
        assert json.loads(re.search(r"const LAZY = (\[.*?\]);", sw).group(1)) and "i18n/en.json" in shell_list
        with open(os.path.join(out, "manifest.webmanifest"), encoding="utf-8") as f:
            mf = json.load(f)
        assert mf["short_name"] == "ARA" and mf["scope"] == "./" and mf["icons"][0]["src"] == "../arena/icon.svg", mf
        # The size report (#431): English counts, another language is on use; over its line, the build stops.
        with open(os.path.join(out, "size-report.json"), encoding="utf-8") as f:
            report = json.load(f)
        counted = {r["file"] for r in report["by_gzip"]}
        assert {"index.html", "ara.wasm", "i18n/en.json"} <= counted and "size-report.json" not in counted, counted
        assert not any(c.startswith("docs/") for c in counted), "the docs beside the page are not the page's download"
        assert report["on_use"] and all(r["file"].startswith("i18n/") and r["file"] != "i18n/en.json" for r in report["on_use"])
        assert report["raw_bytes"] == sum(r["bytes"] for r in report["by_gzip"]) and report["files"] == len(counted)
        assert report["precached"] == shell_list and "sw.js" in counted, "the report lists the precache; the worker is downloaded"
        for line, why in (({"raw_kb": 0, "gzip_kb": 10**6}, "raw"), ({"raw_kb": 10**6, "gzip_kb": 0}, "gzip")):
            try:
                size_report("ara", out, line)
            except SystemExit as e:
                assert "over its download budget" in str(e) and f"{why} " in str(e), e
            else:
                raise AssertionError(f"a page over its {why} line was accepted")
        try:
            size_report("nosuch", out)
        except SystemExit as e:
            assert "has no line for nosuch" in str(e), e
        else:
            raise AssertionError("a module with no line in size-budget.json was accepted")
        with open(glue, "w", encoding="utf-8") as f:
            f.write("throw new Error('ara.wasm would not load');\n")
        try:
            build("ARA", module, out, strip)
        except SystemExit as e:
            assert "did not load in Node" in str(e), e
        else:
            raise AssertionError("a module that does not load was accepted")
    # Every protocol with a page has its own line, and AntHocNet's (site-manifest.py) is there too.
    with open(BUDGET, encoding="utf-8") as f:
        lines = json.load(f)["modules"]
    pages = {d for d in os.listdir(os.path.join(ROOT, "site"))
             if os.path.isfile(os.path.join(ROOT, "site", d, "site", "js", "protocol.js"))}
    assert pages and pages | {"anthocnet"} <= set(lines), (pages, sorted(lines))
    print("protocol_page.py self-test: ok")


def main(argv) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    build(*argv)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
