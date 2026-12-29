#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Duel mode at /duel/ (#100): two protocols on the same world and seed, side by side.

    python3 tools/duel_page.py --self-test

render_hub.py calls write(out, pins) after the protocol pages are built, so the
duel lists every protocol whose play page this build has (protocols.lock's
names, ADR-0002 item 5: no protocol is special-cased here). For each it reads,
from that built page, the module URL its js/engine.js imports
(<name>.js?v=<hash>): the duel loads the very file the play page ships, and the
same js/protocol.js. It adds the pinned commit and tag (protocols.lock) and the
fidelity sheet: /<Name>/docs/fidelity/ when this build has it (#437), else
docs/fidelity.md on GitHub at the pin.

The page is a hub page (render_hub.page: head, top bar, footer) whose body holds
those facts as JSON, the two fields and the one control bar; site/duel/duel.js
runs it with the game's renderer (site/anthocnet/site/js/iso.js, copied
as-is). The worlds offered are the game's own (its js/worlds.js ids, with their
English titles from its i18n/en.json).
"""
from __future__ import annotations

import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_hub  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "site", "duel")
GAME = os.path.join(ROOT, "site", "anthocnet", "site")
BUDGET = os.path.join(ROOT, "site", "anthocnet", "size-budget.json")  # the page's line: "duel" (#431)
STRIP = os.path.join(ROOT, "site", "anthocnet", "tools", "strip-comments.mjs")  # run by Node, on the built pages
SHELL = ("tokens.css", "shell.css", "arena.css", "theme.js", "shell.js", "arena.js", "icon.svg")  # /arena/, as a hub page
IMPORT = re.compile(r"import create\w+ from '\.\./([\w-]+\.js\?v=[0-9a-f]+)'")
WORLD = re.compile(r"id: '([\w-]+)', sprite: '(\w+)'")
TITLE = "Duel: two protocols, one world — Colony Arena"
DESC = ("Two swarm routing protocols on the same world and seed, side by side: each runs its own C++ core, "
        "compiled to WebAssembly from its pinned commit; a device switched off is switched off in both.")


def worlds() -> list[dict]:
    """The game's worlds, in its order: id, sprite, English title and, for /pt-BR/duel/ (#37), the Portuguese one."""
    with open(os.path.join(GAME, "js", "worlds.js"), encoding="utf-8") as f:
        found = WORLD.findall(f.read())

    def titles(lang: str) -> dict:
        with open(os.path.join(GAME, "i18n", f"{lang}.json"), encoding="utf-8") as f:
            return {i: w["title"] for i, w in json.load(f)["world"].items() if isinstance(w, dict) and "title" in w}
    en, pt = titles("en"), titles("pt-BR")
    return [{"id": i, "sprite": s, "title": en[i], "pt": pt.get(i, en[i])} for i, s in found if i in en]


def protocols(out: str, pins: dict) -> list[dict]:
    """Every pinned protocol whose play page is in `out`, with what the duel needs to load and name it."""
    got = []
    for name, pin in pins.items():
        engine = os.path.join(out, name, "js", "engine.js")
        if not os.path.isfile(engine) or not os.path.isfile(os.path.join(out, name, "js", "protocol.js")):
            continue
        with open(engine, encoding="utf-8") as f:
            m = IMPORT.search(f.read())
        if not m:
            raise ValueError(f"{name}/js/engine.js imports no module by its hash")
        built = os.path.isfile(os.path.join(out, name, "docs", "fidelity", "index.html"))
        got.append({
            "name": name, "repo": pin["repo"], "commit": pin["commit"], "tag": pin["tag"],
            "module": f"../{name}/{m.group(1)}", "protocol": f"../{name}/js/protocol.js", "page": f"../{name}/",
            "fidelity": f"../{name}/docs/fidelity/" if built
            else f"https://github.com/{pin['repo']}/blob/{pin['commit']}/docs/fidelity.md",
        })
    return got


