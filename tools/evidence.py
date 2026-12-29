#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Write evidence.json: what the card at the end of a campaign level shows of
the measured result and the paper (#101).

  python3 tools/evidence.py <AntHocNet checkout with site/anthocnet/ as its web/>
  python3 tools/evidence.py --self-test

Read, never typed:
  web/site/js/campaign/levels.js  which benchmarks scenario a chapter stands for
                                  (`cell`, null where none is measured) and which
                                  work a level's mechanism comes from (`ref`)
  data/leaderboard.json           AntHocNet's paired verdict for the scenario
                                  (golden rule 12; tools/leaderboard.py --check
                                  holds the file to its benchmarks commit)
  docs/references.bib             the works, at the AntHocNet commit of the pin

tools/build-site.sh runs it before AntHocNet's own build, so the file is part
of the offline game. A chapter that names a scenario no recorded run holds, or
a level that names a key the bib does not have, stops the build. A scenario
that is recorded, but not for AntHocNet, is null: the card says so and shows no
number. Needs node (it reads levels.js as the game does).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys

import bib

HERE = os.path.dirname(os.path.abspath(__file__))
BOARD = os.path.join(HERE, "..", "data", "leaderboard.json")
PROTOCOL = "anthocnet"
METRICS = ("pdr", "delay99", "nrl")
READ_LEVELS = ("const { CHAPTERS, LEVELS } = await import(process.argv[1]);"
               "console.log(JSON.stringify({ chapters: CHAPTERS.map(({ n, cell }) => ({ n, cell })),"
               " levels: LEVELS.map(({ id, ref }) => ({ id, ref })) }));")


class Bad(Exception):
    """What stops the build."""


def read_levels(path: str) -> dict:
    out = subprocess.run(["node", "--input-type=module", "-e", READ_LEVELS, "file://" + os.path.abspath(path)],
                         check=True, capture_output=True, text=True, timeout=60).stdout
    return json.loads(out)


def cell(board: dict, family: str) -> dict | None:
    """AntHocNet's paired row for the scenario, None when no recorded run holds one."""
    rows = [r for r in board["rows"] if (r["family"], r["protocol"]) == (family, PROTOCOL)]
    if not rows:
        return None
    if len(rows) > 1:
        raise Bad(f"{family}: {len(rows)} rows for {PROTOCOL}: the card shows one reference, choose it here")
    r = rows[0]
    return {"run": r["run"], "date": r["date"], "n": r["n"], "reference": r["reference"], "ns3": r["ns3_version"],
            "commit": r["protocol_commit"], "image": board["runs"][r["run"]]["campaign_image"]["digest"],
            "metrics": {m: [r["metrics"][m][k] for k in ("delta", "ci95_lo", "ci95_hi")] for m in METRICS}}


def build(levels: dict, board: dict, entries: list) -> dict:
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
        "cells": {f: cell(board, f) for f in sorted({c["cell"] for c in levels["chapters"]} - {None})},
        "refs": {k: {"cite": bib.citation(works[k]).replace("*", ""), "href": bib.doi_link(works[k])}
                 for k in sorted({lv["ref"] for lv in levels["levels"]})},
    }


def main(src: str) -> None:
    with open(BOARD, encoding="utf-8") as f:
        board = json.load(f)
    data = build(read_levels(os.path.join(src, "web", "site", "js", "campaign", "levels.js")), board,
                 bib.load(os.path.join(src, "docs", "references.bib")))
    with open(os.path.join(src, "web", "site", "evidence.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    shown = [f for f, c in data["cells"].items() if c]
    print(f"evidence.py: {len(shown)} scenario(s) with a result ({', '.join(shown) or 'none'}), "
          f"{len(data['refs'])} work(s)")


def self_test() -> None:
    metric = {"delta": 1.5, "ci95_lo": 1.0, "ci95_hi": 2.0, "p": 0.01}
    row = {"family": "grid", "protocol": PROTOCOL, "reference": "aodv", "run": "r1", "date": "2026-01-01", "n": 20,
           "ns3_version": "3.49", "protocol_commit": "a" * 40, "metrics": dict.fromkeys(METRICS, metric)}
    board = {"repo": "o/b", "commit": "b" * 40, "rows": [row, {**row, "family": "air", "protocol": "other"}],
             "runs": {"r1": {"campaign_image": {"digest": "sha256:1"}, "scenarios": {"grid": {}, "air": {}}}}}
    entries = bib.parse("@article{K1,\n  author = {Doe, A.},\n  title = {T},\n  year = {2004},\n  doi = {10.1/x}\n}\n"
                        "@article{K2,\n  author = {Doe, A.},\n  title = {T},\n  year = {2004}\n}\n")
    levels = {"chapters": [{"n": 1, "cell": "grid"}, {"n": 2, "cell": "air"}, {"n": 3, "cell": None}],
              "levels": [{"id": "1.1", "ref": "K1"}]}
    d = build(levels, board, entries)
    assert d["cells"]["grid"]["metrics"]["pdr"] == [1.5, 1.0, 2.0], d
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
            build({**levels, **bad}, board, entries)
        except Bad as e:
            assert says in str(e), f"{what}: {e}"
        else:
            raise AssertionError(f"{what} was accepted")
    try:
        build(levels, {**board, "rows": [row, {**row, "reference": "olsr"}]}, entries)
    except Bad:
        pass
    else:
        raise AssertionError("two references for one scenario: one was picked silently")
    print("evidence.py: self-test passed")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    if sys.argv[1] == "--self-test":
        self_test()
    else:
        try:
            main(sys.argv[1])
        except Bad as e:
            sys.exit(f"evidence.py: {e}")
