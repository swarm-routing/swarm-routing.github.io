#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Google Tag Manager on every page of the site (#494): the one place for the container ID.

The maintainer asked for analytics (2026-12-02). The site loads Google's standard GTM head snippet
(the `gtm.start` / `event: 'gtm.js'` dataLayer push that loads gtm.js?id=<ID>), and the analytics tags
live inside the container. It goes high in <head>, as Google asks: right after <head>, or after the
page's charset declaration when it has one. Every .html page the build assembles carries it (the hub,
the project spaces, /references/, /images/, /pipeline/, /404.html, every play page, /duel/, and the
docs and API of every project), once, written by this pass; a redirect page (an old address,
<meta http-equiv="refresh">) carries none, so a moved link counts one page view, not two.

Google Consent Mode v2 (#499) comes first in the same block, before the loader: a `gtag('consent',
'default', ...)` dataLayer push, so GTM reads it before any tag fires. In the EEA, the UK and Switzerland
(REGIONS) `ad_storage`, `ad_user_data`, `ad_personalization` and `analytics_storage` are denied; elsewhere
`analytics_storage` is granted and the `ad_*` types are still denied. There is no banner, so no
`wait_for_update`: a visitor in REGIONS sends cookieless pings only, and no advertising storage is set
anywhere.

No `<noscript>` iframe: it only fires tags built for browsers without JavaScript, and Google Analytics
tags need JavaScript; every page that matters here (the game, the duel, the diagrams) needs it too.

Nothing here reaches the WebAssembly or a protocol's core (golden rule 10). The offline workers (#489)
answer only their own origin's requests, so googletagmanager.com is never cached or intercepted.

    gtm.py tag <site-dir>       add the consent default and the loader to every page (replacing an older
                                block, never doubling it)
    gtm.py check <site-dir>     exit 1 unless every page but a redirect carries exactly one loader, with
                                the consent default before it
    gtm.py live <base-url> [PATH ...]
                                fetch the live pages stamp_build.py checks (and each PATH) and require
                                the consent default before the loader
    gtm.py --self-test
Stdlib only.
"""
from __future__ import annotations

import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request

GTM_ID = "GTM-TS42HT9N"
BEGIN, END = "<!-- Google Tag Manager -->", "<!-- End Google Tag Manager -->"
# The EEA (the EU's 27, Iceland, Liechtenstein, Norway), the UK and Switzerland, as ISO 3166-1 alpha-2.
REGIONS = ("AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT",
           "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH")
ADS = "ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'"
CONSENT = ("<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}\n"
           f"gtag('consent','default',{{{ADS},analytics_storage:'denied',\n"
           f"region:[{','.join(repr(r) for r in REGIONS)}]}});\n"
           f"gtag('consent','default',{{{ADS},analytics_storage:'granted'}});</script>")
LOADER = (f"<script>(function(w,d,s,l,i){{w[l]=w[l]||[];w[l].push({{'gtm.start':\n"
           "new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],\n"
           "j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=\n"
           "'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);\n"
           f"}})(window,document,'script','dataLayer','{GTM_ID}');</script>")
SNIPPET = f"{BEGIN}\n{CONSENT}\n{LOADER}\n{END}"
BLOCK = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END), re.DOTALL)
HEAD = re.compile(r"<head(\s[^>]*)?>", re.IGNORECASE)
# The page's encoding declaration stays first: a browser looks for it in the first 1024 bytes.
CHARSET = re.compile(r"<meta\s+(charset=|http-equiv=[\"']?content-type)[^>]*>", re.IGNORECASE)
REFRESH = re.compile(r"<meta\s+http-equiv=[\"']?refresh", re.IGNORECASE)


def pages(site: str) -> list[str]:
    return sorted(os.path.join(d, f) for d, _, files in os.walk(site) for f in files if f.endswith(".html"))


def tagged(text: str) -> str | None:
    """The page with the loader (an older one replaced); None when it has no <head> to carry it."""
    if REFRESH.search(text):
        return BLOCK.sub("", text)
    if BLOCK.search(text):
        return BLOCK.sub(lambda _: SNIPPET, text, count=1)
    head = HEAD.search(text)
    if not head:
        return None
    end = text.lower().find("</head>", head.end())
    meta = CHARSET.search(text, head.end(), end if end >= 0 else len(text))
    at = (meta or head).end()
    return text[:at] + "\n" + SNIPPET + "\n" + text[at:]


def problem(text: str) -> str:
    """What is wrong with a page's loader ('' when nothing)."""
    n = len(BLOCK.findall(text))
    if REFRESH.search(text):
        return f"a redirect carries {n} GTM loaders, expected none" if n else ""
    if n != 1:
        return f"{n} GTM loaders, expected 1"
    block = BLOCK.search(text).group(0)
    if f"'{GTM_ID}'" not in block:
        return f"its GTM loader is not {GTM_ID}"
    consent, loader = text.find(CONSENT), text.find("googletagmanager.com/gtm.js")
    if consent < 0 or text.count("gtag('consent','default'") != 2:
        return "no consent mode default (or another one) with its GTM loader"
    if loader < 0 or consent > loader:
        return "its consent mode default does not come before the GTM loader"
    return ""


def tag(site: str) -> list[str]:
    """Write the loader into every page; return the pages with no <head> to carry it."""
    bad = []
    for path in pages(site):
        with open(path, encoding="utf-8") as f:
            text = f.read()
        new = tagged(text)
        if new is None:
            bad.append(os.path.relpath(path, site))
        elif new != text:
            with open(path, "w", encoding="utf-8") as f:
                f.write(new)
    return bad


def missing(site: str) -> list[str]:
    """Every page whose loader is missing, doubled or another container's (check_hub.py runs this)."""
    errs = []
    for path in pages(site):
        with open(path, encoding="utf-8") as f:
            why = problem(f.read())
        if why:
            errs.append(f"{os.path.relpath(path, site)}: {why}")
    return errs if pages(site) else ["no pages found"]


def live(base: str, paths) -> list[str]:
    errs = []
    for p in paths:
        try:
            req = urllib.request.Request(f"{base}{p}?nocache={time.time_ns()}", headers={"Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=20) as r:
                why = problem(r.read().decode("utf-8", "replace"))
        except (OSError, urllib.error.URLError) as e:
            why = f"error: {e}"
        if why:
            errs.append(f"{base}{p}: {why}")
    return errs


def self_test() -> None:
    assert SNIPPET.count(GTM_ID) == 1 and "event:'gtm.js'" in LOADER and "gtag(" not in LOADER
    # Consent Mode v2 (#499): denied in the 32 REGIONS, analytics granted elsewhere, ads denied everywhere.
    assert len(set(REGIONS)) == 32 and "UK" not in REGIONS and SNIPPET.index(CONSENT) < SNIPPET.index(LOADER)
    assert CONSENT.count("analytics_storage:'denied'") == 1 and CONSENT.count("analytics_storage:'granted'") == 1
    assert CONSENT.count(ADS) == 2 and "wait_for_update" not in CONSENT and "'GB','CH']" in CONSENT
    ok = f"<html><head>{SNIPPET}</head></html>"
    assert problem(ok) == ""
    assert problem(ok.replace(CONSENT, "")) == "no consent mode default (or another one) with its GTM loader"
    assert problem(ok.replace(CONSENT + "\n" + LOADER, LOADER + "\n" + CONSENT)) == (
        "its consent mode default does not come before the GTM loader")
    assert problem(ok.replace("</head>", "<script>gtag('consent','default',{})</script></head>")) == (
        "no consent mode default (or another one) with its GTM loader")
    # #494's block (the loader alone) is caught, then replaced by this one
    old = f"<html><head>{BEGIN}\n{LOADER}\n{END}</head></html>"
    assert problem(old) and tagged(old) == ok
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "x"))
        files = {"index.html": "<!doctype html><html><head><title>t</title></head><body></body></html>",
                 "x/index.html": '<html><HEAD lang="en">\n<title>t</title></HEAD></html>',
                 "x/old.html": '<html><head><meta http-equiv="refresh" content="0; url=/x/"></head></html>',
                 "x/notes.txt": "<head>"}
        for rel, text in files.items():
            with open(os.path.join(d, rel), "w", encoding="utf-8") as f:
                f.write(text)
        assert missing(d) == ["index.html: 0 GTM loaders, expected 1", "x/index.html: 0 GTM loaders, expected 1"], missing(d)
        assert tag(d) == [] and missing(d) == [], missing(d)
        assert tag(d) == [] and missing(d) == []  # a second pass never doubles it
        with open(os.path.join(d, "index.html"), encoding="utf-8") as f:
            text = f.read()
        assert text.startswith("<!doctype html><html><head>\n" + BEGIN) and text.count(GTM_ID) == 1, text
        cs = tagged('<html><head><title>t</title><meta charset="utf-8"></head></html>')
        assert cs.startswith('<html><head><title>t</title><meta charset="utf-8">\n' + BEGIN), cs
        with open(os.path.join(d, "x", "old.html"), encoding="utf-8") as f:
            assert GTM_ID not in f.read()  # a redirect counts no view
        with open(os.path.join(d, "x", "notes.txt"), encoding="utf-8") as f:
            assert f.read() == "<head>"  # only .html is touched
        # another container's loader is replaced, and caught before that
        with open(os.path.join(d, "index.html"), "w", encoding="utf-8") as f:
            f.write(text.replace(GTM_ID, "GTM-OTHER"))
        assert missing(d) == [f"index.html: its GTM loader is not {GTM_ID}"], missing(d)
        assert tag(d) == [] and missing(d) == []
        with open(os.path.join(d, "x", "old.html"), "w", encoding="utf-8") as f:
            f.write(files["x/old.html"].replace("<head>", "<head>" + SNIPPET))
        assert missing(d) == ["x/old.html: a redirect carries 1 GTM loaders, expected none"], missing(d)
        with open(os.path.join(d, "dup.html"), "w", encoding="utf-8") as f:
            f.write(f"<html><head>{SNIPPET}{SNIPPET}</head></html>")
        assert "dup.html: 2 GTM loaders, expected 1" in missing(d)
        with open(os.path.join(d, "bare.html"), "w", encoding="utf-8") as f:
            f.write("<p>no head</p>")
        assert tag(d) == ["bare.html"] and "bare.html: 0 GTM loaders, expected 1" in missing(d)
    with tempfile.TemporaryDirectory() as d:
        assert missing(d) == ["no pages found"]
    assert live("http://127.0.0.1:9/", ("",))[0].startswith("http://127.0.0.1:9/: error:")
    print("gtm.py self-test: ok")


def main(argv: list[str]) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) == 2 and argv[0] == "tag":
        errs = [f"{p}: no <head> to carry the GTM loader" for p in tag(argv[1])]
    elif len(argv) == 2 and argv[0] == "check":
        errs = missing(argv[1])
    elif len(argv) >= 2 and argv[0] == "live":
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import stamp_build  # the live pages the build marker is checked on

        base = argv[1] if argv[1].endswith("/") else argv[1] + "/"
        try:
            errs = live(base, stamp_build.also(argv[2:]))
        except ValueError as e:
            print(f"gtm.py live: {e}", file=sys.stderr)
            return 2
    else:
        print(__doc__, file=sys.stderr)
        return 2
    for e in errs:
        print(e, file=sys.stderr)
    print(f"gtm.py {argv[0]}: {'FAIL, ' + str(len(errs)) + ' problems' if errs else 'ok'} ({GTM_ID})")
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