def side(k: int) -> str:
    return f"""<section class="duel-side" aria-labelledby="duelName{k}">
  <header class="duel-head"><h2 id="duelName{k}">…</h2><p class="duel-core" id="duelCore{k}"></p></header>
  <canvas class="duel-view" id="duelView{k}" role="img" aria-label="The world as side {k + 1}'s protocol routes it; select a device to switch it off in both"></canvas>
  <dl class="duel-score" aria-live="polite">
    <div><dt>Delivered</dt><dd id="duelDelivered{k}">0</dd></div>
    <div><dt>Control sent</dt><dd id="duelControl{k}">0</dd></div>
    <div><dt>Dropped</dt><dd id="duelDropped{k}">0</dd></div>
  </dl>
  <p class="duel-links"><a id="duelFidelity{k}" href="#">fidelity sheet</a> · <a id="duelPlay{k}" href="#">play it alone</a>
    · <a id="duelSeeds{k}" href="#">20 seeds</a></p>
</section>"""


def body() -> str:
    return f"""<link rel="stylesheet" href="duel.css">
<section class="duel-intro">
<h1>Duel: two protocols, one world</h1>
<p>Both fields run the same scenario on the same seed. Each runs its own protocol's C++ <code>core/</code>, at the commit
named under it; the radio, the mobility and the traffic are the site's simulator, the same for both. So every device is in
the same place on both sides and every flow offers the same packets; only the routing differs. The channel's individual
losses and the batteries are not the same on both sides: each protocol puts different frames on the air.</p>
<p>One duel is one run, not a result: "Compare over 20 seeds" runs both protocols on this world on seeds 1 to 20 and
pairs them seed by seed, and the measured comparisons are the benchmarks.</p>
</section>
<form class="duel-bar" aria-label="The duel's controls, for both worlds" onsubmit="return false">
  <label>Left <select id="duelA"></select></label>
  <label>Right <select id="duelB"></select></label>
  <label>World <select id="duelWorld"></select></label>
  <label>Seed <input id="duelSeed" type="number" min="1" max="9999" inputmode="numeric"></label>
  <span class="duel-speed" role="group" aria-label="Speed">
    <button type="button" class="button" data-speed="0" aria-pressed="false">Pause</button>
    <button type="button" class="button" data-speed="1" aria-pressed="true">1×</button>
    <button type="button" class="button" data-speed="4" aria-pressed="false">4×</button>
  </span>
  <button type="button" class="button" id="duelRestart">Restart</button>
  <label>Device <select id="duelDevice"></select></label>
  <button type="button" class="button primary" id="duelToggle">Switch off in both</button>
  <a class="button" id="duelCompare" href="compare/">Compare over 20 seeds</a>
  <span class="duel-clock" id="duelClock" aria-live="off"></span>
</form>
<p class="duel-status" id="duelStatus" role="status"></p>
<div class="duel-fields">
{side(0)}
{side(1)}
</div>
<script type="module" src="duel.js"></script>"""


# What each page loads of /duel/'s own files (#431: a line per page): the duel, and the paired comparison (#486).
PAGES = {
    "duel": ("index.html", "duel.js", "data.js", "data.json", "duel.css", "iso.js"),
    "duel-compare": ("compare/index.html", "compare.js", "paired.js", "data.js", "data.json", "duel.css",
                     "lib/experiment-lib.js", "lib/bench.js", "lib/i18n.js", "lib/tunables.js", "lib/edits.js"),
}
LIB = ("experiment-lib.js", "bench.js", "i18n.js", "tunables.js", "edits.js")  # Experiment mode's statistics, from the game's js/


