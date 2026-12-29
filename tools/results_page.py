#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""The results explorer, /results/ (#56): the seeds behind each row of
/leaderboard/, from data/leaderboard.json (the verdicts, tools/leaderboard.py)
and data/results.json (the seeds, cost and history, tools/results_data.py).

write(out) is called by tools/render_hub.py. Every chart is drawn here, at
build time, with its table and its run's provenance; site/hub/arena.js only
adds the selectors that hide the charts not asked for. A mean, an interval and
a verdict are the reader's, copied; the one thing worked out here is a seed's
difference (one value minus the other) and, for the cost, a median.

  python3 tools/results_page.py --self-test
"""

from __future__ import annotations

import json
import math
import os
import re
import statistics
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_hub as rh  # noqa: E402  (this directory; dual-licensed)

E = rh.E
RESULTS = os.path.join(rh.ROOT, "data", "results.json")
# metric: (name, unit, the good direction of protocol minus reference)
METRICS = {"pdr": ("Delivery", "points", 1), "delay99": ("99th-percentile delay", "ms", -1), 
           "nrl": ("Routing load", "packets per data packet delivered", -1)}
W, LEFT, RIGHT, TOP, ROW = 440, 18, 18, 26, 8  # narrow: a phone shows all of it, the zero line included


def finite(text: str) -> float:
    """A JSON number, or one of json's NaN and Infinity: no page shows a value that is not finite."""
    x = float(text)
    if not math.isfinite(x):
        raise ValueError(f"{text} is not a finite number")
    return x


def load(board, path: str = RESULTS) -> dict | None:
    """data/results.json, or None when it is missing, unreadable or not at the leaderboard's commit."""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f, parse_float=finite, parse_constant=finite)
        if not board or d["commit"] != board["commit"]:
            raise ValueError("not at data/leaderboard.json's commit: run python3 tools/results_data.py")
        for r in board["rows"]:
            arms = d["runs"][r["run"]][r["family"]]
            if not (arms[r["protocol"]] and arms[r["reference"]] and isinstance(d["history"], list)):
                raise ValueError(f"no seeds for {r['protocol']}")
        return d
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"results_page.py: no results data ({path}: {e!r}); /results/ says it is not available", file=sys.stderr)
        return None


def num(x) -> str:
    return "—" if x is None else f"{x:,.2f}"


def signed(x) -> str:
    return "—" if x is None else f"{x:+,.2f}"


def diffs(a: list, b: list) -> list:
    """Each seed's difference; a marker prints at most four decimals, so rounding there drops only float noise."""
    return [None if x is None or y is None else round(x - y, 4) for x, y in zip(a, b, strict=True)]


def step(span: float) -> float:
    """A 1, 2 or 5 step that gives an axis two to five ticks."""
    k = 1.0
    while span / k > 5:
        k *= 10
    while span / k <= 0.5:
        k /= 10
    return next(k * m for m in (0.1, 0.2, 0.5, 1, 2, 5) if span / (k * m) <= 5)


def extent(rows: list) -> tuple[float, float]:
    """One axis for every protocol of a family and metric: all their seeds, their intervals, and zero."""
    lo, hi = min([0.0, *rows]), max([0.0, *rows])
    width = hi - lo or 1.0
    if not 1e-300 < width < math.inf:
        raise ValueError(f"no axis from {lo} to {hi}")
    pad = width * 0.05
    return lo - pad, hi + pad


