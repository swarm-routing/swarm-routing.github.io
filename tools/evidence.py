#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Write evidence.json: what the card at the end of a campaign level shows of
the measured result and the paper (#101).

  python3 tools/evidence.py < <AntHocNet>/docs/references.bib > evidence.json
  python3 tools/evidence.py --self-test

Read, never typed:
  the levels               site/anthocnet/site/js/campaign/levels.js: which
                           benchmarks scenario a chapter stands for (`cell`, null
                           where none is measured) and which work a level's
                           mechanism comes from (`ref`)
  data/leaderboard.json    AntHocNet's paired verdict for the scenario (golden
                           rule 12; tools/leaderboard.py --check holds the file
                           to its benchmarks commit), rounded here as the
                           leaderboard page rounds it
  AntHocNet's tags         which commits are releases (git ls-remote): a run of
                           any other commit shows no number
  the bib (standard input) the works, at the AntHocNet commit of the pin

tools/build-site.sh runs it before AntHocNet's own build, so the file is part
of the offline game. A chapter that names a scenario no recorded run holds, or
a level that names a key the bib does not have, stops the build. A scenario
with no recorded run of a released AntHocNet is null: the card says so and
shows no number. Needs node (it reads levels.js as the game does).
"""

from __future__ import annotations

import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time

import bib

HERE = os.path.dirname(os.path.abspath(__file__))
BOARD = os.path.join(HERE, "..", "data", "leaderboard.json")
LEVELS = os.path.abspath(os.path.join(HERE, "..", "site", "anthocnet", "site", "js", "campaign", "levels.js"))
PROTOCOL = "anthocnet"
TAGS = "https://github.com/swarm-routing/AntHocNet.git"
RELEASE = re.compile(r"([0-9a-f]{40})\trefs/tags/(v\d+\.\d+\.\d+)(\^\{\})?")
METRICS = ("pdr", "delay99", "nrl")
READ_LEVELS = ("const { CHAPTERS, LEVELS } = await import(process.argv[1]);"
               "console.log(JSON.stringify({ chapters: CHAPTERS.map(({ n, cell }) => ({ n, cell })),"
               " levels: LEVELS.map(({ id, ref }) => ({ id, ref })) }));")


class Bad(Exception):
    """What stops the build."""


def read_levels(path: str = LEVELS) -> dict:
    out = subprocess.run(["node", "--input-type=module", "-e", READ_LEVELS, pathlib.Path(path).as_uri()],
                         check=True, capture_output=True, text=True, timeout=60).stdout
    return json.loads(out)


def tagged(refs: str) -> dict:
    """commit -> release tag, from git ls-remote's lines; an annotated tag's commit is its ^{} line."""
    return {m[1]: m[2] for m in map(RELEASE.fullmatch, refs.splitlines()) if m}


def releases(tries: int = 3) -> dict:
    for left in range(tries - 1, -1, -1):
        r = subprocess.run(["git", "ls-remote", "--tags", TAGS], capture_output=True, text=True, timeout=60, check=False)
        found = tagged(r.stdout)
        if not r.returncode and found:
            return found
        if left:
            time.sleep(2)
    raise Bad(f"git ls-remote --tags {TAGS}: {r.stderr.strip() or 'no release tag'}")


def shown(value, where: str) -> str:
    """The text the leaderboard page shows: two digits and a sign, also for a value that rounds to
    zero. Python's rounding (JavaScript's differs at a half), so the card only prints it."""
    if not isinstance(value, (int, float)):
        raise Bad(f"{where}: {value!r} is no number")
    return f"{value:+.2f}"


def cell(board: dict, family: str, released: dict) -> dict | None:
    """AntHocNet's paired row for the scenario, None when no recorded run of a release holds one."""
    rows = [r for r in board["rows"] if (r["family"], r["protocol"]) == (family, PROTOCOL) and r["protocol_commit"] in released]
    if not rows:
        return None
    if len(rows) > 1:
        raise Bad(f"{family}: {len(rows)} rows for {PROTOCOL}: the card shows one reference, choose it here")
    r = rows[0]
    return {"run": r["run"], "date": r["date"], "n": r["n"], "reference": r["reference"], "ns3": r["ns3_version"],
            "commit": r["protocol_commit"], "release": released[r["protocol_commit"]],
            "image": board["runs"][r["run"]]["campaign_image"]["digest"],
            "metrics": {m: [shown(r["metrics"][m][k], f"{family} {m} {k}") for k in ("delta", "ci95_lo", "ci95_hi")]
                        for m in METRICS}}


def build(levels: dict, board: dict, entries: list, released: dict) -> dict:
    recorded = {f for run in board["runs"].values() for f in run["scenarios"]}
    works = {e["key"]: e for e in entries}
    wrong = []
    for c in levels["chapters"]:
        if "cell" not in c:
            wrong.append(f"chapter {c['n']}: no `cell` (null where none is measured)")
        elif c["cell"] is not None and c["cell"] not in recorded:
            wrong.append(f"chapter {c['n']}: cell {c['cell']!r} is no scenario of a recorded run ({', '.join(sorted(recorded))})")
    for lv in levels["levels"]:
        if lv.get("ref") not in works:
            wrong.append(f"level {lv['id']}: ref {lv.get('ref')!r} is no key of docs/references.bib")
        elif not (bib.doi_link(works[lv["ref"]]) or "").startswith("https://"):
            wrong.append(f"level {lv['id']}: {lv['ref']} has neither a DOI nor an https page")
    if not levels["levels"]:
        wrong.append("no level read")
    if wrong:
        raise Bad("\n".join(wrong))
    return {
        "repo": board["repo"], "commit": board["commit"],
        "cells": {f: cell(board, f, released) for f in sorted({c["cell"] for c in levels["chapters"]} - {None})},
        "refs": {k: {"cite": bib.citation(works[k]).replace("*", ""), "href": bib.doi_link(works[k])}
                 for k in sorted({lv["ref"] for lv in levels["levels"]})},
    }


