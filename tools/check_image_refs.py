#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Every container image the site's sources name is one data/images.json lists (#386).

Usage:  python3 tools/check_image_refs.py            check site/ against data/images.json
        python3 tools/check_image_refs.py --self-test

A `ghcr.io/<owner>/<name>[:tag]` written in a file under site/ (the game's
translations, the hub's facts) must be a package of the data's org, listed in
its `packages`, and its tag, when it has one, one the data knows: a version
tag, a rolling tag or a pin. A package the data leaves out (`notListed`:
candidates, caches, frozen names) is refused with its reason. Without
data/images.json there is nothing to compare with: it says so and passes, as
the build does for the /images/ page. Stdlib only.
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
# A name or a tag ends with a letter or a digit: the full stop that closes a
# sentence is not part of it.
WORD = r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?"
# A tag is read whole, as the registry reads it (distribution/reference:
# [\w][\w.-]{0,127}): it may start with an underscore and end with an
# underscore or a hyphen, so `sim:latest_` is the tag `latest_`, not `latest`.
# Only the sentence's full stop is left out.
TAG = r"[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,126}[A-Za-z0-9_-])?"
REF = re.compile(rf"ghcr\.io/({WORD})/({WORD})(?::({TAG}))?")
TEXT = {".json", ".js", ".mjs", ".html", ".css", ".md", ".py", ".sh", ".txt"}


def known(data: dict) -> tuple[str, dict[str, set[str]], dict[str, str]]:
    """The org, each listed package's tags, and why each unlisted one is left out."""
    tags: dict[str, set[str]] = {}
    for p in data.get("packages", []):
        t: set[str] = set()
        for i in p.get("images", []):
            t.update(i.get("tags") or [], i.get("rolling") or [])
            if i.get("pin"):
                t.add(i["pin"])
        tags[p["name"]] = t
    return data.get("org", ""), tags, {n["name"]: n.get("why", "") for n in data.get("notListed", [])}


def problems(text: str, data: dict) -> list[str]:
    """What is wrong with the image references in `text`, one line each."""
    org, tags, unlisted = known(data)
    out = []
    for owner, name, tag in sorted(set(REF.findall(text))):
        ref = f"ghcr.io/{owner}/{name}" + (f":{tag}" if tag else "")
        if owner != org:
            out.append(f"{ref}: the owner is {owner}, the org's images are under {org}")
        elif name in unlisted:
            out.append(f"{ref}: not a listed image ({unlisted[name]})")
        elif name not in tags:
            out.append(f"{ref}: no package {name} in data/images.json")
        elif tag and tag not in tags[name]:
            out.append(f"{ref}: {name} has no tag {tag} in data/images.json")
    return out


def check(site: pathlib.Path, data_file: pathlib.Path) -> int:
    if not data_file.exists():
        print(f"check_image_refs.py: no {data_file.name}: nothing to compare with")
        return 0
    data = json.loads(data_file.read_text(encoding="utf-8"))
    bad, files = 0, 0
    for f in sorted(p for p in site.rglob("*") if p.is_file() and p.suffix in TEXT):
        found = problems(f.read_text(encoding="utf-8", errors="replace"), data)
        files += 1
        for line in found:
            bad += 1
            print(f"FAIL: {f.relative_to(site.parent)}: {line}")
    if bad:
        print(f"check_image_refs.py: FAIL ({bad})")
        return 1
    print(f"check_image_refs.py: ok ({files} files under {site.name}/, images as of {data.get('asOf', '?')})")
    return 0


def self_test() -> int:
    data = {"org": "acme", "packages": [{"name": "sim", "images": [
        {"tags": ["1.2"], "rolling": ["latest"], "pin": "1.2-abc"}]}],
        "notListed": [{"name": "sim-cache", "why": "a build cache"}]}
    ok = "run ghcr.io/acme/sim, ghcr.io/acme/sim:latest, ghcr.io/acme/sim:1.2 or ghcr.io/acme/sim:1.2-abc."
    assert problems(ok, data) == [], problems(ok, data)
    cases = {
        "ghcr.io/old/sim:1.2": "the owner is old",
        "ghcr.io/acme/sim-cache": "not a listed image (a build cache)",
        "ghcr.io/acme/other": "no package other",
        "ghcr.io/acme/sim:9.9": "no tag 9.9",
        "ghcr.io/acme/sim:latest_": "no tag latest_",    # the whole tag, not its known prefix
        "ghcr.io/acme/sim:latest-": "no tag latest-",
        "ghcr.io/acme/sim:_missing": "no tag _missing",  # not an untagged reference
    }
    for text, want in cases.items():
        got = problems(f"`docker run {text}` (x)", data)
        assert len(got) == 1 and want in got[0], (text, got)
    assert problems("ghcr.io/acme/sim:1.2 and ghcr.io/acme/sim:1.2", data) == []
    assert len(problems("ghcr.io/old/a ghcr.io/old/a ghcr.io/old/b", data)) == 2  # each reference once
    # check(): the walk over a site, with and without the data file.
    import contextlib
    import io
    import tempfile
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()) as said:
        site = pathlib.Path(d) / "site"
        (site / "a").mkdir(parents=True)
        (site / "a" / "ok.json").write_text('{"k": "ghcr.io/acme/sim:latest."}', encoding="utf-8")
        (site / "a" / "skipped.png").write_text("ghcr.io/old/sim", encoding="utf-8")  # not a text file: not read
        images = pathlib.Path(d) / "images.json"
        assert check(site, images) == 0 and "nothing to compare with" in said.getvalue(), said.getvalue()
        images.write_text(json.dumps(data), encoding="utf-8")
        assert check(site, images) == 0 and "ok (1 files under site/" in said.getvalue(), said.getvalue()
        (site / "bad.md").write_text("ghcr.io/old/sim and ghcr.io/acme/sim:9.9", encoding="utf-8")
        assert check(site, images) == 1, said.getvalue()
        for want in ("FAIL: site/bad.md: ghcr.io/old/sim: the owner is old", "no tag 9.9", "FAIL (2)"):
            assert want in said.getvalue(), (want, said.getvalue())
    print("check_image_refs.py self-test: ok")
    return 0


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        return self_test()
    if argv:
        print(__doc__)
        return 2
    return check(ROOT / "site", ROOT / "data" / "images.json")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
