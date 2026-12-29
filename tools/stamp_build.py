#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""The site's build marker (#28): which commit of this repository a page was built from.

GitHub serves a repository's own project Pages ahead of the org site for
/<repo>/, so a stale copy of /AntHocNet/ from another source once passed the
live smoke (it compared the core's hash, which had not changed). Every HTML
page of the assembled site therefore carries

    <meta name="swarm-site-build" content="<40-char commit>">

and the live smoke requires the commit it just deployed on the pages it fetches.

    stamp_build.py stamp <site-dir> <commit>   write the marker into every .html (replacing an older one)
    stamp_build.py check <site-dir> <commit>   exit 1 unless every .html carries exactly that marker
    stamp_build.py pins <site-dir>             write into each protocol's experiment page the commit its core was
                                               built from, as protocols.lock pins it (#110):
                                               <meta name="swarm-core-pin" content="<repo>@<commit> <tag or ->">
                                               and which build of the run code it belongs to, there and in the run
                                               code itself (RUN), so that a page left open across a deploy refuses
                                               the new build's Worker: <meta name="swarm-run-build" content="<hash> <module>.js?v=<hash>">
    stamp_build.py live <base-url> <commit> [--wait SECONDS] [PATH ...]
                                               fetch the pages (default: the hub, the project index, the game,
                                               its docs and its API, and every other protocol's page, one per
                                               protocols.lock entry, #433), and each PATH given besides (a
                                               project's class docs or docs/, #334, #437), until each carries
                                               the marker, or
                                               fail after SECONDS (default 900: Pages caches for 10 minutes)
    stamp_build.py --self-test
Stdlib only.
"""
from __future__ import annotations

import hashlib
import http.server
import os
import re
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

NAME = "swarm-site-build"
MARK = re.compile(r'<meta name="swarm-site-build" content="([^"]*)">')
PIN = re.compile(r'<meta name="swarm-core-pin" content="[^"]*">(<meta name="swarm-run-build" content="[^"]*">)?')
# What decides a run's numbers and its ns-3 kit; each file says its build in a line BUILD matches.
RUN = ("engine.js", "experiment-worker.js", "experiment-lib.js", "bench.js", "protocol.js", "tunables.js", "kit.js",
       "edits.js")
MODULE = re.compile(r"'\.\./([a-z0-9]+\.js\?v=[0-9a-f]+)'")
BUILD = re.compile(r"^((?:export )?const BUILD = )'[0-9a-f]*';$", re.MULTILINE)
HEAD = re.compile(r"<head(\s[^>]*)?>", re.IGNORECASE)
SHA = re.compile(r"[0-9a-f]{40}")
LIVE_PATHS = ("", "projects/", "AntHocNet/", "AntHocNet/docs/", "AntHocNet/api/")


def live_paths(lock: str | None = None) -> tuple[str, ...]:
    """LIVE_PATHS and each other protocol's page: its protocols.lock name is its path (ADR-0002 item 5), so a
    protocol added to the lock is checked live with no edit here (#433)."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import lock as lockfile  # tools/lock.py, stdlib only

    names = lockfile.read(lock) if lock else lockfile.read()
    return LIVE_PATHS + tuple(f"{n}/" for n in names if f"{n}/" not in LIVE_PATHS)


def also(extra, lock: str | None = None) -> tuple[str, ...]:
    """live_paths() and each extra path not already in it (#334: the class docs the build made). An extra path
    is relative to the site, ends in "/" and climbs nowhere: it is joined to the live site's URL."""
    paths = live_paths(lock)
    for p in extra:
        if not re.fullmatch(r"[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*/", p) or ".." in p.split("/"):
            raise ValueError(f"not a site path: {p!r}")
        if p not in paths:
            paths += (p,)
    return paths


def pages(site: str) -> list[str]:
    return sorted(os.path.join(d, f) for d, _, files in os.walk(site) for f in files if f.endswith(".html"))


def stamp(site: str, commit: str) -> list[str]:
    """Write the marker into every page; return the pages that have no <head> to carry it."""
    tag, bad = f'<meta name="{NAME}" content="{commit}">', []
    for path in pages(site):
        with open(path, encoding="utf-8") as f:
            text = f.read()
        if MARK.search(text):
            new = MARK.sub(tag, text, count=1)
        elif HEAD.search(text):
            new = HEAD.sub(lambda m: m.group(0) + tag, text, count=1)
        else:
            bad.append(os.path.relpath(path, site))
            continue
        if new != text:
            with open(path, "w", encoding="utf-8") as f:
                f.write(new)
    return bad


def check(site: str, commit: str) -> list[str]:
    errs = []
    for path in pages(site):
        with open(path, encoding="utf-8") as f:
            found = MARK.findall(f.read())
        if found != [commit]:
            errs.append(f"{os.path.relpath(path, site)}: marker {found or 'missing'}, expected {commit}")
    if not pages(site):
        errs.append("no pages found")
    return errs


def run_build(js: str) -> str:
    """Write into each RUN file of `js` which build of the run code it is of, and return it with the module that
    engine.js imports (nothing for one with no version): a hash of the files'
    content, engine.js's import naming the module by its own hash. Not the site's commit: a deploy that leaves the
    run code as it is keeps an offline copy, whose files may come from two deploys, usable."""
    text, h = {}, hashlib.sha256()
    for name in RUN:
        with open(os.path.join(js, name), encoding="utf-8") as f:
            text[name] = f.read()
        text[name], n = BUILD.subn(r"\1'';", text[name])
        if n != 1:
            raise ValueError(f"{name}: {n} BUILD lines, expected 1")
        h.update(name.encode() + b"\0" + text[name].encode() + b"\0")
    run = h.hexdigest()[:12]
    for name in RUN:
        with open(os.path.join(js, name), "w", encoding="utf-8") as f:
            f.write(BUILD.sub(rf"\1'{run}';", text[name]))
    module = MODULE.search(text["engine.js"])
    return f"{run} {module.group(1)}" if module else run


def pins(site: str, lock: str | None = None) -> list[str]:
    """Write each protocol's pin into its experiment page, which puts it in the CSV and the shared link
    (site/anthocnet/site/js/experiment.js); return the problems. A protocol this build has no page for is skipped."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import lock as lockfile  # tools/lock.py, stdlib only

    errs = []
    for name, pin in (lockfile.read(lock) if lock else lockfile.read()).items():
        path = os.path.join(site, name, "experiment.html")
        if not os.path.isfile(path):
            continue
        with open(path, encoding="utf-8") as f:
            text = PIN.sub("", f.read())
        try:
            run = run_build(os.path.join(site, name, "js"))
        except (OSError, ValueError) as e:
            errs.append(f"{name}: {e}")
            continue
        tag = f'<meta name="swarm-core-pin" content="{pin["repo"]}@{pin["commit"]} {pin["tag"]}">'
        tag += f'<meta name="swarm-run-build" content="{run}">'
        new = HEAD.sub(lambda m, tag=tag: m.group(0) + tag, text, count=1)
        if new == text:
            errs.append(f"{name}/experiment.html: no <head> to carry the pin")
            continue
        with open(path, "w", encoding="utf-8") as f:
            f.write(new)
    return errs


def seen(url: str) -> str:
    """The marker a live page carries: its commit, '' when it has none, or the error fetching it."""
    try:
        req = urllib.request.Request(f"{url}?nocache={time.time_ns()}", headers={"Cache-Control": "no-cache"})
        with urllib.request.urlopen(req, timeout=20) as r:
            m = MARK.search(r.read().decode("utf-8", "replace"))
        return m.group(1) if m else ""
    except (OSError, urllib.error.URLError) as e:
        return f"error: {e}"


def live(base: str, commit: str, paths, wait: float, pause: float = 20.0) -> list[str]:
    deadline = time.monotonic() + wait
    while True:
        got = {p: seen(base + p) for p in paths}
        stale = [f"{base}{p}: marker {v or 'missing'}, expected {commit}" for p, v in got.items() if v != commit]
        if not stale or time.monotonic() >= deadline:
            return stale
        time.sleep(pause)


def self_test() -> None:
    a, b = "a" * 40, "b" * 40
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "x"))
        for rel, text in (("index.html", "<!doctype html><html><head><title>t</title></head><body></body></html>"),
                          ("x/index.html", '<html><HEAD lang="en">\n<title>t</title></HEAD></html>'),
                          ("x/notes.txt", "<head>")):
            with open(os.path.join(d, rel), "w", encoding="utf-8") as f:
                f.write(text)
        assert check(d, a) and stamp(d, a) == [] and check(d, a) == [], check(d, a)
        with open(os.path.join(d, "x", "notes.txt"), encoding="utf-8") as f:
            assert f.read() == "<head>"  # only .html is touched
        assert stamp(d, b) == [] and check(d, b) == [] and len(check(d, a)) == 2  # restamped, never doubled
        with open(os.path.join(d, "index.html"), encoding="utf-8") as f:
            assert f.read().count(NAME) == 1
        with open(os.path.join(d, "bare.html"), "w", encoding="utf-8") as f:
            f.write("<p>no head</p>")
        assert stamp(d, b) == ["bare.html"] and any("bare.html: marker missing" in e for e in check(d, b))
        os.remove(os.path.join(d, "bare.html"))

        class Quiet(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args):
                super().__init__(*args, directory=d)

            def log_message(self, *args):
                pass

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_address[1]}/"
        try:
            assert live(base, b, ("", "x/"), wait=0) == []
            old = live(base, a, ("", "x/"), wait=0)  # a page with another build's marker fails the live check
            assert len(old) == 2 and f"marker {b}, expected {a}" in old[0], old
            assert "error:" in live(base, b, ("nope/",), wait=0)[0]
            # a deploy that lands while we wait is seen: restamp to a after the first poll
            threading.Timer(0.3, stamp, (d, a)).start()
            assert live(base, a, ("", "x/"), wait=5, pause=0.2) == []
            # every protocol page is checked, read from protocols.lock (#433): one served from another build fails
            lock = os.path.join(d, "protocols.lock")
            with open(lock, "w", encoding="utf-8") as f:
                f.write(f"AntHocNet o/AntHocNet {a} v1\nARA o/ARA {a} v1\n")
            paths = live_paths(lock)
            assert paths == LIVE_PATHS + ("ARA/",), paths
            os.makedirs(os.path.join(d, "ARA"))
            with open(os.path.join(d, "ARA", "index.html"), "w", encoding="utf-8") as f:
                f.write(f'<html><head><meta name="{NAME}" content="{b}"></head></html>')
            stale = live(base, a, ("", "ARA/"), wait=0)
            assert len(stale) == 1 and stale[0] == f"{base}ARA/: marker {b}, expected {a}", stale
            # each protocol's experiment page names its pin, written once; one this build lacks is skipped (#110)
            exp = os.path.join(d, "ARA", "experiment.html")
            with open(exp, "w", encoding="utf-8") as f:
                f.write("<html><head><title>x</title></head></html>")
            js = os.path.join(d, "ARA", "js")
            assert len(pins(d, lock)) == 1  # a page without its run code
            os.makedirs(js)
            tail = {"engine.js": "import create from '../ara.js?v=0123abcdef01';\n"}
            for n in RUN:
                with open(os.path.join(js, n), "w", encoding="utf-8") as f:
                    f.write(f"// {n}\nexport const BUILD = '';\n{tail.get(n, '')}")
            assert pins(d, lock) == [] and pins(d, lock) == []
            with open(exp, encoding="utf-8") as f:
                got = f.read()
            run = run_build(js)  # the same content, stamped again: the same build
            assert got == (f'<html><head><meta name="swarm-core-pin" content="o/ARA@{a} v1">'
                           f'<meta name="swarm-run-build" content="{run}"><title>x</title></head></html>'), got
            assert run.endswith(" ara.js?v=0123abcdef01"), run
            for n in RUN:
                with open(os.path.join(js, n), encoding="utf-8") as f:
                    assert f.read() == f"// {n}\nexport const BUILD = '{run.split()[0]}';\n{tail.get(n, '')}"
            with open(os.path.join(js, "protocol.js"), "a", encoding="utf-8") as f:
                f.write("// changed\n")
            assert run_build(js) != run
            with open(exp, "w", encoding="utf-8") as f:
                f.write("<p>no head</p>")
            assert pins(d, lock) == ["ARA/experiment.html: no <head> to carry the pin"]
            assert all(p in live_paths() for p in ("ARA/", "BeeAdHoc/", "Termite/", "HOPNET/")), live_paths()
            # the class docs the build made are checked besides the defaults, once each (#334)
            assert also(("ARA/api/", "swarm-core/api/", "ARA/api/"), lock) == paths + ("ARA/api/", "swarm-core/api/")
            assert also((), lock) == paths
            for bad in ("../x/", "/x/", "x", "https://e.x/", "a/../b/", ""):
                try:
                    also((bad,), lock)
                    raise AssertionError(bad)
                except ValueError:
                    pass
        finally:
            srv.shutdown()
    print("stamp_build.py self-test: ok")


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) == 2 and argv[0] == "pins":
        errs = pins(argv[1])
        for e in errs:
            print(e, file=sys.stderr)
        print(f"stamp_build.py pins: {'FAIL' if errs else 'ok'}")
        return 1 if errs else 0
    if len(argv) >= 3 and argv[0] in ("stamp", "check", "live") and SHA.fullmatch(argv[2]):
        cmd, where, commit, rest = argv[0], argv[1], argv[2], argv[3:]
        if cmd == "stamp" and not rest:
            errs = [f"{p}: no <head> to carry the marker" for p in stamp(where, commit)]
        elif cmd == "check" and not rest:
            errs = check(where, commit)
        elif cmd == "live":
            wait = 900.0
            if rest[:1] == ["--wait"] and len(rest) >= 2:
                wait, rest = float(rest[1]), rest[2:]
            try:
                paths = also(rest)
            except ValueError as e:
                print(f"stamp_build.py live: {e}", file=sys.stderr)
                return 2
            errs = live(where if where.endswith("/") else where + "/", commit, paths, wait)
        else:
            print(__doc__, file=sys.stderr)
            return 2
        for e in errs:
            print(e, file=sys.stderr)
        print(f"stamp_build.py {cmd}: {'FAIL, ' + str(len(errs)) + ' problems' if errs else 'ok'} ({commit[:12]})")
        return 1 if errs else 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