def strip(cid: str, a: str, b: str, metric: str, m: dict, seeds: list, ds: list, ext: tuple[float, float]) -> str:
    """One dot per seed, a row each, at its difference; under them the verdict's mean and 95 % interval."""
    name, unit, good = METRICS[metric]
    lo, hi = ext

    def x(v) -> float:
        return round(LEFT + (v - lo) / (hi - lo) * (W - LEFT - RIGHT), 1)
    base = TOP + ROW * len(seeds) + 6
    mean_y, h = base + 14, base + 54
    k, ticks = step(hi - lo), []
    i = int(lo // k)
    while i * k <= hi:
        if i * k >= lo:
            ticks.append(i * k)
        i += 1
    places = max(0, -int(f"{k:e}".split("e")[1]))
    grid = "".join(f'<path class="rs-grid" d="M{x(t)} {TOP}V{base + 26}"/><text class="rs-tick" x="{x(t)}" y="{base + 42}">'
                   f'{"0" if abs(t) < k / 2 else f"{t:+,.{places}f}"}</text>' for t in ticks)
    dots = "".join(f'<circle class="rs-dot" cx="{x(d)}" cy="{TOP + ROW * n + 5}" r="4"><title>seed {E(str(s))}: {signed(d)} {unit}</title></circle>'
                   for n, (s, d) in enumerate(zip(seeds, ds, strict=True)) if d is not None)
    worse, better = ("worse", "better") if good > 0 else ("better", "worse")
    zero = x(0)
    # a side's word goes only where the axis has room for it
    sides = (f'<text class="rs-side" x="{zero - 8}" y="14" text-anchor="end">← {worse}</text>' if zero > 70 else "") + (
        f'<text class="rs-side" x="{zero + 8}" y="14">{better} →</text>' if W - zero > 70 else "")
    label = (f"{a} minus {b}, {name.lower()} in {unit}, {len(seeds)} seeds: mean {signed(m['delta'])}, "
             f"95 % interval {signed(m['ci95_lo'])} to {signed(m['ci95_hi'])}")
    return (f'<div class="fig-scroll" tabindex="0" role="group" aria-label="{E(label)}">'
            f'<svg class="rs-svg" viewBox="0 0 {W} {h}" role="img" aria-labelledby="{cid}-t"><title id="{cid}-t">{E(label)}</title>'
            f'{grid}<path class="rs-zero" d="M{zero} {TOP - 6}V{base + 26}"/>{sides}{dots}'
            f'<path class="rs-ci" d="M{x(m["ci95_lo"])} {mean_y}H{x(m["ci95_hi"])}"/>'
            f'<path class="rs-mean" d="M{x(m["delta"])} {mean_y - 7}l6 7l-6 7l-6 -7z"/></svg></div>')


def span(vals: list, scale: float, digits: int) -> str:
    """A cost's median and range over the seeds; nothing measured is said so."""
    v = [x * scale for x in vals if x is not None]
    if not v:
        return "not recorded"
    return (f'<strong>{statistics.median(v):,.{digits}f}</strong>'
            f'<span class="img-sub">{min(v):,.{digits}f} to {max(v):,.{digits}f}</span>')


def results_page(board, res, data) -> str:
    root = "../"
    crumbs = rh.crumb(root, [("Leaderboard", f"{root}leaderboard/"), ("Results", None)])
    title = "Results explorer — Colony Arena"
    desc = "The seeds behind each verdict of swarm-routing/benchmarks: paired differences, intervals, cost and history, with every run's provenance."
    if not res:
        return rh.page(title, desc, root, f"""
{crumbs}
<section class="hero" aria-labelledby="rs-t"><div><h1 id="rs-t">Results explorer</h1>
<p class="note" data-results="none">Results not available: this build has no <code>data/results.json</code> at the leaderboard's
commit (<code>tools/results_data.py</code> writes it). The runs are in
<a href="{rh.GH}/benchmarks/tree/main/runs">swarm-routing/benchmarks</a>.</p></div></section>
""", "", path="results/")
    src, commit = f'https://github.com/{E(board["repo"])}', board["commit"]
    names = {p["id"].replace("-", "").lower(): p["name"] for p in data["projects"] if p["kind"] == "protocol"}

    def show(arm: str) -> str:
        return names.get(arm.replace("-", "").lower()) or rh.REFERENCE.get(arm, arm.upper())

    def manifest(run: str) -> str:
        return f'<a href="{src}/blob/{E(commit)}/runs/{E(run)}/manifest.json" translate="no">{E(run)}</a>'
    rows = sorted(board["rows"], key=lambda r: (r["family"], r["reference"], r["protocol"]))
    seen: dict[tuple, dict] = {}
    for r in rows:
        arms = res["runs"][r["run"]][r["family"]]
        for k in METRICS:
            seen[(r["family"], r["protocol"], r["reference"], k)] = diffs(arms[r["protocol"]][k], arms[r["reference"]][k])

    charts = []
    params = {r["family"]: board["runs"][r["run"]]["scenarios"][r["family"]] for r in rows}
    fams = sorted(params, key=lambda f: rh.family_order(f, params[f]))
    for fam in fams:
        parts = []
        for k, (name, unit, good) in METRICS.items():
            mine = [r for r in rows if r["family"] == fam]
            ext = extent([d for r in mine for d in seen[(fam, r["protocol"], r["reference"], k)] if d is not None]
                         + [r["metrics"][k][c] for r in mine for c in ("ci95_lo", "ci95_hi")])
            for r in mine:
                a, b, m, run = show(r["protocol"]), show(r["reference"]), r["metrics"][k], board["runs"][r["run"]]
                arms, ds = res["runs"][r["run"]][fam], seen[(fam, r["protocol"], r["reference"], k)]
                cid = re.sub(r"[^\w-]", "-", f'{fam}-{k}-{r["protocol"]}-{r["reference"]}')
                cls, words = rh.VERDICT[r["verdict"]]
                img = run["campaign_image"]["digest"]
                table = "".join(f'<tr><th scope="row">{E(str(s))}</th><td>{num(p)}</td><td>{num(q)}</td><td>{signed(d)}</td></tr>' for s, p, q, d in
                                zip(run["seeds"], arms[r["protocol"]][k], arms[r["reference"]][k], ds, strict=True))
                label = f' <span class="img-sub">{E(r["label"])}</span>' if r["label"] else ""
                parts.append(f"""<article class="fig rs" id="{cid}" data-family="{E(fam)}" data-metric="{k}" data-a="{E(r["protocol"])}" data-b="{E(r["reference"])}">
<h3><span>{E(a)} minus {E(b)}: {E(name.lower())}, {unit}</span>{label}</h3>
<p class="rs-sum"><strong>{signed(m["delta"])}</strong> on average, 95 % interval {signed(m["ci95_lo"])} to {signed(m["ci95_hi"])}.
{"Higher" if good > 0 else "Lower"} is better. All three measures together:
<span class="chip {cls}">{E(words)}</span> <code class="rs-v">{E(r["verdict"])}</code></p>
{strip(cid, a, b, k, m, run["seeds"], ds, ext)}
<p class="note">{E(rh.plural(r["n"], "paired seed"))} · ns-3 {E(r["ns3_version"])} · image <code title="{E(img)}">{E(img[:19])}…</code> ·
run {manifest(r["run"])}</p>
<details><summary>The values, seed by seed</summary><div class="table-scroll" tabindex="0" role="group" aria-label="{E(a)} and {E(b)}, {E(name.lower())}, by seed">
<table class="tree rs-n"><thead><tr><th scope="col">Seed</th><th scope="col">{E(a)}</th><th scope="col">{E(b)}</th><th scope="col">Difference</th></tr></thead>
<tbody>{table}</tbody></table></div></details></article>""")
        words = rh.family_words(fam, params[fam])
        what = f' <span class="region-k">{E(words)}</span>' if words else ""
        charts.append(f'<section class="img-pkg rs-fam" aria-labelledby="{E(fam)}-h"><h2 id="{E(fam)}-h"><span translate="no">{E(fam)}</span>{what}</h2>\n{"".join(parts)}</section>')

    cost = []
    for run in sorted(board["runs"], reverse=True):
        for fam, arms in sorted(res["runs"][run].items()):
            sim = board["runs"][run]["scenarios"][fam].get("time")
            for arm, v in sorted(arms.items()):
                if "cpu_s" in v and sim:
                    cost.append(f'<tr><th scope="row">{E(show(arm))}<span class="img-sub">{E(fam)}</span></th><td>{span(v["cpu_s"], 1 / sim, 4)}</td>'
                                f'<td>{span(v["maxrss_kb"], 1 / 1024, 1)}</td><td>not recorded</td><td>{manifest(run)}</td></tr>')
    without = [run for run in sorted(board["runs"]) if not any("cpu_s" in v for arms in res["runs"][run].values() for v in arms.values())]
    costs = (f"""<div class="table-scroll" tabindex="0" role="group" aria-label="Simulation cost per protocol"><table class="tree lb-t" id="rs-cost"><thead><tr>
<th scope="col">Protocol</th><th scope="col">CPU seconds per simulated second<span class="img-sub">median, range over the seeds</span></th>
<th scope="col">Peak memory, MiB<span class="img-sub">median, range over the seeds</span></th>
<th scope="col">Routing state<span class="img-sub">entries, bytes</span></th><th scope="col">Run</th></tr></thead><tbody>{"".join(cost)}</tbody></table></div>"""
             if cost else '<p class="intro" id="rs-cost">No recorded run measured its cost yet.</p>')
    if cost and without:
        costs += f'<p class="note">No cost recorded: {", ".join(manifest(r) for r in without)}.</p>'

    past: dict[tuple, dict] = {}
    for h in res["history"]:
        past.setdefault((h["protocol"], h["family"], h["date"], h["run"], h["reference"]), {})[h["metric"]] = h
    hist = []
    for (arm, fam, date, run, ref), ms in sorted(past.items()):
        h = next(iter(ms.values()))
        cls, words = rh.VERDICT[h["verdict"]]
        cells = "".join(f'<td><strong>{signed(ms[k]["delta"])}</strong><span class="img-sub">{signed(ms[k]["ci95_lo"])} to {signed(ms[k]["ci95_hi"])}</span></td>'
                        if k in ms else "<td>—</td>" for k in METRICS)
        code = f' · commit <code>{E(h["protocol_commit"][:7])}</code>' if h["protocol_commit"] else ""
        hist.append(f'<tr><th scope="row">{E(show(arm))}<span class="img-sub">{E(fam)}, against {E(show(ref))}</span></th><td><time datetime="{E(date)}">{E(date)}</time>'
                    f'{"" if h["current"] else "<span class=img-sub>superseded</span>"}</td>{cells}<td><span class="chip {cls}">{E(words)}</span></td>'
                    f'<td>{manifest(run)}<span class="img-sub">ns-3 {E(h["ns3_version"])}{code}</span></td></tr>')
    history = (f"""<div class="table-scroll" tabindex="0" role="group" aria-label="Every recorded verdict"><table class="tree lb-t" id="rs-hist"><thead><tr>
<th scope="col">Protocol</th><th scope="col">Date</th>{"".join(f'<th scope="col">{E(n)}, {u}</th>' for n, u, _ in METRICS.values())}
<th scope="col">Verdict</th><th scope="col">Run</th></tr></thead><tbody>{"".join(hist)}</tbody></table></div>""" if hist else '<p class="intro">No released run yet.</p>')

    attack = ("""
In a scenario with nodes that drop data, a chart shows both protocols under the same attack, not what the attack cost them."""
              if any(rh.family_order(f, p)[0] for f, p in params.items()) else "")

    def options(vals: dict) -> str:
        return E(json.dumps(vals))
    picks = (f' data-families="{options({f: f for f in fams})}" data-metrics="{options({k: v[0] for k, v in METRICS.items()})}"'
             f' data-as="{options({p: show(p) for p in sorted({r["protocol"] for r in rows})})}" data-bs="{options({p: show(p) for p in sorted({r["reference"] for r in rows})})}"')
    body = f"""
{crumbs}
<section class="hero" aria-labelledby="rs-t"><div><p class="eyebrow">swarm-routing · {rh.plural(len(board["runs"]), "recorded run")}</p>
<h1 id="rs-t">Results explorer</h1>
<p class="lede">The seeds behind each row of <a href="{root}leaderboard/">the leaderboard</a>. A dot is one seed: the same places, movement and
traffic, run once with each protocol. The diamond and its bar are the mean and the 95 % interval.</p>
<p class="note" data-results="{E(commit)}">Copied by <code>tools/results_data.py</code> from
<a href="{src}/tree/{E(commit)}/runs">swarm-routing/benchmarks at <code>{E(commit[:7])}</code></a>, never typed. The means,
intervals and verdicts are the org's reader's; nothing is calculated in your browser.</p></div></section>
<div id="rs-pick" class="rs-pick" role="group" aria-label="Choose the charts"{picks}></div>
<p class="note" id="rs-say" role="status"></p>
<p class="intro">Each protocol is paired with the reference inside its own run. Charts of one scenario and measure share an axis, but two
protocols from different runs were not compared with each other. Delay counts delivered packets only.{attack}
<a href="{root}leaderboard/#lb-how">How to read it</a> says what the reference is.</p>
{"".join(charts) or '<p class="intro">No released run yet.</p>'}
<section aria-labelledby="cost"><h2 id="cost">What each protocol costs to simulate</h2>
<p class="intro">Descriptive only: time and memory depend on the machine that ran the job, so they carry no verdict. No recorded run has
measured the size of the routing state yet.</p>{costs}</section>
<section aria-labelledby="hist"><h2 id="hist">Every verdict on record</h2>
<p class="intro">One row per protocol, scenario and run, a protocol's oldest first, corrected runs included: how a protocol moved from release to release.</p>
{history}</section>
"""
    return rh.page(title, desc, root, body, "", path="results/")


def write(out: str, data: dict, board, path: str = RESULTS) -> None:
    d = os.path.join(out, "results")
    os.makedirs(d, exist_ok=True)
    try:
        html = results_page(board, load(board, path), data)
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError) as e:  # a field gone from either file, a number no float holds: this page says so, the rest of the hub is built
        print(f"results_page.py: the results cannot be drawn ({e!r}); /results/ says they are not available", file=sys.stderr)
        html = results_page(board, None, data)
    with open(os.path.join(d, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)


def leaves(x, at: tuple = ()):
    """The path of every value in a JSON document."""
    if isinstance(x, (dict, list)):
        for k in x if isinstance(x, dict) else range(len(x)):
            yield from leaves(x[k], (*at, k))
    else:
        yield at


def test_escaped(board: dict, res: dict, ps: dict) -> None:
    """Markup in any one value or name of either file is text on /results/ and /leaderboard/, or no page is drawn."""
    mark, shown = "zq\"'><zq>", 0
    row = {**board["rows"][0], "protocol_commit": "e" * 40}
    run = {**board["runs"]["r1"], "modules": [{"repo": "o/ant", "commit": "e" * 40}]}
    whole = {"board": {**board, "rows": [row], "runs": {"r1": run}}, "res": res}
    assert "lb-t" in rh.leaderboard_page(whole["board"], ps) and "rs-svg" in results_page(whole["board"], res, ps)
    cases = [json.loads(json.dumps(whole).replace(f'"{name}"', json.dumps(mark))) for name in ("ant", "aodv", "static-mesh", "r1")]
    for path in leaves(whole):
        cases.append(json.loads(json.dumps(whole)))
        at = cases[-1]
        for k in path[:-1]:
            at = at[k]
        at[path[-1]] = mark
    for d in cases:
        for draw in (lambda d: results_page(d["board"], d["res"], ps), lambda d: rh.leaderboard_page(d["board"], ps)):
            try:
                text = draw(d)
            except (KeyError, TypeError, ValueError, AttributeError):  # not a number, or a name the page needs
                continue
            assert "<zq>" not in text, text[max(0, text.index("<zq>") - 200):][:260]
            shown += "&lt;zq&gt;" in text
    assert shown > 20, shown


def self_test() -> None:
    import tempfile
    c, e = "c" * 40, "e" * 40
    ps = {"projects": [{"id": "Ant", "name": "Ant", "kind": "protocol"}]}
    m = {"pdr": {"delta": 10.5, "ci95_lo": 9.0, "ci95_hi": 12.0}, "delay99": {"delta": -20.0, "ci95_lo": -30.0, "ci95_hi": 1.0},
         "nrl": {"delta": -2.25, "ci95_lo": -3.0, "ci95_hi": -1.0}}
    board = {"repo": "o/b", "commit": c, "rows": [{"family": "static-mesh", "protocol": "ant", "reference": "aodv", "metrics": m, "n": 2,
             "verdict": "PAIRED-MIXED", "label": "a <label>", "ns3_version": "3.49", "run": "r1"}],
             "runs": {"r1": {"campaign_image": {"digest": "sha256:" + "d" * 64}, "seeds": [7, 8], "scenarios": {"static-mesh": {"time": 10}}}}}
    vals = {"ant": {"pdr": [90.5, 91.5], "delay99": [10.0, None], "nrl": [2.5, 2.0], "cpu_s": [4.0, 2.0], "maxrss_kb": [2048, None]},
            "aodv": {"pdr": [80.0, 81.0], "delay99": [30.0, 40.0], "nrl": [5.0, 4.0]}}
    hist = [{"family": "static-mesh", "protocol": "ant", "reference": "aodv", "metric": k, **v, "n": 2, "verdict": "PAIRED-NOISE", "run": "r0",
             "date": "2026-01-01", "current": False, "protocol_commit": e, "ns3_version": "3.48", "trigger": None} for k, v in m.items()]
    res = {"commit": c, "runs": {"r1": {"static-mesh": vals}}, "history": hist}
    out = results_page(board, res, ps)
    assert out.count('<article class="fig rs"') == 3 and out.count('class="rs-dot"') == 5, "one chart per measure; a seed with no value has no dot"
    assert "<title>seed 7: +10.50 points</title>" in out and "Ant minus ns-3 AODV: delivery, points" in out and "a &lt;label&gt;" in out, out
    assert '<th scope="row">8</th><td>—</td><td>40.00</td><td>—</td>' in out, "a missing value is a dash, not a zero"
    assert out.count(f'href="https://github.com/o/b/blob/{c}/runs/r1/manifest.json"') == 4 and out.count("2 paired seeds") == 3, "provenance on every chart"
    assert "<strong>0.3000</strong>" in out and "0.2000 to 0.4000" in out and "<strong>2.0</strong>" in out, "cost: median and range"
    assert "superseded" in out and "ns-3 3.48" in out and out.count("better →") + out.count("← better") == 3, out
    test_escaped(board, res, ps)
    bare = {**res, "runs": {"r1": {"static-mesh": {k: {x: y for x, y in v.items() if x in METRICS} for k, v in vals.items()}}}}
    assert "No recorded run measured its cost yet" in results_page(board, bare, ps)
    empty = results_page({**board, "rows": [], "runs": {}}, {"commit": c, "runs": {}, "history": []}, ps)
    assert "No released run yet" in empty and "<svg class=\"rs-svg" not in empty
    assert 'data-results="none"' in results_page(board, None, ps)
    assert [step(s) for s in (0.7, 6, 14, 60, 650)] == [0.2, 2, 5, 20, 200], [step(s) for s in (0.7, 6, 14, 60, 650)]
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "results.json")
        assert load(board, path) is None
        for d, want in ((res, True), ({**res, "commit": e}, False), ({**res, "runs": {}}, False), ([], False)):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(d, f)
            assert (load(board, path) is not None) == want, d
        write(tmp, ps, None)
        page = os.path.join(tmp, "results", "index.html")
        assert os.path.isfile(page)
        # what load() lets pass and the page cannot draw: a measure or a run's seeds missing
        short = {**res, "runs": {"r1": {"static-mesh": {**vals, "ant": {"pdr": [1.0, 2.0]}}}}}
        huge = {**res, "runs": {"r1": {"static-mesh": {**vals, "ant": {**vals["ant"], "nrl": [10**400, 1]}}}}}  # no float holds it
        endless = {**res, "runs": {"r1": {"static-mesh": {**vals, "ant": {**vals["ant"], "cpu_s": [math.inf, 1]}}}}}
        flat = {**res, "runs": {"r1": {"static-mesh": {**vals, "ant": vals["aodv"]}}}}  # no difference: the interval alone makes the axis

        def ci(lo, hi):
            return {**board, "rows": [{**board["rows"][0], "metrics": {k: {"delta": 0, "ci95_lo": lo, "ci95_hi": hi} for k in m}}]}
        seedless = {**board, "runs": {"r1": {k: v for k, v in board["runs"]["r1"].items() if k != "seeds"}}}
        for b, d, want in ((board, res, False), (board, short, True), (seedless, res, True), (board, huge, True),
                           (board, endless, True), (ci(-1e308, 1e308), res, True), (ci(0, 5e-324), flat, True), (ci(0, 0), flat, False)):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(d, f)
            write(tmp, ps, b, path)
            with open(page, encoding="utf-8") as f:
                assert ('data-results="none"' in f.read()) == want, str(d)[:400]
    print("results_page.py self-test: ok")


if __name__ == "__main__":
    if sys.argv[1:] != ["--self-test"]:
        sys.exit(__doc__)
    self_test()