def main() -> None:
    with open(BOARD, encoding="utf-8") as f:
        board = json.load(f)
    data = build(read_levels(), board, bib.parse(sys.stdin.buffer.read().decode("utf-8")), releases())
    sys.stdout.buffer.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    measured = [f for f, c in data["cells"].items() if c]
    print(f"evidence.py: {len(measured)} scenario(s) with a result of a release ({', '.join(measured) or 'none'}), "
          f"{len(data['refs'])} work(s)", file=sys.stderr)


def self_test() -> None:
    metric = {"delta": 11.555, "ci95_lo": 10.4412, "ci95_hi": 12.6687, "p": 0.01}
    released = tagged(f"{'a' * 40}\trefs/tags/v1.0.0\n{'c' * 40}\trefs/tags/v1.1.0\n{'d' * 40}\trefs/tags/v1.1.0^{{}}\n"
                      f"{'e' * 40}\trefs/tags/v1.2.0-rc1\n{'f' * 40}\trefs/tags/nightly\n")
    assert released == {"a" * 40: "v1.0.0", "c" * 40: "v1.1.0", "d" * 40: "v1.1.0"}, released
    row = {"family": "grid", "protocol": PROTOCOL, "reference": "aodv", "run": "r1", "date": "2026-01-01", "n": 20,
           "ns3_version": "3.49", "protocol_commit": "a" * 40, "metrics": dict.fromkeys(METRICS, metric)}
    board = {"repo": "o/b", "commit": "b" * 40, "rows": [row, {**row, "family": "air", "protocol": "other"}],
             "runs": {"r1": {"campaign_image": {"digest": "sha256:1"}, "scenarios": {"grid": {}, "air": {}}}}}
    entries = bib.parse("@article{K1,\n  author = {Doe, A.},\n  title = {T},\n  year = {2004},\n  doi = {10.1/x}\n}\n"
                        "@article{K2,\n  author = {Doe, A.},\n  title = {T},\n  year = {2004}\n}\n")
    levels = {"chapters": [{"n": 1, "cell": "grid"}, {"n": 2, "cell": "air"}, {"n": 3, "cell": None}],
              "levels": [{"id": "1.1", "ref": "K1"}]}
    d = build(levels, board, entries, released)
    # 11.555 is +11.55 on the leaderboard; JavaScript's formatter would say 11.56
    assert d["cells"]["grid"]["metrics"]["pdr"] == ["+11.55", "+10.44", "+12.67"], d
    assert [shown(v, "") for v in (-0.001, 0.001, 0, -1234.5)] == ["-0.00", "+0.00", "+0.00", "-1234.50"]
    with tempfile.TemporaryDirectory(prefix="work#101 ") as tmp:  # a checkout's path is no URL
        js = os.path.join(tmp, "levels.mjs")
        with open(js, "w", encoding="utf-8") as f:
            f.write("export const CHAPTERS = [{ n: 1, cell: null, x: 1 }], LEVELS = [{ id: '1.1', ref: 'K1', x: 1 }];")
        assert read_levels(js) == {"chapters": [{"n": 1, "cell": None}], "levels": [{"id": "1.1", "ref": "K1"}]}
    assert d["cells"]["grid"]["release"] == "v1.0.0", d
    assert build(levels, board, entries, {"c" * 40: "v1.1.0"})["cells"]["grid"] is None, "a run of no release shows a number"
    assert d["cells"]["grid"]["image"] == "sha256:1" and d["commit"] == "b" * 40, d
    assert d["cells"]["air"] is None, "a scenario recorded for another protocol only shows a number"
    assert set(d["cells"]) == {"grid", "air"}, "a chapter with no scenario has one"
    assert d["refs"] == {"K1": {"cite": "Doe, T, 2004", "href": "https://doi.org/10.1/x"}}, d["refs"]
    for what, bad, says in (
            ("a scenario no run holds", {"chapters": [{"n": 1, "cell": "sea"}]}, "'sea' is no scenario"),
            ("a chapter that names none", {"chapters": [{"n": 1}]}, "no `cell`"),
            ("a key the bib lacks", {"levels": [{"id": "1.1", "ref": "K9"}]}, "'K9' is no key"),
            ("a level without a work", {"levels": [{"id": "1.1"}]}, "None is no key"),
            ("a work with no link", {"levels": [{"id": "1.1", "ref": "K2"}]}, "neither a DOI"),
            ("no level at all", {"levels": []}, "no level read")):
        try:
            build({**levels, **bad}, board, entries, released)
        except Bad as e:
            assert says in str(e), f"{what}: {e}"
        else:
            raise AssertionError(f"{what} was accepted")
    gap = {**row, "metrics": {**row["metrics"], "nrl": {**metric, "delta": None}}}
    for what, rows, says in (("two references for one scenario", [row, {**row, "reference": "olsr"}], "choose it here"),
                             ("a missing value", [gap], "grid nrl delta: None is no number")):
        try:
            build(levels, {**board, "rows": rows}, entries, released)
        except Bad as e:
            assert says in str(e), f"{what}: {e}"
        else:
            raise AssertionError(f"{what} was accepted")
    print("evidence.py: self-test passed")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif sys.argv[1:]:
        sys.exit(__doc__)
    else:
        try:
            main()
        except (Bad, bib.BibError) as e:
            sys.exit(f"evidence.py: {e}")