def size(out: str, found: list[dict], budget: dict | None = None, page: str = "duel") -> dict:
    """What a first visit to the page (`page`: "duel" or "duel-compare") can download at most: its own files, the
    hub shell under /arena/, and the two heaviest protocols listed (module, .wasm, protocol.js), whichever two a
    viewer picks. Over its line in size-budget.json the build stops, as a protocol page's does."""
    if budget is None:
        with open(BUDGET, encoding="utf-8") as f:
            budget = json.load(f)["modules"][page]

    def measure(rel: str) -> tuple[int, int]:
        with open(os.path.join(out, rel), "rb") as f:
            data = f.read()
        return len(data), len(gzip.compress(data, 9, mtime=0))

    own = [f"duel/{n}" for n in PAGES[page]]
    own += [f"arena/{n}" for n in SHELL if os.path.isfile(os.path.join(out, "arena", n))]
    sides = []
    for p in found:
        mod = os.path.join(p["name"], p["module"].split("/", 2)[2].split("?")[0])
        files = [mod, mod[:-3] + ".wasm", os.path.join(p["name"], "js", "protocol.js")]
        sizes = [measure(f) for f in files]
        sides.append({"name": p["name"], "files": files, "raw": sum(s[0] for s in sizes), "gzip": sum(s[1] for s in sizes)})

    def pair(key: str) -> tuple[int, list[dict], list]:
        """The page's files and the two protocols heaviest by `key`: the worst any pair can be, by that measure."""
        top = sorted(sides, key=lambda s: (s[key], s["name"]), reverse=True)[:2]
        rows = [(f, *measure(f)) for f in own + [f for s in top for f in s["files"]]]
        return sum(r[1 if key == "raw" else 2] for r in rows), top, rows
    raw, raw_pair, raw_rows = pair("raw")
    gz, gz_pair, gz_rows = pair("gzip")
    report = {"raw_bytes": raw, "gzip_bytes": gz, "budget_raw_kb": budget["raw_kb"], "budget_gzip_kb": budget["gzip_kb"],
              "heaviest_pair_raw": [s["name"] for s in raw_pair], "heaviest_pair_gzip": [s["name"] for s in gz_pair],
              "files_raw": [{"file": f, "bytes": b, "gzip": g} for f, b, g in raw_rows],
              "files_gzip": [{"file": f, "bytes": b, "gzip": g} for f, b, g in gz_rows]}
    where = "/duel/" if page == "duel" else "/duel/compare/"
    with open(os.path.join(out, "duel", f"size-report{'' if page == 'duel' else '-compare'}.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)
    if raw > budget["raw_kb"] * 1024 or gz > budget["gzip_kb"] * 1024:
        sys.exit(f"duel_page.py: {where} is over its download budget: {raw // 1024} KB raw / {gz // 1024} KB gzipped "
                 f"against {budget['raw_kb']} / {budget['gzip_kb']} KB ({os.path.relpath(BUDGET, ROOT)}, #431)")
    print(f"duel_page.py: {where} {len(found)} protocols, at most {raw // 1024} KB raw "
          f"({' and '.join(s['name'] for s in raw_pair)}) / {gz // 1024} KB gzipped "
          f"({' and '.join(s['name'] for s in gz_pair)}) (budget {budget['raw_kb']} / {budget['gzip_kb']} KB)")
    return report


COMPARE_TITLE = "Duel, over 20 seeds: two protocols paired seed by seed — Colony Arena"
COMPARE_DESC = ("Two swarm routing protocols on the same world, each run on every seed with its own C++ core: per seed the "
                "difference in delivery, delay and control traffic, and its mean with a 95 % confidence interval.")


def compare_body() -> str:
    return """<link rel="stylesheet" href="../duel.css">
<section class="duel-intro">
<h1>Duel, over 20 seeds</h1>
<p>Each seed runs the world once with each protocol, each on its own core. Both runs of a seed see the same places and
the same offered traffic; the channel's individual losses and the batteries differ, as each protocol puts its own
frames on the air. A delta is the right protocol minus the left one on the same seed, and the interval is the 95 %
confidence interval of their mean: when it holds zero, these seeds do not tell the two apart.</p>
<p>This is the site's teaching radio, not ns-3: a difference here is a hypothesis to test there, never a benchmark
number.</p>
</section>
<form class="duel-bar" id="cmpForm" aria-label="The comparison">
  <label>Left <select id="cmpA"></select></label>
  <label>Right <select id="cmpB"></select></label>
  <label>World <select id="cmpWorld"></select></label>
  <label>From seed <input id="cmpFrom" type="number" min="1" max="9999" inputmode="numeric"></label>
  <label>To seed <input id="cmpTo" type="number" min="1" max="9999" inputmode="numeric"></label>
  <label>Seconds <input id="cmpTime" type="number" min="10" max="600" inputmode="numeric"></label>
  <button type="submit" class="button primary" id="cmpRun">Run both</button>
  <a class="button" id="cmpBack" href="../">Back to the duel</a>
</form>
<p class="duel-status" id="cmpStatus" role="status"></p>
<section aria-labelledby="cmpSumTitle"><h2 id="cmpSumTitle">The paired differences</h2>
<div class="duel-table" tabindex="0" role="region" aria-label="The paired differences (scrolls sideways)"><table id="cmpSummary"><caption id="cmpCaption"></caption><thead><tr><th scope="col">Metric</th>
<th scope="col" id="cmpHeadA">Left</th><th scope="col" id="cmpHeadB">Right</th><th scope="col">Right minus left (mean ± 95 % CI)</th>
<th scope="col">Reading</th></tr></thead><tbody></tbody></table></div></section>
<section aria-labelledby="cmpSeedTitle"><h2 id="cmpSeedTitle">Seed by seed</h2>
<div class="duel-table" tabindex="0" role="region" aria-label="Seed by seed (scrolls sideways)"><table id="cmpSeeds"><thead></thead><tbody></tbody></table></div>
<p><button type="button" class="button" id="cmpCsv" disabled>Download the CSV</button></p></section>
<script type="module" src="../compare.js"></script>"""


def strip_comments(*paths: str) -> None:
    """Take the comments out of the pages' scripts, as the game's build does (#647); needs the emsdk."""
    if subprocess.run(["node", STRIP, *paths]).returncode:
        sys.exit("duel_page.py: the comments of the pages' scripts were not removed (above)")


def write(out: str, pins: dict, budget: dict | None = None, strip=strip_comments) -> bool:
    """/duel/ in `out` when this build has two protocols' play pages or more; False (and no page) otherwise."""
    found = protocols(out, pins)
    dest = os.path.join(out, "duel")
    if len(found) < 2:
        shutil.rmtree(dest, ignore_errors=True)
        return False
    os.makedirs(dest, exist_ok=True)
    for name in ("duel.js", "duel.css", "data.js", "compare.js", "paired.js"):
        shutil.copyfile(os.path.join(SRC, name), os.path.join(dest, name))
    shutil.copyfile(os.path.join(GAME, "js", "iso.js"), os.path.join(dest, "iso.js"))
    os.makedirs(os.path.join(dest, "lib"), exist_ok=True)
    for name in LIB:
        shutil.copyfile(os.path.join(GAME, "js", name), os.path.join(dest, "lib", name))
    strip(dest)
    # The page's facts as a file of its own: duel.js fetches it (no page text becomes a URL) and checks every field.
    with open(os.path.join(dest, "data.json"), "w", encoding="utf-8") as f:
        json.dump({"protocols": found, "worlds": worlds()}, f, separators=(",", ":"))
    html = render_hub.page(TITLE, DESC, "../", body(), active="play", path="duel/",
                           ld={"@type": "WebPage", "name": TITLE, "description": DESC})
    with open(os.path.join(dest, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)
    # The paired comparison (#486): both protocols on one world, seed by seed, right minus left.
    os.makedirs(os.path.join(dest, "compare"), exist_ok=True)
    html = render_hub.page(COMPARE_TITLE, COMPARE_DESC, "../../", compare_body(), active="play", path="duel/compare/",
                           ld={"@type": "WebPage", "name": COMPARE_TITLE, "description": COMPARE_DESC})
    with open(os.path.join(dest, "compare", "index.html"), "w", encoding="utf-8") as f:
        f.write(html)
    size(out, found, budget)
    size(out, found, budget, page="duel-compare")
    return True


def self_test() -> None:
    ws = worlds()
    assert ws[0]["id"] == "line" and {w["id"] for w in ws} >= {"manet", "mesh"} and all(w["title"] for w in ws), ws
    stripped = []
    strip = stripped.append  # the real one needs the emsdk
    pin = lambda r: {"repo": f"o/{r}", "commit": "c" * 40, "tag": "v1"}  # noqa: E731
    with tempfile.TemporaryDirectory() as d:
        line = {"raw_kb": 10**6, "gzip_kb": 10**6}

        def page(name, line_, docs=False):
            os.makedirs(os.path.join(d, name, "js"))
            mod = re.search(r"\.\./([\w-]+)\.js", line_)
            if mod:
                for ext, size_ in ((".js", 50), (".wasm", 4000 if name == "AntHocNet" else 3000)):
                    with open(os.path.join(d, name, mod.group(1) + ext), "wb") as fh:
                        fh.write(os.urandom(size_))
            for f, text in (("engine.js", line_), ("protocol.js", "export const PROTOCOL = {};")):
                with open(os.path.join(d, name, "js", f), "w", encoding="utf-8") as fh:
                    fh.write(text)
            if docs:
                os.makedirs(os.path.join(d, name, "docs", "fidelity"))
                open(os.path.join(d, name, "docs", "fidelity", "index.html"), "w").close()
        pins = {"AntHocNet": pin("AntHocNet"), "ARA": pin("ARA"), "Gone": pin("Gone")}
        page("AntHocNet", "import createAntHocNet from '../anthocnet.js?v=8a60ed34eda6';")
        assert write(d, pins, line, strip) is False and not os.path.exists(os.path.join(d, "duel")), "one protocol: no duel"
        page("ARA", "import createAntHocNet from '../ara.js?v=0626afbc72e6';", docs=True)
        assert write(d, pins, line, strip) is True
        assert stripped == [os.path.join(d, "duel")], stripped
        with open(os.path.join(d, "duel", "size-report.json"), encoding="utf-8") as f:
            rep = json.load(f)
        counted = {r["file"] for r in rep["files_raw"]} | {r["file"] for r in rep["files_gzip"]}
        assert {"duel/index.html", "duel/duel.js", "duel/iso.js", "ARA/ara.wasm", "AntHocNet/anthocnet.wasm"} <= counted, counted
        assert rep["gzip_bytes"] > 7000 and "duel/size-report.json" not in counted
        try:
            write(d, pins, {"raw_kb": 1, "gzip_kb": 10**6}, strip)
            raise AssertionError("a duel over its raw line was accepted")
        except SystemExit as e:
            assert "over its download budget" in str(e), e
        got = protocols(d, pins)
        assert [p["name"] for p in got] == ["AntHocNet", "ARA"], got  # protocols.lock's order; a pin with no page is left out
        assert got[1]["module"] == "../ARA/ara.js?v=0626afbc72e6" and got[1]["protocol"] == "../ARA/js/protocol.js"
        assert got[1]["fidelity"] == "../ARA/docs/fidelity/"
        assert got[0]["fidelity"] == f"https://github.com/o/AntHocNet/blob/{'c' * 40}/docs/fidelity.md"
        with open(os.path.join(d, "duel", "index.html"), encoding="utf-8") as f:
            html = f.read()
        assert html.count('class="ahn-bar"') == 1 and 'href="https://swarm-routing.github.io/duel/"' in html
        with open(os.path.join(d, "duel", "data.json"), encoding="utf-8") as f:
            data = json.load(f)
        assert [p["name"] for p in data["protocols"]] == ["AntHocNet", "ARA"] and data["worlds"] == ws
        for k in (0, 1):
            assert all(f'id="duel{x}{k}"' in html for x in ("View", "Delivered", "Control", "Dropped", "Fidelity", "Core")), k
        for f in ("duel.js", "duel.css", "iso.js"):
            assert os.path.isfile(os.path.join(d, "duel", f)), f
        with open(os.path.join(d, "ARA", "js", "engine.js"), "w", encoding="utf-8") as fh:
            fh.write("import createAntHocNet from '../ara.js';")
        try:
            protocols(d, pins)
            raise AssertionError("an engine.js that names no hash was accepted")
        except ValueError as e:
            assert "ARA/js/engine.js" in str(e), e
    # The raw line is checked on the raw-heaviest pair, the gzip line on the gzip-heaviest: a module of zeros is big
    # raw and small gzipped, so the two pairs differ, and each is the one its own line is held to.
    with tempfile.TemporaryDirectory() as d:
        for name, low, wasm in (("A", "a", os.urandom(3000)), ("B", "b", os.urandom(2500)), ("Z", "z", bytes(60000))):
            os.makedirs(os.path.join(d, name, "js"))
            with open(os.path.join(d, name, "js", "engine.js"), "w", encoding="utf-8") as fh:
                fh.write(f"import createAntHocNet from '../{low}.js?v=abc123';")
            with open(os.path.join(d, name, "js", "protocol.js"), "w", encoding="utf-8") as fh:
                fh.write("export const PROTOCOL = {};")
            with open(os.path.join(d, name, f"{low}.js"), "w", encoding="utf-8") as fh:
                fh.write("x")
            with open(os.path.join(d, name, f"{low}.wasm"), "wb") as fh:
                fh.write(wasm)
        assert write(d, {n: pin(n) for n in ("A", "B", "Z")}, {"raw_kb": 10**6, "gzip_kb": 10**6}, strip) is True
        with open(os.path.join(d, "duel", "size-report.json"), encoding="utf-8") as f:
            rep = json.load(f)
        assert rep["heaviest_pair_raw"] == ["Z", "A"] and rep["heaviest_pair_gzip"] == ["A", "B"], rep
        assert rep["raw_bytes"] > rep["gzip_bytes"] and "Z/z.wasm" in {r["file"] for r in rep["files_raw"]}
    print("duel_page.py self-test: ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
        sys.exit(0)
    print(__doc__, file=sys.stderr)
    sys.exit(2)
