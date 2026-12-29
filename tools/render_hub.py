#!/usr/bin/env python3
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
"""Render the Colony Arena hub and one space per org project (ADR-0001).

Reads site/hub/projects.json (the facts an issue cannot say), data/hub.json
(what the issues say: each public repository's epics, their sub-issue counts
and its latest release, written by tools/hub_data.py; a missing file, or a
repository missing from it, renders "status not available" and never fails
the build), protocols.lock (the pinned
commits) and each project's public repository's CITATION.cff and
docs/references.bib (fetched at the pinned commit, else at main; missing,
empty or unreachable: no Cite or References section, never a failed build)
and Zenodo's record of the version it names, for that version's DOI, writes:
  <out>/index.html                 the hub: the colony map, the quest log,
                                   how the colony is built
  <out>/projects/index.html        every project, one card each
  <out>/projects/<id>/index.html   a project's page: what it does, where it
                                   sits, its package structure, diagrams,
                                   how to cite it, its references
  <out>/references/index.html      every work the projects cite, once
  <out>/images/index.html          the org's container images and their tags,
                                   from data/images.json (tools/images_data.py;
                                   missing: the page says the data is not
                                   available, never a failed build)
  <out>/arena/{,<id>/}index.html   redirects: a project page was at
                                   /arena/<id>/ until #102
  <out>/404.html                   the one page Pages serves for a missing
                                   address (#32): root-absolute links, and a
                                   "did you mean" for a project's name
  <out>/robots.txt, /sitemap.xml, /sitemap-hub.xml, /favicon.ico,
  <out>/arena/{icon.svg,icon-32.png,og.png}
                                   for search engines and link previews (#29):
                                   the sitemap index names this build's pages
                                   and mkdocs' sitemap of AntHocNet's docs
  <out>/arena/arena.{css,js}       the hub's assets (copied from site/hub/)
  <out>/arena/{tokens.css,shell.css,theme.js,shell.js}
                                   the site shell, copied from
                                   site/anthocnet/shell/: the one token file,
                                   the top bar's style, the day/night choice
The top bar is site/anthocnet/shell/topbar.html, the file the game, its docs
and its API reference take theirs from (shell/inject.py): this script reads it
as data and fills the same placeholders, so every page of the site has one
bar. It lives there, not here, because AntHocNet's CI fetches site/anthocnet/
alone; nothing under site/anthocnet/ reads this directory.
The map, the cards and every diagram are static HTML + SVG; arena.js only
adds the map's focus card, the walking ants, and the copy buttons and the
filter of the citation and references sections.

Usage: python3 tools/render_hub.py <out-dir>
       python3 tools/render_hub.py --self-test
Stdlib only.
"""
from __future__ import annotations

import hashlib
import html
import http.client
import io
import json
import os
import re
import shutil
import subprocess
import sys
import struct
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlencode, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bib  # noqa: E402  (vendored from swarm-routing/.github tools/fidelity/bib.py)
import diagrams as dg  # noqa: E402
import lock  # noqa: E402
import search_index  # noqa: E402

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
HUB = os.path.join(ROOT, "site", "hub")
DATA = os.path.join(ROOT, "data", "hub.json")
IMAGES = os.path.join(ROOT, "data", "images.json")
LEADERBOARD = os.path.join(ROOT, "data", "leaderboard.json")
SHELL = os.path.join(ROOT, "site", "anthocnet", "shell")  # the site shell: read and copied, never imported (GPL-2.0-only)
SHELL_ASSETS = ("tokens.css", "shell.css", "theme.js", "shell.js")
E = html.escape
GH = "https://github.com/swarm-routing"
CURRENT = ' aria-current="page"'
PROJECTS = "projects"  # where a project page lives: /projects/<id>/ (was /arena/<id>/, #102)

STATUS = {"live": ("Unlocked", "st-live"), "building": ("Under construction", "st-build"),
          "planned": ("Locked", "st-lock"), "unknown": ("Status not available", "st-none")}
SITE_REPO = "swarm-routing.github.io"
SITE = "https://swarm-routing.github.io"  # the site's address: canonical links, Open Graph, the sitemap (#29)
OG_IMAGE = ("og.png", 1200, 630, "The Colony Arena map: every swarm-routing project as a place in the colony.")
ICON_PNG = "icon-32.png"  # site/hub/: both PNGs are drawn from the built hub by test/og-image.mjs
KIND = {"protocol": "Protocol", "foundation": "Shared module", "tooling": "Tooling",
        "infrastructure": "Infrastructure", "data": "Data", "commons": "Org commons",
        "library": "Library", "adapter": "Simulator adapter", "runtime": "Runtime"}


def md(s: str) -> str:
    """The few marks projects.json uses: **bold**, `code`, [text](url)."""
    s = E(s, quote=False)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", r'<a href="\2">\1</a>', s)
    return s


# -- status, quests and the colony level: derived from data/hub.json, never typed (#104) --
def load_hub(path: str = DATA) -> dict:
    """data/hub.json, or {} when it is missing or unreadable (the build goes on)."""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        if not isinstance(d.get("repos"), dict) or not re.match(r"^\d{4}-\d\d-\d\d$", str(d.get("asOf"))):
            raise ValueError("no repos or no asOf date")
        return d
    except (OSError, ValueError, AttributeError) as e:
        print(f"render_hub.py: no issue data ({path}: {e}); every status reads 'status not available'", file=sys.stderr)
        return {}


def epic_status(e) -> str:
    """As swarm-routing/.github tools/epics/epics.py: Done / Dropped once the
    epic itself is closed; open, In progress with a sub-issue closed, else Planned."""
    if e["state"] == "closed":
        return "Dropped" if e.get("state_reason") == "not_planned" else "Done"
    return "In progress" if e["completed"] else "Planned"


def epic_title(title: str) -> str:
    """'[epic][protocol] ARA as …' and 'epic: …' -> the title alone (as epics.py)."""
    t = re.sub(r"^\s*(\[[^\]]*\]\s*)+", "", title)
    return re.sub(r"^\s*epic\s*:\s*", "", t, flags=re.I).strip()


def plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def whole(r) -> bool:
    """A repository record with every field repo_status and the pages read, each of its type."""
    def text(d, *keys):
        return all(isinstance(d.get(k), str) and d[k] for k in keys)

    def epic(e):
        return (isinstance(e, dict) and text(e, "title", "url", "state")
                and all(type(e.get(k)) is int for k in ("number", "total", "completed")))
    if not isinstance(r, dict) or not text(r, "url") or not isinstance(r.get("epics"), list):
        return False
    rel = r.get("release")
    return all(epic(e) for e in r["epics"]) and (rel is None or (isinstance(rel, dict) and text(rel, "tag", "url")))


def repo_status(name: str, hubdata: dict) -> dict:
    """What data/hub.json says about one repository. The rule, in this order:
      unknown   the repository is not in the data (or there is no data), or its
                record lacks a field the pages read
      live      its latest release is 1.0.0 or later
      building  an epic is In progress
      live      it has epics, none is open, and at least one is Done
      building  it has a release (a 0.x one)
      planned   otherwise: only Planned epics, or none, and no release
    """
    r = (hubdata.get("repos") or {}).get(name)
    if not whole(r):
        return {"status": "unknown", "text": "", "epics": [], "release": None, "source": "", "done": 0, "total": 0}
    epics = [dict(e, status=epic_status(e)) for e in r["epics"]]
    n = {k: sum(e["status"] == k for e in epics) for k in ("In progress", "Planned", "Done", "Dropped")}
    rel = r.get("release")
    m = re.match(r"^v?(\d+)\.", rel["tag"]) if rel else None
    if m and int(m.group(1)) >= 1:
        status = "live"
    elif n["In progress"]:
        status = "building"
    elif epics and not n["Planned"] and n["Done"]:
        status = "live"
    elif rel:
        status = "building"
    else:
        status = "planned"
    if n["In progress"]:
        work = plural(n["In progress"], "epic") + " in progress" + (f", {n['Planned']} planned" if n["Planned"] else "")
    elif n["Planned"]:
        work = plural(n["Planned"], "epic") + " planned"
    else:
        work = "every epic closed" if epics else "no epic yet"
    return {"status": status, "text": (f"{rel['tag']} released, " if rel else "no release, ") + work,
            "epics": epics, "release": rel, "source": f"{r['url']}/issues?q=label%3Aepic",
            "done": sum(e["completed"] for e in epics), "total": sum(e["total"] for e in epics)}


def apply_status(data: dict, hubdata: dict) -> None:
    """Give every project and repository of projects.json its generated status."""
    data["hub"] = hubdata
    for p in data["projects"]:
        p["gen"] = repo_status(p["repo"].split("/", 1)[1], hubdata)
        p["status"], p["statusText"] = p["gen"]["status"], p["gen"]["text"]
    for r in data["repos"]:
        r["gen"] = repo_status(r["repo"], hubdata)


def chip(p) -> str:
    label, cls = STATUS[p["status"]]
    return f'<span class="chip {cls}">{E(label)}{": " + E(p["statusText"]) if p["statusText"] else ""}</span>'


def as_of(data) -> str:
    """The date of the issue data, as a <time> the crawler can find; '' with no data."""
    d = data["hub"].get("asOf")
    return f'<time data-asof datetime="{E(d)}">{E(d)}</time>' if d else ""


# -- glyphs: one small building per kind of place -------------------------------
def glyph(kind: str) -> str:
    g = {
        "mound": '<path class="g-earth" d="M-46,22 C-40,-18 -18,-34 0,-34 C18,-34 40,-18 46,22 Z"/>'
                 '<ellipse class="g-hole" cx="0" cy="8" rx="9" ry="7"/><ellipse class="g-hole" cx="-19" cy="14" rx="5" ry="4"/>'
                 '<ellipse class="g-hole" cx="18" cy="-8" rx="5" ry="4"/>',
        "hive": "".join(f'<polygon class="g-wax" points="{_hexpts(x, y, 13)}"/>' for x, y in
                        [(-22, 6), (0, 6), (22, 6), (-11, -13), (11, -13), (0, -32)])
                + '<ellipse class="g-hole" cx="0" cy="8" rx="5" ry="4"/>',
        "spire": '<path class="g-clay" d="M-34,22 L-14,-12 L-8,-44 L0,-24 L8,-52 L14,-14 L34,22 Z"/>'
                 '<ellipse class="g-hole" cx="0" cy="12" rx="7" ry="6"/>',
        "zones": '<circle class="g-zone" cx="0" cy="-6" r="34"/><circle class="g-zone" cx="0" cy="-6" r="20"/>'
                 '<rect class="g-stone" x="-5" y="-30" width="10" height="48" rx="2"/>'
                 '<circle class="g-beacon" cx="0" cy="-32" r="5"/>',
        "chamber": '<rect class="g-stone" x="-44" y="-6" width="88" height="28" rx="4"/>'
                   '<path class="g-crown" d="M-18,-10 L-18,-30 L-9,-20 L0,-34 L9,-20 L18,-30 L18,-10 Z"/>',
        "lab": '<path class="g-glass" d="M-10,-40 h20 v16 l20,40 a6,6 0 0 1 -5,8 h-50 a6,6 0 0 1 -5,-8 l20,-40 z"/>'
               '<path class="g-liquid" d="M-22,6 h44 l7,14 a5,5 0 0 1 -4,4 h-50 a5,5 0 0 1 -4,-4 z"/>',
        "foundry": '<rect class="g-crate" x="-44" y="-2" width="40" height="24" rx="2"/>'
                   '<rect class="g-crate2" x="2" y="-2" width="40" height="24" rx="2"/>'
                   '<rect class="g-crate3" x="-22" y="-28" width="40" height="24" rx="2"/>'
                   '<path class="g-stroke" d="M-38,4 v12 M-28,4 v12 M-18,4 v12 M8,4 v12 M18,4 v12 M28,4 v12 M-16,-22 v12 M-6,-22 v12 M4,-22 v12"/>',
        "archive": '<rect class="g-stone" x="-40" y="-36" width="80" height="58" rx="4"/>'
                   '<path class="g-stroke" d="M-32,-20 h64 M-32,-4 h64 M-32,12 h64"/>'
                   '<rect class="g-book" x="-28" y="-33" width="7" height="12"/><rect class="g-book2" x="-19" y="-33" width="7" height="12"/>'
                   '<rect class="g-book" x="6" y="-17" width="7" height="12"/><rect class="g-book2" x="-10" y="-1" width="7" height="12"/>',
        "hall": '<path class="g-roof" d="M-46,-14 L0,-40 L46,-14 Z"/><rect class="g-stone" x="-40" y="-14" width="80" height="36"/>'
                '<path class="g-stroke" d="M-28,-10 v30 M-12,-10 v30 M12,-10 v30 M28,-10 v30"/>',
        "relay": '<path class="g-stroke" d="M-24,-30 a34,34 0 0 0 0,40 M24,-30 a34,34 0 0 1 0,40 M-14,-22 a20,20 0 0 0 0,24 M14,-22 a20,20 0 0 1 0,24"/>'
                 '<path class="g-stone" d="M-18,22 L-4,-12 h8 L18,22 Z"/><circle class="g-beacon" cx="0" cy="-12" r="6"/>',
        "scroll": '<rect class="g-sand" x="-34" y="-34" width="68" height="54" rx="3"/>'
                  '<ellipse class="g-earth" cx="-34" cy="-7" rx="7" ry="28"/><ellipse class="g-earth" cx="34" cy="-7" rx="7" ry="28"/>'
                  '<path class="g-stroke" d="M-22,-20 h44 M-22,-8 h44 M-22,4 h30"/>',
        "arena": '<ellipse class="g-arena" cx="0" cy="6" rx="46" ry="18"/><ellipse class="g-sand" cx="0" cy="4" rx="30" ry="10"/>'
                 '<path class="g-flag" d="M0,-6 v-34 l18,7 l-18,7"/>',
        "brood": '<path class="g-earth" d="M-46,22 C-42,-8 -24,-22 0,-22 C24,-22 42,-8 46,22 Z"/>'
                 + "".join(f'<ellipse class="g-sand" cx="{x}" cy="{y}" rx="7" ry="10"/>' for x, y in
                           [(-20, 8), (0, 8), (20, 8), (-10, -8), (10, -8)]),
        "gate": '<path class="g-stone" d="M-40,22 V-10 A40,30 0 0 1 40,-10 V22 Z"/>'
                '<path class="g-hole" d="M-20,22 V-4 A20,18 0 0 1 20,-4 V22 Z"/>'
                '<path class="g-stroke" d="M-40,-10 H-20 M20,-10 H40"/>',
        "burrow": '<path class="g-earth" d="M-48,22 C-40,-10 -20,-26 0,-26 C20,-26 40,-10 48,22 Z"/>'
                  '<ellipse class="g-hole" cx="-24" cy="12" rx="8" ry="7"/><ellipse class="g-hole" cx="22" cy="12" rx="8" ry="7"/>'
                  '<ellipse class="g-hole" cx="0" cy="-8" rx="7" ry="6"/><path class="g-stroke" d="M-18,8 L-6,-4 M18,8 L6,-4"/>',
        "maze": '<rect class="g-stone" x="-40" y="-34" width="80" height="56" rx="4"/>'
                '<path class="g-stroke" d="M-30,-24 H30 V12 H-20 V-14 H20 V2 H-10"/><circle class="g-beacon" cx="-10" cy="2" r="5"/>',
        "compass": '<circle class="g-stone" cx="0" cy="-6" r="32"/><path class="g-stroke" d="M0,-34 V22 M-28,-6 H28"/>'
                   '<path class="g-flag" d="M0,-30 L8,-6 L0,-2 L-8,-6 Z"/><circle class="g-beacon" cx="0" cy="-6" r="4"/>',
        "skep": '<path class="g-wax" d="M-36,22 C-36,-14 -20,-36 0,-36 C20,-36 36,-14 36,22 Z"/>'
                '<path class="g-stroke" d="M-34,8 H34 M-30,-6 H30 M-22,-20 H22"/><ellipse class="g-hole" cx="0" cy="16" rx="7" ry="5"/>',
        "pantry": '<rect class="g-stone" x="-46" y="14" width="92" height="8" rx="2"/>'
                  + "".join(f'<rect class="g-glass" x="{x}" y="-24" width="22" height="38" rx="5"/>'
                            f'<rect class="g-liquid" x="{x + 3}" y="-6" width="16" height="17" rx="3"/>'
                            f'<rect class="g-book" x="{x + 2}" y="-30" width="18" height="7" rx="2"/>' for x in (-40, -11, 18)),
        "screen": '<rect class="g-stone" x="-44" y="-38" width="88" height="56" rx="5"/>'
                  '<rect class="g-glass" x="-38" y="-32" width="76" height="44" rx="3"/>'
                  '<path class="g-stroke" d="M-30,4 L-14,-10 L0,-2 L16,-22 L30,-14"/><rect class="g-stone" x="-8" y="18" width="16" height="6"/>',
        "bridge": '<path class="g-stone" d="M-48,22 V-4 H48 V22 H34 A34,22 0 0 0 -34,22 Z"/>'
                  '<path class="g-stroke" d="M-48,-4 V-22 M-24,-4 V-22 M0,-4 V-22 M24,-4 V-22 M48,-4 V-22 M-48,-18 H48"/>',
    }
    return g[kind]


def _hexpts(x, y, r):
    import math
    return " ".join(f"{x + r * math.cos(math.radians(a)):.1f},{y + r * math.sin(math.radians(a)):.1f}"
                    for a in range(30, 390, 60))


# -- the colony map: six regions, as the org profile groups the repositories --------
# Every project names its region in projects.json ("group"); the map draws each region as a labelled
# backdrop and lays its places out inside it, so no place has a typed coordinate. The six names are the
# maintainer's (2026-11-22, #282); each stands for a section of swarm-routing/.github profile/README.md
# "Ecosystem Architecture". Layer 4 there holds Infra (what builds, runs or stores the experiments),
# Others (the org's commons and this site) and its AI sub-group.
REGIONS = {  # name: (the profile section, the projects.json repos-row layer); in the maintainer's order
    "Protocols": ("3. The Protocols", "3. Protocols"),
    "Adapters": ("2. Runtimes and adapters", "2. Runtimes and adapters"),
    "Core": ("1. Core", "1. Core"),
    "Infra": ("4. Infrastructure and tooling", "4. Infrastructure and tooling"),
    "Others": ("4. Infrastructure and tooling", "4. Infrastructure and tooling"),
    "AI": ("4. Infrastructure and tooling · AI", "4. Infrastructure and tooling"),
}
REGION_NOTE: dict[str, tuple[str, ...]] = {}  # a region with no place yet says why, in a few short lines
SITE_GROUP = "Others"  # this site, the place site_place() adds
MAP_W = {"wide": 1200, "narrow": 400}
MAP_ROWS = {  # regions side by side in a row, top to bottom
    "wide": [["Protocols"], ["Core", "Adapters"], ["Infra"], ["Others", "AI"]],
    "narrow": [["Protocols"], ["Core"], ["Adapters"], ["Infra"], ["Others"], ["AI"]],
}
MAP_COLS = {"wide": 5, "narrow": 2}  # a region wraps its places after this many, so each tag keeps room for its text
TAG_W = 178  # a place's name tag: room for the widest repository name (swarm-adapter-omnet) in a wide font (170 in DejaVu Sans)
TAG_H = 52  # its three lines: the name, the place, the status (#663: the last two on one line ran over its border)
TRAILS = [  # pheromone trails = the dependency graph (diagrams.ORG_EDGES)
    (a, b) for a, b, _ in dg.ORG_EDGES
]


def check_groups(data) -> None:
    """Every project is in one of the six regions, the one its repository's row in projects.json says:
    the same layer, and the AI region exactly for the AI group."""
    rows = {r["repo"]: r for r in data["repos"]}
    for p in data["projects"]:
        g = p.get("group")
        if g not in REGIONS:
            raise SystemExit(f"render_hub.py: {p['id']}: group {g!r} is not one of {list(REGIONS)}")
        r = rows.get(p["repo"].split("/", 1)[1])
        if r and (r["layer"] != REGIONS[g][1] or (r.get("group") == "AI") != (g == "AI")):
            raise SystemExit(f"render_hub.py: {p['id']}: group {g} disagrees with its repository's row "
                             f"({r['layer']}{' · ' + r['group'] if r.get('group') else ''})")


def region_layout(places, cols=None, width=1200, rows=None):
    """Each region's box (x, y, w, h) and each place's centre. A row's regions share its width by their
    number of places (a region with none takes one cell); within a region the place with the most trails
    to the others goes in the middle, so its trails stay short."""
    rows = rows or MAP_ROWS["wide"]
    m, gap, head, cell = 16, 16, 30, 164
    links = {}
    for a, b in TRAILS:
        links.setdefault(a, set()).add(b)
        links.setdefault(b, set()).add(a)
    boxes, at, y = {}, {}, m
    for row in rows:
        group = {n: [p["id"] for p in places if p["group"] == n] for n in row}
        for n, ids in group.items():
            inner = {i: len(links.get(i, set()) & set(ids)) for i in ids}
            hub = max(ids, key=lambda i: inner[i], default=None)
            if hub is not None and inner[hub] >= 2:
                ids.remove(hub)
                ids.insert(len(ids) // 2, hub)
        span = {n: min(cols or 99, max(1, len(ids))) for n, ids in group.items()}
        lines = max(-(-max(1, len(ids)) // span[n]) for n, ids in group.items())
        free = width - 2 * m - gap * (len(row) - 1)
        x, h = m, head + lines * cell + 6
        for n in row:
            w = free * span[n] / sum(span.values())
            boxes[n] = (round(x), y, round(w), h)
            ids = group[n]
            for k, pid in enumerate(ids):
                line, col = divmod(k, span[n])
                on_line = min(span[n], len(ids) - line * span[n])
                at[pid] = (round(x + (col + 0.5) * w / on_line), y + head + 66 + line * cell)
            x += w + gap
        y += h + gap
    return boxes, at, y - gap + m


def colony_svg(projects, site, layout: str) -> str:
    """One drawing of the map: `wide` for a screen, `narrow` for a phone (the page shows one of the two)."""
    ps = [site] + projects  # this site first: its trails run to AntHocNet, above it
    by = {p["id"]: p for p in ps}
    w = MAP_W[layout]
    boxes, at, h = region_layout(ps, MAP_COLS[layout], w, MAP_ROWS[layout])
    regions, labels = [], []  # the backdrops go under the trails, their names and notes over them
    for n, (x, y, bw, bh) in boxes.items():
        names = ", ".join(by[i]["name"] for i in at if by[i]["group"] == n) or "no place yet"
        lines = REGION_NOTE.get(n, ()) if not any(by[k]["group"] == n for k in at) else ()
        note = (f'<rect class="region-card" x="{x + 12}" y="{y + 44}" width="{bw - 24}" height="{17 * len(lines) + 16}" rx="9"/>'
                + "".join(f'<text x="{x + bw / 2:.0f}" y="{y + 64 + 17 * i}" class="region-n">{E(t)}</text>'
                          for i, t in enumerate(lines))) if lines else ""
        regions.append(f'<g class="region" data-region="{E(n)}"><title>{E(n)}: {E(names)}</title>'
                       f'<rect x="{x}" y="{y}" width="{bw}" height="{bh}" rx="16"/></g>')
        labels.append(f'<text x="{x + 14}" y="{y + 21}" class="region-t">{E(n)}</text>{note}')
    trails = []
    for i, (a, b) in enumerate(TRAILS):
        (x1, y1), (x2, y2) = at[a], at[b]
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2 + 28
        live = all(by[k]["status"] in ("live", "building") for k in (a, b))
        trails.append(f'<path id="trail-{layout}-{i}" class="trail{" trail-live" if live else ""}" '
                      f'd="M{x1},{y1 + 18} Q{mx},{my} {x2},{y2 + 18}"/>')
    places = []
    for p in ps:
        x, y = at[p["id"]]
        label, cls = STATUS[p["status"]]
        href = p.get("href") or f"{PROJECTS}/{p['id']}/"
        # The label starts with the tag's visible text in its order (name, place, status), so that text stays
        # inside the accessible name (WCAG 2.5.3, axe's label-content-name-mismatch); arena.js splits it at the first ': '.
        aria = (f"{p['name']}: {p['place']}, {label}. {p['group']} region: {KIND.get(p['kind'], p['kind'])}"
                f"{', ' + p['statusText'] if p['statusText'] else ''}.")
        lockmark = ('<g class="padlock" transform="translate(34,-34)"><rect x="-8" y="-2" width="16" height="13" rx="2"/>'
                    '<path d="M-5,-2 v-4 a5,5 0 0 1 10,0 v4"/></g>') if p["status"] == "planned" else ""
        scaffold = ('<path class="scaffold" d="M-50,24 L-50,-44 M50,24 L50,-44 M-50,-10 H50 M-50,-44 L50,24 M50,-44 L-50,24"/>'
                    if p["status"] == "building" else "")
        places.append(
            f'<a class="place {cls}" href="{E(href)}" data-id="{E(p["id"])}" data-status="{p["status"]}" aria-label="{E(aria)}">'
            f'<g transform="translate({x},{y})"><ellipse class="pad" cx="0" cy="24" rx="64" ry="18"/>'
            f'<g class="bld">{glyph(p["glyph"])}</g>{scaffold}{lockmark}'
            f'<g class="tag"><rect x="-{TAG_W // 2}" y="40" width="{TAG_W}" height="{TAG_H}" rx="9"/>'
            f'<text x="0" y="57" class="tag-t">{E(p["name"])}</text> '
            f'<text x="0" y="71" class="tag-s">{E(p["place"])}</text> '
            f'<text x="0" y="85" class="tag-s tag-status">{E(label)}</text></g></g></a>')
    return (
        f'<svg class="colony colony-{layout}" viewBox="0 0 {w} {h}" role="group" '
        f'aria-label="The colony map: every swarm-routing project as a place, in six regions '
        f'({", ".join(REGIONS)}); trails are dependencies">'
        f'<defs><radialGradient id="map-glow-{layout}" cx="50%" cy="40%" r="70%"><stop offset="0" class="sky0"/>'
        '<stop offset="1" class="sky1"/></radialGradient></defs>'
        f'<rect class="field" x="0" y="0" width="{w}" height="{h}" rx="22" fill="url(#map-glow-{layout})"/>'
        '<g class="dirt">' + "".join(
            f'<circle cx="{(i * 137) % w}" cy="{(i * 251) % h}" r="{1 + i % 3}"/>' for i in range(70 * h // 640)) + '</g>'
        '<g class="regions">' + "".join(regions) + '</g>'
        '<g class="trails">' + "".join(trails) + '</g><g class="ants" aria-hidden="true"></g>'
        '<g class="region-labels">' + "".join(labels) + '</g>'
        '<g class="places">' + "".join(places) + '</g></svg>')


def colony_map(projects, site) -> str:
    """The map twice, wide and narrow: arena.css shows the one that fits, so a phone reads the place names."""
    return (
        '<div class="map-wrap">' + colony_svg(projects, site, "wide") + colony_svg(projects, site, "narrow") +
        '<aside class="map-card" id="map-card" aria-live="polite"><p class="mc-k">Pick a place</p>'
        '<p class="mc-t">Hover or tab through the colony.</p><p class="mc-s">Every building is a project of the '
        'organisation; every trail is a dependency an ant walks.</p></aside></div>')


def site_place(hubdata: dict) -> dict:
    """This site as a place on the map; its status from its own repository's issues."""
    gen = repo_status(SITE_REPO, hubdata)
    return {"id": "site", "name": "Colony Arena", "place": "Arena", "glyph": "arena", "kind": "site", "group": SITE_GROUP,
            "status": gen["status"], "statusText": gen["text"], "gen": gen, "href": "#build"}


# -- per-project diagrams ---------------------------------------------------------------
ANT_PORTS = ["IClock", "IRng", "INeighborProvider", "ITimerScheduler", "ILinkState", "IRouterObserver"]
PLANNED_PORTS = ["clock port", "rng port", "neighbour port", "timer port", "link-state port", "observer port"]


def protocol_hex(pid, live, core_rows, module):
    adapters = [("l", "ns-3 adapter", [f"contrib module {module}", "header ⇄ message", "timers, queue",
                                       "on swarm-core"], "GPL-2.0-only")]
    if live:
        adapters.append(("r", "browser adapter", ["core/ → WebAssembly", "-ffp-contract=off",
                                                  "detSin / detCos", "this site"], "GPL-2.0-only"))
    else:
        adapters.append(("r", "browser adapter", ["core/ → WebAssembly", "when the protocol", "reaches the site",
                                                  "(site#13)"], "GPL-2.0-only"))
    return dg.hexagon(
        f"{pid}-hex", f"{pid}: hexagonal architecture",
        f"{pid}'s simulator-agnostic core in the centre, reached only through ports; the ns-3 module and the "
        f"browser adapter outside only convert headers and carry out the core's route decisions.",
        "Ports and adapters: <code>core/</code> includes no simulator header; time, randomness, neighbours "
        "and timers arrive through ports, and every adapter only carries out the core's decisions."
        + ("" if live else " Dashed: planned."),
        "core/", core_rows, ANT_PORTS if pid == "AntHocNet" else PLANNED_PORTS, adapters, planned=not live)


def protocol_pkgs(pid, module, live, tree=()):
    """`tree` is the project's package table (projects.json): a package the
    table has as present is drawn solid, whether or not this site builds it."""
    def planned(*paths):
        return not any(row[0] in paths and row[3] == "present" for row in tree)
    # Every protocol builds on swarm-core (org golden rule 4; swarm-adapter-ns3 docs/adopters.md): core/ on
    # swarm::core's simulator-free primitives (dual-licensed), the ns-3 module on the swarm-core contrib module's
    # SwarmRoutingBase (GPL), which builds on swarm::core: two packages, so no edge points from core to GPL code.
    # Laid out so every edge joins neighbours (or crosses only a gap): no edge runs through a package.
    pk = [
        {"key": "swcore", "name": "swarm::core", "stereo": "MIT OR GPL-2.0-only", "col": 0, "row": 0,
         "rows": ["ports, RouteDecision", "VisitedPath, DedupHistory", "PheromoneTable, wire helpers"],
         "cls": "d-ext"},
        {"key": "core", "name": "core", "stereo": "MIT OR GPL-2.0-only", "col": 1, "row": 0,
         "rows": ["algorithm, messages, codec", "ports (injected)", "unit tests"], "planned": planned("core/")},
        {"key": "site", "name": "Colony Arena", "stereo": "this site", "col": 2, "row": 0,
         "rows": ["core/ → WebAssembly", "pinned in protocols.lock"], "cls": "d-ext", "planned": not live},
        {"key": "swarm", "name": "swarm-core (ns-3 module)", "stereo": "GPL-2.0-only", "col": 0, "row": 1,
         "rows": ["SwarmRoutingBase", "DeferredPacketQueue", "WifiLinkMonitor"], "cls": "d-ext"},
        {"key": "ns3", "name": f"ns3::{module}", "stereo": "GPL-2.0-only", "col": 1, "row": 1,
         "rows": ["header codec, adapter", "helper, examples", "test.py suite"], "planned": planned("ns3/", f"ns3/{module}/")},
        {"key": "docs", "name": "docs", "stereo": "GPL-2.0-only", "col": 2, "row": 1,
         "rows": ["fidelity sheet", "paper § → implementation", "parameters with sources"], "planned": planned("docs/", "docs/fidelity.md")},
        {"key": "bench", "name": "sim-tools::routing-bench", "stereo": "harness", "col": 1, "row": 2,
         "rows": ["arm registration", "##RUN## / ##BENCH## lines"], "cls": "d-ext"},
    ]
    deps = [("core", "swcore", "«use»", "use"), ("ns3", "core", "«use»", "use"), ("ns3", "swarm", "«use»", "use"),
            ("swarm", "swcore", "builds on", "use"), ("ns3", "bench", "registers arm", "flow"),
            ("site", "core", "builds", "use"), ("docs", "core", "cites", "use")]
    return dg.packages(
        f"{pid}-pkg", f"{pid}: package diagram",
        f"UML package diagram of {pid}: the core package on swarm-core's simulator-free primitives, the ns-3 "
        f"module that uses it on the swarm-core contrib module, the docs, the sim-tools harness the module "
        f"registers with, and this site.",
        "Package diagram (UML): dashed arrows are «use» dependencies; the licence of each package is its "
        "stereotype. The dependency never points from <code>core</code> to GPL-only code."
        + ("" if live else " Dashed outlines: planned."), pk, deps)


SEQ = {
    "AntHocNet": dict(
        actors=["source S", "node 1", "node 2", "destination D"],
        steps=[("self", 0, "data for D, no pheromone"),
               ("frame", "opt [no route: reactive set-up]", 6),
               ("msg", 0, 1, "reactive forward ant (broadcast)", "ctl"),
               ("msg", 1, 2, "forward ant, visited[] grows", "ctl"),
               ("msg", 2, 3, "forward ant", "ctl"),
               ("msg", 3, 2, "backward ant: deposit τ(2→D)", "back"),
               ("msg", 2, 1, "backward ant: deposit τ(1→2)", "back"),
               ("msg", 1, 0, "backward ant: deposit τ(S→1)", "back"),
               ("msg", 0, 1, "data, next hop drawn ∝ τ^β", "data"),
               ("msg", 1, 2, "data", "data"),
               ("msg", 2, 3, "data", "data"),
               ("frame", "loop [every ProactiveInterval while the session lives]", 2),
               ("msg", 0, 1, "proactive forward ant (unicast, may broadcast)", "ctl"),
               ("msg", 1, 0, "… backward ant refreshes pheromone", "back"),
               ("frame", "alt [link 1→2 breaks]", 2),
               ("self", 1, "repair ant if no other route, else …"),
               ("msg", 1, 0, "LinkFail: discount τ via 1", "ctl")]),
    "ARA": dict(
        actors=["source S", "node 1", "node 2", "destination D"],
        steps=[("frame", "opt [route discovery]", 6),
               ("msg", 0, 1, "FANT (flooded, seq no.)", "ctl"),
               ("msg", 1, 2, "FANT: pheromone back to S", "ctl"),
               ("msg", 2, 3, "FANT", "ctl"),
               ("msg", 3, 2, "BANT: pheromone towards D", "back"),
               ("msg", 2, 1, "BANT", "back"),
               ("msg", 1, 0, "BANT", "back"),
               ("frame", "loop [route maintenance: no ants]", 3),
               ("msg", 0, 1, "data: reinforces τ(S→1)", "data"),
               ("msg", 1, 2, "data: reinforces τ(1→2)", "data"),
               ("self", 2, "τ evaporates on every link over time"),
               ("frame", "alt [link 1→2 fails]", 2),
               ("self", 1, "try another next hop"),
               ("msg", 1, 0, "route error (if none left)", "ctl")]),
    "BeeAdHoc": dict(
        actors=["source S", "node 1", "destination D"],
        steps=[("self", 0, "data for D waits for a route"),
               ("frame", "opt [no forager for D]", 4),
               ("msg", 0, 1, "scout (broadcast, expanding ring)", "ctl"),
               ("msg", 1, 2, "scout", "ctl"),
               ("msg", 2, 1, "returning scout carries the path", "back"),
               ("msg", 1, 0, "path: a forager for D", "back"),
               ("msg", 0, 1, "data + trailer: source route, a piggybacked forager", "data"),
               ("msg", 1, 2, "data delivered", "data"),
               ("msg", 2, 1, "swarm: foreign foragers sent home", "back"),
               ("msg", 1, 0, "swarm", "back"),
               ("frame", "alt [link S→1 fails]", 1),
               ("self", 0, "foragers via node 1 removed")]),
    "Termite": dict(
        actors=["node A", "node 1", "node 2", "node B"],
        steps=[("msg", 0, 1, "data A→B carries A's pheromone", "data"),
               ("self", 1, "τ(→A via A) ↑"),
               ("msg", 1, 2, "data, next hop drawn ∝ τ", "data"),
               ("self", 2, "τ(→A via 1) ↑"),
               ("msg", 2, 3, "data delivered", "data"),
               ("self", 3, "τ(→A via 2) ↑: a route home for free"),
               ("msg", 3, 2, "data B→A follows τ(→A)", "data"),
               ("msg", 2, 1, "… and lays τ(→B)", "data"),
               ("self", 1, "all τ decays with time"),
               ("msg", 1, 0, "data delivered", "data")]),
    "HOPNET": dict(
        actors=["source S", "border of S's zone", "border of next zone", "destination D"],
        steps=[("frame", "loop [inside each zone: proactive]", 1),
               ("self", 0, "local ants keep intrazone routes"),
               ("frame", "opt [D outside S's zone: reactive]", 4),
               ("msg", 0, 1, "forward ant to a border node", "ctl"),
               ("msg", 1, 2, "ant hops zone to zone", "ctl"),
               ("msg", 2, 3, "D inside this zone: intrazone route", "ctl"),
               ("msg", 3, 0, "backward ant: pheromone along borders", "back"),
               ("msg", 0, 3, "data along the zone path", "data")]),
}


def project_diagrams(p, pins) -> list[str]:
    pid = p["id"]
    out = []
    if p["kind"] == "protocol" and pid not in SEQ:  # its mechanism is not drawn; its packages come from the tree
        out.append(protocol_pkgs(pid, pid.lower(), pid in pins, p.get("tree", ())))
    elif p["kind"] == "protocol":
        live = pid in pins  # drawn from the code this site builds at its pin, else from the paper
        s = SEQ[pid]
        out.append(dg.sequence(
            f"{pid}-seq", f"{pid}: how a route forms (UML sequence diagram)",
            f"Sequence diagram of {pid}'s mechanism across {len(s['actors'])} lifelines: " + "; ".join(
                st[3] if st[0] == "msg" else st[2] for st in s["steps"] if st[0] in ("msg", "self")) + ".",
            "Sequence diagram (UML): solid arrows are control messages, dashed arrows return, bold arrows "
            "carry data; boxes are combined fragments (<code>opt</code>, <code>loop</code>, <code>alt</code>). "
            # A pin alone does not make a drawing: only AntHocNet's was read from its code.
            + ("Read from AntHocNet's <code>core/</code> and its ant-types page." if live and pid == "AntHocNet" else
               "Drawn from the paper; the repository's fidelity sheet is the authority once written."),
            s["actors"], s["steps"]))
        module = {"AntHocNet": "anthocnet"}.get(pid, pid.lower())
        rows = {
            "AntHocNet": ["AntRouterLogic::onReceiveAnt", "PheromoneEngine, PheromoneTable",
                          "AntMessage codec (kWireVersion)", "VisitedPath, AntHistory"],
            "ARA": ["FANT / BANT handling", "pheromone + evaporation", "duplicate detection"],
            "BeeAdHoc": ["scout, forager store, swarm", "source-route trailer", "battery (energy) metric"],
            "Termite": ["pheromone on data packets", "randomised forwarding", "decay"],
            "HOPNET": ["zone membership", "intrazone tables", "border-hopping ants"],
        }[pid]
        out.append(protocol_hex(pid, live, rows, module))
        out.append(protocol_pkgs(pid, module, live, p.get("tree", ())))
    elif pid == "swarm-adapter-ns3":
        out.append(dg.classes(
            # swarm-adapter-ns3 v2.0.0 AGENTS.md: the primitives come from swarm-core's release (swarm-core.lock), core/ is gone
            "swarm-core-cls", "swarm-adapter-ns3: the ns-3 glue on swarm-core's primitives (UML class diagram)",
            "Class diagram of the swarm-core module, simplified. From swarm-core's release, linked as swarm::core and "
            "simulator-free: VisitedPath, PheromoneTable, RouteDecision, the ILinkState and ILinkMetric interfaces, "
            "evaporation and roulette selection. In this repository's model, the ns-3 glue: SwarmRoutingBase, "
            "DeferredPacketQueue, WifiLinkMonitor realising ILinkState, EnergyMetricHook and IslLinkMonitor.",
            "Class diagram (UML) of the main types, simplified (the module's record is "
            "<code>docs/api-surface.txt</code>, swarm-core keeps its own; <code>IslLinkMonitor</code> is "
            "experimental). Dashed frames are the packages: <code>swarm::core</code> is fetched from the swarm-core "
            "release <code>swarm-core.lock</code> names, not kept here. Hollow triangles: interface realisation; "
            "open arrows: «use». Only <code>model</code> includes <code>ns3/*</code>.",
            [("swarm::core (swarm-core release)", "MIT OR GPL-2.0-only", 20, 20, 470, 470, [
                ("VisitedPath", None, ["+ push(node) : bool", "+ contains(node) : bool", "- cap : size_t"], 40, 70),
                ("PheromoneTable", None, ["+ get(dst, via) : double", "+ deposit(dst, via, Δτ)", "+ evaporate(ρ)"], 270, 70),
                ("RouteDecision", None, ["+ action : Forward|Drop|Queue", "+ nextHop : NodeId"], 40, 210),
                ("roulette", "function", ["+ pick(weights, rng)"], 270, 220),
                ("ILinkState", "interface", ["+ isUp(nbr) : bool"], 40, 340),
                ("ILinkMetric", "interface", ["+ cost(nbr) : double"], 270, 340)]),
             ("model", "GPL-2.0-only · ns-3", 520, 20, 470, 470, [
                ("SwarmRoutingBase", None, ["ns3::Ipv4RoutingProtocol", "+ execute(RouteDecision)"], 540, 70),
                ("DeferredPacketQueue", None, ["+ enqueue(p, dst)", "- cap : size_t"], 770, 70),
                ("WifiLinkMonitor", None, ["MAC tx-failure traces"], 540, 210),
                ("IslLinkMonitor", None, ["satellite ISL state"], 770, 210),
                ("EnergyMetricHook", None, ["ns3::EnergySource"], 655, 340)])],
            [("WifiLinkMonitor", "ILinkState", "real", ""), ("IslLinkMonitor", "ILinkState", "real", ""),
             ("EnergyMetricHook", "ILinkMetric", "real", ""), ("SwarmRoutingBase", "RouteDecision", "use", "«use»"),
             ("PheromoneTable", "roulette", "use", ""), ("SwarmRoutingBase", "DeferredPacketQueue", "use", "")]))
        out.append(dg.pipeline(
            "swarm-core-gate", "swarm-core: the determinism gate",
            "The determinism gate: build swarm-core-seed, run it with seed 1 twice and compare the output byte "
            "for byte, then run seed 2 and require a difference.",
            "The determinism gate every run of its CI has (org invariant 5).",
            [("build", ["ns3-build-contrib", "--strict-warnings"], ""), ("seed=1", ["run A"], ""),
             ("seed=1", ["run B"], ""), ("cmp A B", ["byte-identical"], "d-good"),
             ("seed=2", ["must differ"], "d-good")], bw=150, wrap=5))
    elif pid == "sim-tools":
        out.append(dg.pipeline(
            "tools-flow", "sim-tools: from an arm to a verdict",
            "Data flow through sim-tools: a protocol's module registers an arm through its bench-arms helper; "
            "routing-bench runs the scenario over at least twenty seeds per arm and prints the versioned marker "
            "lines; the stdlib readers parse them, pair runs by seed and compute deltas and a noise verdict; the "
            "result is written into the benchmarks repository with its manifest.",
            "Data flow: the marker lines are a versioned contract (fields only appended), and every verdict is "
            "a script's output, never an eyeballed number.",
            [("arm", ["helper/<m>-", "bench-arms.cc"], ""), ("routing-bench", ["routing-compare", "≥ 20 seeds"], ""),
             ("marker lines", ["##CONFIG## ##RUN##", "##BENCH## ##DIAG##"], "d-contract"),
             ("ns3_tool", ["bench_parse", "stats_util, pool_runs"], ""),
             ("verdict", ["paired Δ per seed", "noise call"], "d-good"),
             ("benchmarks", ["runs/ + manifest", "verdicts/"], "d-ext")], bw=150, wrap=6))
        out.append(dg.packages(
            "tools-pkg", "sim-tools: package diagram",
            "UML package diagram of sim-tools: the routing-bench harness module, the planned comparator arm "
            "modules and probes, the ns3_tool Python readers and their tests, and the ns3-dev images they run in.",
            "Package diagram (UML). Each comparator arm is its own module that registers exactly as an "
            "out-of-repo arm does; no code outside its directory names it. Dashed: planned.",
            [{"key": "rb", "name": "ns3::routing-bench", "stereo": "GPL-2.0-only", "col": 0, "row": 0,
              "rows": ["routing-compare", "arm registry", "marker emitters"]},
             {"key": "arms", "name": "ns3/arms/<name>", "stereo": "GPL-2.0-only", "col": 1, "row": 0,
              "rows": ["SAODV, SEAD, TAODV", "DRL, DTN", "one module each"], "planned": True},
             {"key": "probe", "name": "ns3 probes + arenas", "stereo": "GPL-2.0-only", "col": 2, "row": 0,
              "rows": ["TopologyOracle", "DropCauseClassifier", "manet-, leo-walker-arena"], "planned": True},
             {"key": "py", "name": "python/ns3_tool", "stereo": "MIT OR GPL-2.0-only", "col": 0, "row": 1,
              "rows": ["bench_parse, stats_util", "pool_runs, sweep_summary", "native / comparator views"]},
             {"key": "tests", "name": "python/tests", "stereo": "MIT OR GPL-2.0-only", "col": 1, "row": 1,
              "rows": ["self-tests", "14 AntHocNet cells", "byte-identical output"]},
             {"key": "img", "name": "ns3-dev image", "stereo": "sim-containers", "col": 2, "row": 1,
              "rows": ["latest-debug", "latest-sanitized"], "cls": "d-ext"}],
            [("arms", "rb", "registers", "flow"), ("probe", "rb", "«use»", "use"), ("py", "rb", "parses lines", "use"),
             ("tests", "py", "«use»", "use"), ("rb", "img", "builds in", "use")]))
    elif pid == "sim-containers":
        out.append(dg.pipeline(
            "img-pipe", "sim-containers: the publish-images pipeline",
            "The publish-images pipeline: resolve the supported ns-3 release and base digests; build each image "
            "once as a candidate; run every test stage on that digest (structure, profile, smoke, integration, "
            "unit, security); promote by retagging the same digest; sign; attest; move the latest tags; discard "
            "the run's candidates.",
            "What is tested is what is tagged: one build, every test by digest, tags are a copy of that digest "
            "(<code>imagetools create</code>), never a rebuild.",
            [("resolve", ["ns3_matrix.py", "base digests"], ""), ("build once", ["candidate in", "ns3-dev-ci"], ""),
             ("test by digest", ["structure, profile", "smoke, integration", "unit, security"], "d-contract"),
             ("promote", ["retag the", "same digest"], "d-good"), ("sign", ["cosign"], ""),
             ("attest", ["provenance"], ""), ("latest-*", ["moving tags"], ""),
             ("clean up", ["discard this run's", "candidates"], "")], bw=160, wrap=4))
        out.append(image_matrix())
        out.append(dg.sequence(
            "img-use", "sim-containers: a downstream module in CI (UML sequence diagram)",
            "How a protocol repository's CI uses an image: the reusable workflow pulls ns3-dev latest-debug, "
            "mounts the module, ns3-build-contrib links it into the warm ns-3 tree and builds only the module, "
            "then test.py runs its suites.",
            "A downstream CI job: only the module compiles (8 Ninja steps on the smoke fixture).",
            ["protocol CI", "ns3-dev image", "ns3-build-contrib", "ns-3 tree /opt/ns-3"],
            [("msg", 0, 1, "docker run latest-debug", "ctl"), ("msg", 1, 2, "mount module (read-only)", "ctl"),
             ("msg", 2, 3, "link into contrib/", "ctl"), ("self", 3, "ninja: only the module's targets"),
             ("msg", 3, 2, "built", "back"), ("msg", 2, 3, "test.py -s <module>", "ctl"),
             ("msg", 3, 0, "suites pass / fail", "back")]))
    elif pid == "benchmarks":
        out.append(dg.pipeline(
            "bench-flow", "benchmarks: from a campaign to the leaderboard",
            "A campaign runs on the immutable optimized image with pinned protocol commits; the raw marker lines "
            "and a manifest land in runs; a script recomputes the paired verdicts; this site's CI regenerates "
            "its leaderboard from those verdicts and fails on a hand edit.",
            "Every number on the leaderboard traces back to an image digest, protocol commits, a scenario and "
            "its seeds.",
            # benchmarks AGENTS.md: tools/verdicts.py writes verdicts/ from runs/, and CI fails on a drift
            [("campaign", ["ns3-dev:<ver>-", "optimized-<sha7>"], ""),
             ("runs/", ["marker lines", "manifest.json"], ""),
             ("verdicts/", ["recomputed", "by script"], "d-good"),
             ("leaderboard", ["regenerated in", "this site's CI"], "")], bw=170, wrap=4))
        out.append(manifest_classes())
    elif pid == "org-commons":
        out.append(dg.pipeline(
            "commons-flow", "The org commons: how a rule reaches every repository",
            "A template change in swarm-routing/.github is rendered by org-sync into each repository; the "
            "org-sync check in each repository's CI turns red on drift until it applies the change; reusable "
            "workflows are called by every repository at the commit its org-sync lock pins (ADR-0004).",
            "One source of truth, checked in every repository's CI.",
            [("templates/", ["AGENTS/CLAUDE sections", "badges, SECURITY"], ""),
             ("org-sync apply", ["per repository", "(org-repo skill)"], ""),
             ("org-sync check", ["red on drift"], "d-contract"),
             ("reusable CI", ["ns-3, Python", "licence, PR title"], "d-good")], bw=170, wrap=4))
    return out


def image_matrix() -> str:
    d = dg.Diagram("img-matrix", 760, 250, "sim-containers: base × profile matrix",
                   "Which profiles are built for the supported ns-3 release on each base: Ubuntu 24.04 gets "
                   "default, debug, sanitized and optimized; Debian 13 and Debian 13 slim get default and debug; "
                   "Alpine, experimental, gets debug.",
                   "Images built for the supported release (the latest ns-3; 3.49 today). Older releases: on demand, "
                   "Ubuntu, <code>default</code> and <code>debug</code>.")
    profiles = ["default", "debug", "sanitized", "optimized"]
    bases = [("Ubuntu 24.04", {0, 1, 2, 3}), ("Debian 13", {0, 1}), ("Debian 13 slim", {0, 1}),
             ("Alpine (exp.)", {1})]
    x0, y0, cw, rh = 170, 40, 140, 44
    for j, pr in enumerate(profiles):
        d.text(x0 + j * cw + cw / 2, y0 - 12, pr, "d-t")
    for i, (b, on) in enumerate(bases):
        y = y0 + i * rh
        d.text(x0 - 12, y + 26, b, "d-s", "end")
        for j in range(4):
            cls = "d-cell-on" if j in on else "d-cell-off"
            d.raw(f'<rect x="{x0 + j * cw + 6}" y="{y + 6}" width="{cw - 12}" height="{rh - 10}" rx="6" class="{cls}"/>')
            d.text(x0 + j * cw + cw / 2, y + 30, "built" if j in on else "—", "d-s")
    return d.render()


def manifest_classes() -> str:
    return dg.classes(
        "bench-manifest", "benchmarks: what a run's manifest pins (UML class diagram)",
        # benchmarks v0.1.0 schemas/manifest.schema.json (schema_version 1): the required fields, simplified
        "Class diagram of a run manifest (schema version 1): the base ns3-dev image by tag and digest, the "
        "campaign image by digest, every module at its commit, the harness, the scenarios with their arms, the "
        "seeds (at least twenty), the pre-registration, the exact commands and every file with its sha256; a run "
        "may supersede an earlier one; a verdict compares a protocol with the reference, paired by seed.",
        "The manifest of <code>schemas/manifest.schema.json</code>, simplified; every field shown is required "
        "but <code>supersedes</code>: no manifest, no merge. Verdict: a row of <code>verdicts/latest.json</code>, simplified.",
        [("dataset", "GPL-2.0-only · data", 20, 20, 790, 330, [
            ("Manifest", None, ["+ base_image : ref, digest", "+ campaign_image : digest",
                                "+ modules[] : repo, commit", "+ harness, scenarios[]",
                                "+ seeds : int[≥ 20]", "+ preregistration", "+ commands[], files[]"], 40, 70),
            ("Run", None, ["+ cells : marker lines", "+ manifest : Manifest"], 305, 70),
            ("Verdict", None, ["+ protocol, reference", "+ metric, n : seeds", "+ delta, ci95, p : paired", "+ verdict : PAIRED-*"], 570, 70),
            ("Supersedes", None, ["+ run : earlier run", "+ issue : why"], 305, 210)])],
        [("Run", "Manifest", "use", "1"), ("Verdict", "Run", "use", "1"), ("Supersedes", "Run", "use", "")],
        cw=230)


LAYERS = ["1. Core", "2. Runtimes and adapters", "3. Protocols", "4. Infrastructure and tooling"]  # the ROADMAP's
ROADMAP_ARCH = f"{GH}/.github/blob/main/ROADMAP.md#architecture-and-migration-decided-2026-11-22"
GROUPS = ["AI"]  # a grouping inside layer 4: the org's AI repositories (maintainer decision 2026-11-22)


def repos_section(data) -> str:
    rs = data["repos"]
    bad = [r["repo"] for r in rs if r.get("visibility") != "public"]
    if bad:
        raise SystemExit(f"render_hub.py: refusing non-public repositories {bad} (the site lists public ones only)")
    odd = [r["repo"] for r in rs if r["layer"] not in LAYERS]
    if odd:
        raise SystemExit(f"render_hub.py: {odd}: a layer outside the ROADMAP's four ({LAYERS})")
    odd = [r["repo"] for r in rs if r.get("group", "") not in ["", *GROUPS]]
    if odd:
        raise SystemExit(f"render_hub.py: {odd}: a group outside {GROUPS}")
    ai = [r["repo"] for r in rs if r.get("group") == "AI"]
    # one row of the diagram per layer, top to bottom; the protocols and the infrastructure take two
    pos = {"swarm-core": (2, 0),
           "swarm-adapter-ns3": (1, 1), "swarm-routingd": (2, 1), "swarm-adapter-omnet": (3, 1),
           "AntHocNet": (0, 2), "ARA": (1, 2), "BeeAdHoc": (2, 2), "Termite": (3, 2), "HOPNET": (4, 2),
           "BeeSensor": (1, 3), "POSANT": (2, 3), "Q-Swarm": (3, 3),
           "sim-tools": (0, 4), "sim-containers": (1, 4), "benchmarks": (2, 4), "vcpkg-registry": (3, 4), ".github": (4, 4),
           "swarm-routing.github.io": (0, 5), "swarm-web-ui": (1, 5), "ns3-upstream-report": (2, 5),
           "skills": (3, 5), "swarm-mcp": (4, 5)}
    stereo = dict(zip(LAYERS, ("core", "adapter", "protocol", "infrastructure")))
    pk = []
    for r in rs:
        c, w = pos[r["repo"]]
        pk.append({"key": r["repo"], "name": r["repo"], "col": c, "row": w,
                   "stereo": "site" if r["repo"] == SITE_REPO else "AI" if r.get("group") == "AI" else stereo[r["layer"]],
                   "rows": [x.split(" (")[0] for x in r["packages"][:3]],
                   "planned": r.get("deferred") or r["gen"]["status"] == "planned",
                   "cls": "d-hl" if r["repo"] == SITE_REPO else ""})
    deps = [(p, "swarm-adapter-ns3", "«use»", "use") for p in ("ARA", "BeeAdHoc", "Termite", "HOPNET", "BeeSensor")] + [
        (p, "sim-tools", "arm", "use") for p in ("ARA", "BeeAdHoc", "Termite", "HOPNET", "BeeSensor")] + [
        ("AntHocNet", "sim-tools", "bench", "use"), ("swarm-adapter-ns3", "sim-containers", "builds in", "use"),
        ("sim-tools", "sim-containers", "runs in", "use"), ("sim-tools", "benchmarks", "verdicts", "flow"),
        ("swarm-routing.github.io", "AntHocNet", "builds core/", "use"), ("skills", ".github", "drives org-sync", "use"),
        ("skills", "swarm-mcp", "plugin bundles", "use"),
        ("AntHocNet", "swarm-adapter-ns3", "«use»", "use"),
        ("vcpkg-registry", "swarm-core", "ports core/", "use"),
        ("swarm-adapter-ns3", "swarm-core", "builds on", "use"),
        ("swarm-routingd", "swarm-core", "«use»", "use"), ("swarm-adapter-omnet", "swarm-core", "«use»", "use")]
    deferred = [r["repo"] for r in rs if r.get("deferred")]
    fig = dg.packages(
        "org-pkg", "The public repositories in the four layers",
        f"UML package diagram of the organisation's {len(rs)} public repositories in the ROADMAP's four layers, top to bottom: "
        "1, the core, swarm-core; 2, the runtimes and adapters, swarm-adapter-ns3, swarm-routingd and swarm-adapter-omnet; "
        "3, the protocols, AntHocNet, ARA, BeeAdHoc, Termite and HOPNET and below them BeeSensor, POSANT and Q-Swarm; 4, the infrastructure and "
        "tooling, sim-tools, sim-containers, benchmarks, vcpkg-registry, .github, this site, swarm-web-ui and "
        "ns3-upstream-report, and in it the AI repositories, " + " and ".join(ai) + ". Arrows show the main dependencies: the protocols with an ns-3 module use swarm-core through swarm-adapter-ns3, "
        "which builds on swarm-core's release (its core/ extracted there in phase 1), and register as arms in the bench (AntHocNet runs its benchmarks on it); "
        "the bench and the adapter run in the ns3-dev images; the bench writes verdicts into benchmarks; the vcpkg registry "
        "ports swarm-core's core; the Linux daemon and the OMNeT++ adapter will use swarm-core; this site builds AntHocNet's "
        "core; skills drives org-sync, and its plugin bundles swarm-mcp. Dashed: " + ", ".join(deferred) + " are planned and deferred.",
        "Package diagram (UML) of every public repository by the ROADMAP's four layers; the stereotype is its layer, "
        "or «AI» for the AI repositories in layer 4. "
        "Dashed outlines: planned (no release and no epic in progress) or deferred (ROADMAP decision 23). Highlighted: this site.",
        pk, deps, cols=5, cw=200, ch=140, gap=30, gutters={("BeeSensor", "swarm-adapter-ns3"): 1})
    rows = []
    for layer in LAYERS:  # within a layer, its ungrouped repositories first, then each group's
        for r in sorted([r for r in rs if r["layer"] == layer], key=lambda r: GROUPS.index(r["group"]) + 1 if r.get("group") else 0):
            where = f'{layer} · {r["group"]}' if r.get("group") else layer
            space = (f'<a href="{PROJECTS}/{E(r["space"])}/">page</a> · ' if r["space"]
                     else '<a href="#build">this site</a> · ' if r["repo"] == SITE_REPO else "")
            label, st = STATUS[r["gen"]["status"]]
            src = f'<a href="{E(r["gen"]["source"])}">epics</a> · ' if r["gen"]["source"] else ""
            agents = (f'<a href="{GH}/{E(r["repo"])}/blob/main/AGENTS.md">AGENTS.md</a>'  # "agents": false, none yet
                      if r.get("agents", True) else "no AGENTS.md yet")
            later = ('<br><span class="note"><a href="#roadmap">planned (deferred)</a></span>' if r.get("deferred") else "")
            rows.append(
                f'<tr><th scope="row"><a href="{GH}/{E(r["repo"])}">{E(r["repo"])}</a></th><td>{E(where)}</td>'
                f'<td>{E(r["role"])}</td><td><ul class="pk">{"".join(f"<li><code>{E(x)}</code></li>" for x in r["packages"])}</ul></td>'
                f'<td><span class="lic" translate="no" lang="en">{E(r["licence"])}</span></td>'
                f'<td><span class="chip {st}" data-status="{r["gen"]["status"]}">{E(label)}</span>{later}<br>{src}{space}{agents}</td></tr>')
    return f"""<section id="repos" aria-labelledby="repos-t"><h2 id="repos-t">Package structure: the public repositories in four layers</h2>
<p class="intro">Every public repository of <a href="{GH}">swarm-routing</a>, by the four layers of the
<a href="{ROADMAP_ARCH}">ROADMAP</a>: what it ships and under which licence. Each is under its name after the
renames of 2026-11-22. Within layer 4, {" and ".join(E(x) for x in ai) or "none"} are the organisation's
AI repositories: the agent skills and the MCP server agents use. Private repositories are never listed.</p>
{fig}
<div class="table-scroll" tabindex="0" role="group" aria-label="Public repositories of swarm-routing"><table class="tree"><caption class="sr">Public repositories of swarm-routing</caption>
<thead><tr><th scope="col">Repository</th><th scope="col">Layer</th><th scope="col">Role</th><th scope="col">Packages</th><th scope="col">Licence</th><th scope="col">State</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table></div></section>
"""


def roadmap_section(data) -> str:
    """The ROADMAP's four layers and its Now / Later split (decision 23), as projects.json records them."""
    rm = data.get("roadmap")
    if not rm:
        return ""
    layers = "".join(f"<tr><th scope=\"row\">{E(n)}</th><td>{E(t)}</td></tr>" for n, t in rm["layers"])

    def items(xs):
        return "".join(f"<li>{E(x)}</li>" for x in xs)
    return f"""<section id="roadmap" aria-labelledby="rm-t"><h2 id="rm-t">Roadmap: now and later</h2>
<p class="intro">The organisation moves to a hexagonal layout: each protocol's simulator-free core on one shared
swarm-core, run by an adapter per runtime. On {E(rm["asOf"])} the maintainer split the plan into what is scheduled
now and what is planned for later (ROADMAP decision 23); a deferred item keeps its epic and starts only when the
maintainer re-plans it. The record is the <a href="{E(rm["source"])}">ROADMAP</a>.</p>
<div class="table-scroll" tabindex="0" role="group" aria-label="The four layers"><table class="tree"><caption class="sr">The four layers</caption>
<thead><tr><th scope="col">Layer</th><th scope="col">Responsibility</th></tr></thead><tbody>{layers}</tbody></table></div>
<div class="rules">
<article><h3>Now: scheduled</h3><ul>{items(rm["now"])}</ul></article>
<article><h3>Later: planned (deferred)</h3><ul>{items(rm["later"])}</ul></article></div></section>
"""


# -- references: each project's docs/references.bib -----------------------------------
RAW = "https://raw.githubusercontent.com"
ZENODO = "https://zenodo.org/api"
ZENODO_SECONDS = 120  # the most one build waits for Zenodo, every try and pause together
ROLE_LABEL = {"implemented": "Implemented", "restates": "Restates", "compared": "Compared against",
              "dataset": "Datasets", "tool": "Software it builds on", "background": "Background"}


def fetch_file(repo: str, ref: str, path: str) -> str:
    """A file of a public repository at ref; '' when it has none or cannot be
    reached (a warning, never a failed build)."""
    url = f"{RAW}/{repo}/{ref}/{path}"
    try:
        with urllib.request.urlopen(url, timeout=10) as r:
            return r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        if e.code != 404:
            print(f"render_hub.py: warning: {url}: HTTP {e.code}; not shown", file=sys.stderr)
    except (OSError, http.client.HTTPException, UnicodeDecodeError) as e:
        print(f"render_hub.py: warning: {url}: {e}; not shown", file=sys.stderr)
    return ""


def fetch_bib(repo: str, ref: str) -> str:
    """docs/references.bib of a public repository at ref ('' when it has none)."""
    return fetch_file(repo, ref, "docs/references.bib")


def fetch_cff(repo: str, ref: str) -> str:
    """CITATION.cff of a public repository at ref ('' when it has none)."""
    return fetch_file(repo, ref, "CITATION.cff")


def safe_https(link: str) -> bool:
    """An absolute https URL with no whitespace whose host is DNS labels (none empty)."""
    if re.search(r"\s", link):
        return False
    try:
        u = urlsplit(link)
        host = u.hostname
    except ValueError:
        return False
    return u.scheme == "https" and bool(host) and all(
        re.fullmatch(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", label) for label in host.split("."))


def public_ref(p, pins, data, what: str) -> str:
    """The ref a project's files are read at: its protocols.lock commit, else
    main. Only a repository projects.json lists as public is ever fetched."""
    name = p["repo"].split("/", 1)[1]
    if not any(r["repo"] == name and r.get("visibility") == "public" for r in data["repos"]):
        raise SystemExit(f"render_hub.py: refusing {what} of {p['repo']}: not a public repository in projects.json")
    pin = pins.get(p["id"])
    return pin["commit"] if pin and pin["repo"] == p["repo"] else "main"


def where(ref: str) -> str:
    return f"<code>{E(ref[:12])}</code> (protocols.lock)" if ref != "main" else "<code>main</code>"


def link_label(link: str) -> str:
    """What a reference's link says: its DOI, or the host of its page."""
    doi = "https://doi.org/"
    return f"DOI {link[len(doi):]}" if link.startswith(doi) else (urlsplit(link).hostname or link)


def copy_button(text: str, label: str) -> str:
    return f'<button type="button" class="mini" data-copy="{E(text)}">{E(label)}</button>'


def project_refs(p, pins, data, fetch=fetch_bib, sink=None) -> str:
    """The References section of a project page, '' without entries. Every
    entry links its DOI (its publisher's page when it has none). `sink`, a dict
    keyed by link, collects each work for the site-wide /references/ page."""
    ref = public_ref(p, pins, data, "references")
    try:
        entries = bib.parse(fetch(p["repo"], ref))
    except bib.BibError as e:
        print(f"render_hub.py: warning: {p['repo']} docs/references.bib: {e}; no references shown", file=sys.stderr)
        return ""
    groups: dict[str, list[str]] = {}
    for e in entries:
        rs = bib.roles(e)
        role = next((r for r in bib.ROLES if r in rs), "background")
        link = bib.doi_link(e) or ""
        if not safe_https(link):
            print(f"render_hub.py: warning: {p['repo']} docs/references.bib: {e['key']} has no doi or https url; "
                  "left out", file=sys.stderr)
            continue
        cite = re.sub(r"\*([^*]+)\*", r"<cite>\1</cite>", E(bib.citation(e), quote=False))
        item = (f'<span class="ref-c" translate="no">{cite}.</span> <span class="ref-a"><a class="doi" href="{E(link)}" translate="no">'
                f'{E(link_label(link))}</a> {copy_button(bib.format_entry(e), "Copy BibTeX")}</span>')
        groups.setdefault(role, []).append(f"<li>{item}</li>")
        if sink is not None:
            doi = "https://doi.org/"  # a DOI is case-insensitive: one work whatever case a bib writes it in
            key = link.lower() if link.startswith(doi) else link
            work = sink.setdefault(key, {"item": item, "sort": bib.citation(e).lower(), "by": []})
            if p["id"] not in [i for i, _ in work["by"]]:
                work["by"].append((p["id"], p.get("name", p["id"])))
    if not groups:
        return ""
    n = sum(len(v) for v in groups.values())
    body = "".join(f'<h3>{E(ROLE_LABEL[r])}</h3><ul class="sources refs">{"".join(groups[r])}</ul>'
                   for r in bib.ROLES if r in groups)
    return (f'<section id="references" class="reflist" aria-labelledby="refs-t"><h2 id="refs-t">References</h2>'
            f'<p class="intro">The {n} work{"s" if n != 1 else ""} '
            f'<a href="https://github.com/{E(p["repo"])}/blob/{E(ref)}/docs/references.bib">'
            f'<code>docs/references.bib</code></a> lists, read at {where(ref)} when this site was built. Each links '
            f'its DOI; a work with none links its publisher\'s or institution\'s page.</p>{body}</section>\n')


# -- how to cite a project ------------------------------------------------------------
DOI_RE = re.compile(r"10\.\d{4,9}/[^\s\"<>]+")


def parse_cff(text: str) -> dict:
    """The CITATION.cff fields the cite block shows: the top-level scalars, the
    authors and the licence. A reader of that subset, not of YAML: block
    scalars and every other nested key (references, identifiers) are skipped."""
    def value(v: str) -> str:
        v = v.strip()
        if v[:1] in ("\"", "'"):  # a quoted scalar ends at its closing quote; a comment may follow
            end = v.find(v[0], 1)
            return v[1:end] if end > 0 else v[1:]
        cut = v.find(" #")
        return (v[:cut] if cut >= 0 else v).rstrip()
    top: dict = {"authors": [], "license": []}
    block, cur, folded = None, None, None  # folded: (key, joiner) of a top-level block scalar being read
    for raw in text.splitlines():
        line = raw.strip()
        indent = len(raw) - len(raw.lstrip(" "))
        if folded and (indent > 0 or not line):
            if line:
                top[folded[0]] = (top[folded[0]] + folded[1] if top.get(folded[0]) else "") + line
            continue
        folded = None
        if not line or line.startswith("#"):
            continue
        # "key: value" without a regex over the value (no backtracking): m[1] the key, m[2] the value or None
        head, colon, rest = (line[2:].strip() if line.startswith("- ") else line).partition(":")
        keyed = bool(colon) and re.fullmatch(r"[A-Za-z][A-Za-z0-9-]*", head) and (not rest or rest[0] in " \t")
        m = (None, head, rest.strip() or None) if keyed else None
        if indent == 0 and not line.startswith("- "):
            block, cur = (m[1], None) if m else (None, None)
            if m and m[2] and m[2][0] in ">|" and block not in ("authors", "license"):
                folded = (block, " " if m[2][0] == ">" else "\n")  # a folded (>) or literal (|) scalar
            elif m and m[2] and block not in ("authors", "license"):
                top[block] = value(m[2])
            elif m and m[2] and block == "license":
                top["license"] = [value(m[2])]
        elif block == "authors":
            if line.startswith("- "):
                cur = {}
                top["authors"].append(cur)
            if m and cur is not None and m[2]:
                cur[m[1]] = value(m[2])
        elif block == "license" and line.startswith("- "):
            top["license"].append(value(line[2:]))
    return top


def cite_formats(p, cff) -> tuple[str, str]:
    """The project's citation as text and as BibTeX, from its CITATION.cff."""
    people = [(a["name"], True) if a.get("name") else
              (", ".join(x for x in (a.get("family-names"), a.get("given-names")) if x), False) for a in cff["authors"]]
    names = [n for n, _ in people if n]
    # BibTeX reads an unbraced name as "First Last": an entity keeps its name whole in inner braces
    bib_names = [f"{{{n}}}" if entity else n for n, entity in people if n]
    year = str(cff.get("date-released", ""))[:4]
    doi = cff.get("doi", "")
    url = f"https://doi.org/{doi}" if doi else f"https://github.com/{p['repo']}"
    kind = "Data set" if cff.get("type") == "dataset" else "Computer software"
    version = f" (version {cff['version']})" if cff.get("version") else ""
    text = f"{'; '.join(names)} ({year or 'n.d.'}). {cff['title']}{version} [{kind}]. {url}"
    fields = [("author", " and ".join(bib_names)), ("title", cff["title"]), ("version", cff.get("version", "")),
              ("year", year), ("doi", doi), ("url", cff.get("repository-code") or f"https://github.com/{p['repo']}")]
    key = re.sub(r"[^a-z0-9]", "", p["id"].lower()) or "project"
    entry = "@misc" if cff.get("type") == "dataset" else "@software"
    bibtex = f"{entry}{{{key},\n" + ",\n".join(f"  {k:<7} = {{{v}}}" for k, v in fields if v) + "\n}"
    return text, bibtex


def json_within(url: str, seconds: float):
    """The JSON at a URL, or TimeoutError once that many seconds have passed in
    all. urlopen's own timeout bounds each wait on the socket, not their sum: an
    answer that trickles in would outlast it. The request runs in a daemon
    thread, so one that is given up holds neither the build nor its exit."""
    got, failed = [], []

    def ask():
        try:
            with urllib.request.urlopen(url, timeout=seconds) as r:
                got.append(json.load(r))
        except Exception as e:  # raised below, in the thread that asked
            failed.append(e)
    t = threading.Thread(target=ask, daemon=True)
    t.start()
    t.join(seconds)
    if failed:
        raise failed[0]
    if not got:
        raise TimeoutError(f"no whole answer in {seconds:.0f} s")
    return got[0]


def versioned(cff) -> tuple[str, str] | None:
    """The work (its concept DOI) and version a CITATION.cff names, None without both."""
    concept, version = cff.get("doi", ""), str(cff.get("version", ""))
    return (concept, version) if concept and re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z.+-]*", version) else None


def fetch_versions(cffs) -> list:
    """Zenodo's records of the versions these CITATION.cff files name ([] when it
    cannot be reached or answers in another shape: a warning, never a failed
    build). One question for all of them: Zenodo at times takes ten seconds for
    any answer, or never answers a question and then answers the same one at
    once, so a question per project would lose most (#103). Asked up to four
    times, 30 s each, within ZENODO_SECONDS; an HTTP error again only when it
    may pass (429, 5xx), after a pause."""
    works = list(dict.fromkeys(w for w in map(versioned, cffs) if w))
    end, found = time.monotonic() + ZENODO_SECONDS, []
    for i in range(0, len(works), 25):  # an anonymous answer holds 25 records
        q = " OR ".join(f'(conceptdoi:"{c}" AND metadata.version:("v{v}" OR "{v}"))' for c, v in works[i:i + 25])
        found += ask_zenodo(f"{ZENODO}/records?{urlencode({'q': q, 'all_versions': 'true', 'size': 25})}", end)
    return found


def ask_zenodo(url: str, end: float) -> list:
    """The records Zenodo answers one question with, asked until `end` (time.monotonic) at most."""
    why = f"the build's {ZENODO_SECONDS} s for Zenodo are spent"
    for pause in (5, 10, 20, 0):
        left = end - time.monotonic()
        if left <= 0:
            break
        try:
            hits = json_within(url, min(30, left))["hits"]["hits"]
            if not isinstance(hits, list):
                raise TypeError("not a list of records")
            return [h for h in hits if isinstance(h, dict) and isinstance(h.get("metadata"), dict)]
        except urllib.error.HTTPError as e:
            why = e
            if e.code != 429 and e.code < 500:
                break
            time.sleep(max(0, min(pause, end - time.monotonic())))
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as e:
            why = e
    print(f"render_hub.py: warning: {url}: {why}; no version DOI shown", file=sys.stderr)
    return []


def version_doi(cff, records=()) -> str:
    """The DOI Zenodo gave the version the file names, '' when there is none. Read
    from the record, never from the file, whose own line for it may be an older
    release's (#103); only the same work (a DOI has no case) and version count."""
    concept, version = versioned(cff) or ("", "")
    for h in records:
        doi = str(h.get("doi", ""))
        if (concept and str(h.get("conceptdoi", "")).lower() == concept.lower() and DOI_RE.fullmatch(doi)
                and str(h["metadata"].get("version", "")).removeprefix("v") == version.removeprefix("v")):
            return doi
    return ""


def read_cff(p, pins, data, fetch=fetch_cff) -> tuple[str, dict]:
    """The ref a project's CITATION.cff is read at and its fields, {} when it has
    no usable one. An author is kept only with a name, a DOI only when it looks
    like a DOI."""
    ref = public_ref(p, pins, data, "the citation")
    cff = parse_cff(fetch(p["repo"], ref))
    cff["authors"] = [a for a in cff["authors"] if a.get("name") or a.get("family-names") or a.get("given-names")]
    if not cff.get("title") or not cff["authors"]:
        return ref, {}
    if cff.get("doi") and not DOI_RE.fullmatch(cff["doi"]):
        print(f"render_hub.py: warning: {p['repo']} CITATION.cff: doi {cff['doi']!r} is not a DOI; left out", file=sys.stderr)
        del cff["doi"]
    return ref, cff


def citation_meta(cff) -> str:
    """The citation_* tags a reference manager reads from a project page's <head>
    (#103): title, each author, date and DOI, as the cite block's text has them."""
    if not cff:
        return ""
    date = str(cff.get("date-released", ""))
    tags = [("title", cff["title"])]
    tags += [("author", a.get("name") or ", ".join(x for x in (a.get("family-names"), a.get("given-names")) if x))
             for a in cff["authors"]]
    tags += [("publication_date", date.replace("-", "/") if re.fullmatch(r"\d{4}-\d\d-\d\d", date) else ""),
             ("doi", cff.get("doi", ""))]
    return "".join(f'<meta name="citation_{k}" content="{E(v)}">\n' for k, v in tags if v)


def project_cite(p, ref, cff, records=()) -> str:
    """The "Cite this project" section from read_cff's answer, '' when it is empty.
    Every field is the file's; the version's own DOI is from Zenodo's
    `records` (never typed here)."""
    if not cff:
        return ""
    text, bibtex = cite_formats(p, cff)
    doi = cff.get("doi", "")
    people = []
    for a in cff["authors"]:
        name = a.get("name") or " ".join(x for x in (a.get("given-names"), a.get("family-names")) if x)
        orcid = a.get("orcid", "")
        people.append(E(name) + (f' · <a href="{E(orcid)}">ORCID</a>' if safe_https(orcid) else ""))
    own = version_doi(cff, records)

    def link(d):
        return f'<a class="doi" href="https://doi.org/{E(d)}">{E(d)}</a>'
    facts = [("Version", E(str(cff.get("version", ""))) + (f" · released {E(str(cff['date-released']))}" if cff.get("date-released") else "")),
             ("Author" if len(people) == 1 else "Authors", "<br>".join(people)),
             ("DOI, all versions" if own else "DOI", link(doi) if doi else
              "None: its CITATION.cff gives no DOI. Cite the repository."),
             (f"DOI of version {E(str(cff.get('version', '')))}", link(own) if own else ""),
             ("Licence", E(", ".join(cff["license"])))]
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in facts if v)
    blob = f"https://github.com/{E(p['repo'])}/blob/{E(ref)}/CITATION.cff"
    return (f'<section id="cite" aria-labelledby="cite-t"><h2 id="cite-t">Cite this project</h2>'
            f'<p class="intro">Using {E(p.get("name", p["id"]))} in a paper? Cite the project as below, and the works it '
            f'rests on from its references.</p>'
            f'<div class="cite"><div class="cite-main">'
            f'<h3 class="cite-h">Text</h3><pre class="cite-out" tabindex="0">{E(text)}</pre>'
            f'<p class="cite-acts">{copy_button(text, "Copy text")}</p>'
            f'<h3 class="cite-h">BibTeX</h3><pre class="cite-out" tabindex="0">{E(bibtex)}</pre>'
            f'<p class="cite-acts">{copy_button(bibtex, "Copy BibTeX")}</p></div>'
            f'<dl class="cite-facts">{dl}</dl></div>'
            f'<p class="note">Read from <a href="{blob}"><code>CITATION.cff</code></a> at {where(ref)}'
            f'{", the DOI of the version from Zenodo," if own else ""} when this site was built.</p></section>\n')


def redirect(to: str, title: str) -> str:
    """A page that sends an old address to its new one (as site-redirects.sh
    does for AntHocNet's old docs URLs): meta refresh, canonical, a link."""
    return (f'<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>{E(title)}</title>'
            f'<meta http-equiv="refresh" content="0; url={E(to)}"><link rel="canonical" href="{E(to)}">'
            f'<meta name="robots" content="noindex"></head>'
            f'<body><main><p>This page moved: <a href="{E(to)}">{E(title)}</a>.</p></main></body></html>\n')


def moved(data) -> list[tuple[str, str, str]]:
    """Every old address of a project page, as (path under the site, the page it moves to, its title):
    /arena/<id>/ (the address until #102) and, for a project whose repository was renamed, /projects/<was>/
    and /arena/<was>/ (the ids before the renames of 2026-11-22). A `was` that is a current id is refused."""
    ids = {p["id"] for p in data["projects"]}
    out = []
    for p in data["projects"]:
        title = f"{p['name']} — Colony Arena"
        out.append((f"arena/{p['id']}", f"../../{PROJECTS}/{p['id']}/", title))
        for old in p.get("was", []):
            if old in ids or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", old):  # never "." or "..", which leave the directory
                raise SystemExit(f"render_hub.py: {p['id']}: was {old!r} is a current id or not a plain name")
            out += [(f"{d}/{old}", f"../../{PROJECTS}/{p['id']}/", title) for d in (PROJECTS, "arena")]
    return out


# -- pages ---------------------------------------------------------------------------
def topbar(root: str, active: str = "") -> str:
    """The site's one top bar for a hub page whose path to the site root is
    `root`: shell/topbar.html with the placeholders filled as shell/inject.py
    fills them for AntHocNet's pages, without AntHocNet's own row. `active` is
    the first-level place the page belongs to: projects, refs, images, run or none."""
    with open(os.path.join(SHELL, "topbar.html"), encoding="utf-8") as f:
        bar = f.read()
    bar = re.sub(r"<!--.*?-->\s*", "", bar, count=1, flags=re.DOTALL)  # header comment
    bar = re.sub(r"[ \t]*<!--AHN-ROW2-->.*?<!--/AHN-ROW2-->\n", "", bar, flags=re.DOTALL)
    bar = re.sub(r"\{TOP:(\w+)\}", lambda m: CURRENT if m.group(1) == active else "", bar)
    return bar.replace("{HUB}", root or "./").replace("{ROOT}", root + "AntHocNet/").strip()


def crumb(root: str, trail, pair: str = "") -> str:
    """The breadcrumb row: Colony Arena, then `trail` ((label, href) pairs, the
    last one the page), and at its end the page's counterpart link, if any."""
    items = [("Colony Arena", root or "./")] + list(trail)
    lis = "".join(f'<li><span aria-current="page">{E(t)}</span></li>' if i == len(items) - 1
                  else f'<li><a href="{E(h)}">{E(t)}</a></li>' for i, (t, h) in enumerate(items))
    return (f'<div class="ahn-crumbbar"><nav class="ahn-crumb" aria-label="Breadcrumb"><ol>{lis}</ol></nav>'
            f'{pair}</div>')


def token(name: str, night: bool = False) -> str:
    """A colour of shell/tokens.css (#97), for the few places CSS cannot reach: the browser's theme-color and
    the favicon. Day is the first definition, night the last (check_tokens.py keeps the night blocks equal)."""
    with open(os.path.join(SHELL, "tokens.css"), encoding="utf-8") as f:
        found = re.findall(rf"(?<![\w-])--{re.escape(name)}:\s*(#[0-9a-fA-F]{{3,8}})\s*;", f.read())
    if len(found) < 2:
        raise SystemExit(f"render_hub.py: tokens.css defines --{name} {len(found)} time(s), expected day and night")
    return found[-1] if night else found[0]


def icon_svg() -> str:
    """The favicon: the top bar's logo (.ahn-logo in shell.css: two dots on a disc), in the day tokens."""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="{token("accent-soft")}"/>'
            f'<circle cx="23" cy="26" r="11" fill="{token("accent")}"/><circle cx="40" cy="38" r="9" fill="{token("accent")}"/></svg>\n')


def ico(png: bytes) -> bytes:
    """/favicon.ico from the 32 px PNG: an ICO file may carry its one image as PNG data."""
    if png[:8] != b"\x89PNG\r\n\x1a\n" or png[12:16] != b"IHDR":
        raise SystemExit("render_hub.py: the icon is not a PNG file")
    w, h = struct.unpack(">II", png[16:24])
    if not (0 < w <= 256 and 0 < h <= 256):
        raise SystemExit(f"render_hub.py: the icon is {w}x{h}, an ICO image is at most 256x256")
    return struct.pack("<HHH", 0, 1, 1) + struct.pack("<BBBBHHII", w % 256, h % 256, 0, 0, 1, 32, len(png), 22) + png


def seo(title: str, desc: str, root: str, path: str | None, ld: dict | None) -> str:
    """What a page's <head> says to a browser, a search engine and a link preview (#29): the favicon and
    theme-color on every page; on a page with an address of its own (`path`, under the site root) its
    canonical link, Open Graph and Twitter tags and its JSON-LD; on any other (the 404 page), noindex."""
    out = [f'<link rel="icon" href="{root}arena/icon.svg" type="image/svg+xml">',
           f'<link rel="icon" href="{root}arena/{ICON_PNG}" sizes="32x32" type="image/png">',
           f'<meta name="theme-color" media="(prefers-color-scheme: light)" content="{token("bg")}">',
           f'<meta name="theme-color" media="(prefers-color-scheme: dark)" content="{token("bg", night=True)}">']
    if path is None:
        return "\n".join(out + ['<meta name="robots" content="noindex">']) + "\n"
    url = f"{SITE}/{path}"
    name, w, h, alt = OG_IMAGE
    out += [f'<link rel="canonical" href="{E(url)}">',
            '<meta property="og:type" content="website">',
            '<meta property="og:site_name" content="Colony Arena">',
            f'<meta property="og:title" content="{E(title)}">',
            f'<meta property="og:description" content="{E(desc)}">',
            f'<meta property="og:url" content="{E(url)}">',
            f'<meta property="og:image" content="{SITE}/arena/{name}">',
            f'<meta property="og:image:width" content="{w}">', f'<meta property="og:image:height" content="{h}">',
            f'<meta property="og:image:alt" content="{E(alt)}">',
            '<meta name="twitter:card" content="summary_large_image">']
    if ld:
        doc = json.dumps({"@context": "https://schema.org", **ld, "url": url}, ensure_ascii=False, separators=(",", ":"))
        out.append('<script type="application/ld+json">' + doc.replace("<", "\\u003c") + "</script>")
    return "\n".join(out) + "\n"


def build_date() -> str | None:
    """The day of the commit this site is built from (SITE_DATE overrides it; a build outside git has none):
    the sitemap's lastmod. Never today's date: the same commit gives the same sitemap."""
    day = os.environ.get("SITE_DATE")
    if day is None:
        try:
            day = subprocess.run(["git", "-C", ROOT, "log", "-1", "--format=%cs"], capture_output=True, text=True,
                                 check=True, timeout=30).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return None
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", day):
        raise SystemExit(f"render_hub.py: the build date {day!r} is not YYYY-MM-DD")
    return day


def sitemaps(paths, others, day) -> dict:
    """robots.txt, sitemap.xml (an index) and sitemap-hub.xml, as {file name: text}. `paths` are the pages
    this build lists itself (addresses under the site root), `others` the sitemaps other generators wrote
    (mkdocs, for AntHocNet's docs), `day` the lastmod of the listed pages (None: none is given)."""
    ns = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
    mod = f"<lastmod>{day}</lastmod>" if day else ""
    urls = "".join(f"<url><loc>{E(SITE)}/{E(p)}</loc>{mod}</url>\n" for p in paths)
    maps = "".join(f"<sitemap><loc>{E(SITE)}/{E(p)}</loc></sitemap>\n" for p in ["sitemap-hub.xml", *others])
    head = '<?xml version="1.0" encoding="UTF-8"?>\n'
    return {"sitemap-hub.xml": f"{head}<urlset {ns}>\n{urls}</urlset>\n",
            "sitemap.xml": f"{head}<sitemapindex {ns}>\n{maps}</sitemapindex>\n",
            "robots.txt": f"User-agent: *\nAllow: /\n\nSitemap: {SITE}/sitemap.xml\n"}


def arena_file(name: str) -> str:
    """Where a file of /arena/ is copied from: the sources, or for a script the directory ARENA_JS names, where the
    full build has put the scripts without their comments (#647, tools/build-site.sh)."""
    built = os.environ.get("ARENA_JS")
    return os.path.join(built if built and name.endswith(".js") else HUB if name.startswith("arena.") else SHELL, name)


def asset(name: str) -> str:
    """A file of /arena/ under the hash of its content, so a new page never runs with a cached old style sheet or
    script (#34; the game's module has the same `?v=`). check_hub.py compares each hash with the file."""
    with open(arena_file(name), "rb") as f:
        return f"{name}?v={hashlib.sha256(f.read()).hexdigest()[:12]}"


def page(title: str, desc: str, root: str, body: str, active: str = "", path: str | None = None, ld: dict | None = None,
         meta: str = "") -> str:
    """A page of the hub. `path` is its address under the site root ("" the hub, "pipeline/"): None is a
    page with no address of its own. `ld` is its JSON-LD (schema.org), without @context and url;
    `meta` is more of its <head>, ready to print."""
    head = seo(title, desc, root, path, ld) + meta
    head += "".join(f'<link rel="stylesheet" href="{root}arena/{asset(c)}">\n' for c in ("tokens.css", "shell.css", "arena.css"))
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{E(title)}</title>
<meta name="description" content="{E(desc)}">
<meta name="color-scheme" content="light dark">
{head}<script src="{root}arena/{asset("theme.js")}"></script>
</head><body>
<a class="skip" href="#main">Skip to content</a>
{topbar(root, active)}
<main id="main">{body}</main>
<footer class="foot"><p>Colony Arena is the swarm-routing organisation's site, GPL-2.0-only. Every simulation
runs a protocol's original C++ <code>core/</code>, compiled to WebAssembly from its repository at a pinned commit
(<a href="{GH}/swarm-routing.github.io/blob/main/protocols.lock">protocols.lock</a>); nothing is vendored or
rewritten (<a href="{root}pipeline/">how it is compiled and deployed</a>).
<a href="{GH}/swarm-routing.github.io">Source</a>.</p>
<p>Built by <a href="https://github.com/danieljoppi">Daniel Joppi</a>, reviving a 2008 NS-2 college project with AI
assistance, with tests, determinism checks and paired benchmarks as the safeguard:
<a href="{GH}#why-this-exists">why this exists</a>.</p></footer>
<script src="{root}arena/{asset("arena.js")}" defer></script>
<script type="module">import {{ initBar }} from "{root or "./"}arena/{asset("shell.js")}"; initBar();</script>
</body></html>
"""


def card(p, root) -> str:
    cls = STATUS[p["status"]][1]
    return (f'<li class="card {cls}" data-status="{p["status"]}"><a href="{root}{PROJECTS}/{E(p["id"])}/">'
            f'<svg class="card-g" viewBox="-60 -60 120 100" aria-hidden="true">{glyph(p["glyph"])}</svg>'
            f'<span class="card-k">{E(p["place"])} · {E(KIND[p["kind"]])}</span>'
            f'<span class="card-t">{E(p["name"])}</span>'
            f'<span class="card-s">{E(p["tagline"])}</span>'
            f'{chip(p)}</a></li>')


def hub(data, pins) -> str:
    ps = data["projects"]
    when = as_of(data)
    roadmap = f"{GH}/.github/blob/main/ROADMAP.md#epics"
    known = [r for r in data["repos"] if r["gen"]["status"] != "unknown"]
    epics = [(r, e) for r in known for e in r["gen"]["epics"]]
    done = sum(r["gen"]["done"] for r in known)
    total = sum(r["gen"]["total"] for r in known)
    if when:
        level = (f'<p class="xp-v">{done}<span>/ {total} sub-issues closed</span></p>'
                 f'<div class="xp-bar" role="progressbar" aria-label="Sub-issues closed" aria-valuemin="0" '
                 f'aria-valuemax="{total}" aria-valuenow="{done}"><i style="width:{round(100 * done / total) if total else 0}%"></i></div>'
                 f'<p class="xp-s">Closed sub-issues over all sub-issues of the <a href="{roadmap}">{plural(len(epics), "epic")}</a> '
                 f'of {len(known)} public repositor{"y" if len(known) == 1 else "ies"}, as the issues stood on {when}.</p>')
    else:
        level = ('<p class="xp-v">–</p><p class="xp-s">Status not available: this build has no issue data. '
                 f'The <a href="{roadmap}">ROADMAP</a> lists every epic.</p>')
    going = [(r, e) for r, e in epics if e["status"] == "In progress"]
    rest = {k: sum(e["status"] == k for _, e in epics) for k in ("Planned", "Done", "Dropped")}
    quests = "".join(
        f'<li class="q-open"><span class="q-box" aria-hidden="true"></span>'
        f'<span><a href="{E(e["url"])}" translate="no" lang="en">{E(r["repo"])}#{e["number"]} {E(epic_title(e["title"]))}</a><br>'
        f'<span class="note">In progress · {e["completed"]} / {e["total"]} sub-issues closed</span></span></li>'
        for r, e in going)
    if when:
        log = (f'<p class="intro">The epics in progress across the colony, as the issues stood on {E(data["hub"]["asOf"])}: '
               f'an epic is in progress once one of its sub-issues is closed. {plural(rest["Planned"], "more epic")} '
               f'{"is" if rest["Planned"] == 1 else "are"} planned, {rest["Done"]} done and {rest["Dropped"]} dropped: each project\'s page '
               f'lists its own, and the <a href="{roadmap}">ROADMAP</a> lists them all.</p>'
               + (f'<ul class="quests">{quests}</ul>' if going else '<p class="intro">No epic is in progress.</p>'))
    else:
        log = (f'<p class="intro">Status not available: this build has no issue data. The '
               f'<a href="{roadmap}">ROADMAP</a> lists every epic of every public repository.</p>')
    cards = group_cards(ps, "", "h3")
    body = f"""
<section class="hero" aria-labelledby="hero-t">
  <div><p class="eyebrow">swarm-routing · {len([p for p in ps if p['kind'] == 'protocol'])} protocols, one colony</p>
  <h1 id="hero-t">Colony Arena</h1>
  <p class="lede">Swarm-intelligence routing for wireless networks, built in the open: ants, bees and termites as
  network protocols, one shared ns-3 module, a protocol-agnostic test bench, tested simulator images, and
  reproducible data. Explore the colony; every place is a repository.</p>
  <p class="cta"><a class="button primary" href="AntHocNet/">Play AntHocNet</a>
  <a class="button" href="#map">Explore the colony</a>
  <a class="button" href="AntHocNet/docs/">Read the docs</a>
  <a class="button" href="leaderboard/">See the results</a>
  <a class="button" href="pipeline/">How it runs</a></p>
  <p class="note">The game runs AntHocNet's original C++ routing core, compiled to WebAssembly and checked
  byte for byte against the native build (<a href="pipeline/">the pipeline</a>).</p></div>
  <div class="xp" role="group" aria-label="Colony level">
    <p class="xp-k">Colony level</p>{level}
  </div>
</section>
<nav class="onpage" aria-label="On this page"><a href="#map">Colony map</a><a href="#repos">Repositories</a>
<a href="#roadmap">Roadmap</a><a href="#quests">Quest log</a><a href="#build">How it is built</a></nav>
<section id="map" aria-labelledby="map-t"><h2 id="map-t">The colony map</h2>
<p class="intro">A place is unlocked once its repository has a 1.0 release, or every epic it opened is closed;
scaffolding means an epic is in progress or the releases are still 0.x; a padlock means neither has started.
Each status is computed from the repository's issues and releases{" as they stood on " + E(data["hub"]["asOf"]) if when else ""};
a project's page links them. Ants walk the trails between projects that depend on each other.</p>
{colony_map(ps, site_place(data["hub"]))}
{cards}
</section>
{repos_section(data)}
{roadmap_section(data)}
<section id="quests" aria-labelledby="q-t"><h2 id="q-t">Quest log: the epics in progress</h2>
{log}</section>
<section id="build" aria-labelledby="b-t"><h2 id="b-t">How the colony is built</h2>
<p class="intro">Four rules hold the whole organisation together. Each diagram below is the rule drawn.</p>
<div class="rules">
<article><h3>1. One algorithm, many adapters</h3><p>Each protocol's <code>core/</code> is simulator-agnostic C++
that receives time, randomness, neighbours and timers through ports. The ns-3 module and the browser adapter only
convert headers and carry out the core's decisions, so the game on this site runs the very code the benchmarks
measure, compiled to WebAssembly (<a href="pipeline/">the pipeline</a>).</p></article>
<article><h3>2. The licence boundary goes one way</h3><p><code>core/</code> and standalone tools are
<code>MIT OR GPL-2.0-only</code>; ns-3 modules, this site, docs and data are <code>GPL-2.0-only</code>. GPL code
may use the dual parts, never the reverse.</p></article>
<article><h3>3. Determinism, then pairing</h3><p>A fixed seed gives byte-identical output, natively and in
WebAssembly. Comparisons pair runs by seed over at least twenty seeds, and a script, not a reader, makes the
noise call: <a href="leaderboard/">the leaderboard</a> shows each one with its run.</p></article>
<article><h3>4. Pinned, never vendored</h3><p>This site builds each protocol from its own repository at the
commit in <code>protocols.lock</code>; simulator images are tested by digest and published numbers pin an
immutable tag.</p></article></div>
{dg.org_graph("org-graph", None, "The organisation as a dependency graph (UML «use» arrows), in the colony map's six regions, as the map lays them out: Protocols on top; Core and Adapters; Infra; Others and AI at the bottom. Dashed boxes are deferred repositories.")}
{dg.hexagon("org-hex", "A protocol's hexagonal architecture", "The pattern every protocol follows: a simulator-agnostic core reached through ports, with an ns-3 adapter and a browser adapter outside.", "Ports and adapters, as every protocol repository lays them out (AntHocNet's ports shown).", "core/", ["routing logic", "pheromone math", "wire codec"], ANT_PORTS, [("l", "ns-3 adapter", ["contrib module", "on swarm-core", "header ⇄ message"], "GPL-2.0-only"), ("r", "browser adapter", ["core/ → WebAssembly", "byte-identical trace", "this site"], "GPL-2.0-only")])}
{dg.pipeline("org-evidence", "From code to evidence", "The evidence chain: a protocol commit is pinned, built inside a tested ns3-dev image, run by the routing-bench harness over twenty or more seeds, judged by the ns3_tool scripts, stored with a manifest in benchmarks, and rendered on this site.", "The evidence chain. Every step is pinned or scripted, so any number can be rebuilt from its manifest.", [("protocol commit", ["40-char SHA", "protocols.lock"], ""), ("ns3-dev image", ["tested by digest", "-<sha7> tag"], ""), ("routing-bench", ["≥ 20 seeds", "marker lines"], "d-contract"), ("ns3_tool", ["paired Δ", "noise verdict"], "d-good"), ("benchmarks", ["runs + manifest", "verdicts"], ""), ("Colony Arena", ["game, docs", "leaderboard"], "")], bw=140, wrap=6)}
</section>
"""
    return page("Colony Arena — swarm-routing",
                "The swarm-routing organisation: ant, bee and termite routing protocols, the shared ns-3 module, "
                "the test bench, the simulator images and the data, as one explorable colony.", "", body, path="",
                ld={"@type": "Organization", "name": "swarm-routing", "sameAs": [GH]})


CORE_SOURCES = ["pheromone_table.cpp", "pheromone_engine.cpp", "ant_history.cpp",
                "ant_message_codec.cpp", "ant_router_logic.cpp", "link_metric_registry.cpp"]


def pipeline_page(pins) -> str:
    """/pipeline/: the browser runs the protocol's own C++ core, and how it is packaged and deployed."""
    root = "../"
    ahn = pins.get("AntHocNet", {})
    sha = ahn.get("commit", "")
    pin = (f'<a href="https://github.com/{E(ahn["repo"])}/commit/{E(sha)}"><code>{E(sha[:12])}</code></a>'
           if sha else "<code>protocols.lock</code>")
    src = "".join(f"<li><code>core/src/{E(f)}</code></li>" for f in CORE_SOURCES)
    steps = [
        ("Pin", "protocols.lock", ("One line per protocol: repository, 40-character commit, tag. It changes only by "
         "pull request, and that PR runs every gate below."), "python3 tools/lock.py AntHocNet commit"),
        ("Fetch", ".github/workflows/pages.yml", ("actions/checkout checks the protocol out at the pinned commit "
         "(locally, tools/build-site.sh fetches it). Its core/, docs/, api/ and toolchain pins come from there."),
         "tools/build-site.sh build/site"),
        ("Overlay", "tools/build-site.sh", ("site/anthocnet/ (the browser adapter, the game and the site shell) is "
         "laid over the checkout as its web/. Nothing of the protocol is copied into this repository."), ""),
        ("Compile", "site/anthocnet/CMakeLists.txt", ("Emscripten (emsdk 4.0.10, the protocol's own pin) compiles the "
         "core's C++ sources and the adapter into anthocnet.wasm plus its ES-module loader anthocnet.js, as C++23, "
         "Release, -ffp-contract=off."), "emcmake cmake -S web -B web/build-wasm && cmake --build web/build-wasm --target anthocnet"),
        ("Assemble", "site/anthocnet/build-pages.sh", ("The game with the module (cache-busted by the module's "
         "sha256), the protocol's mkdocs docs at docs/, its Doxygen API at api/, all under one top bar, plus the "
         "old-URL redirects. Then tools/render_hub.py writes the hub, every project space and this page, and "
         "tools/gtm.py puts the Google Tag Manager loader in every page's head, after the Google Consent Mode v2 "
         "default: ad_storage, ad_user_data, ad_personalization and analytics_storage denied in the EEA, the UK "
         "and Switzerland (cookieless pings only), "
         "analytics storage granted elsewhere, advertising storage denied everywhere, no banner."), "web/build-pages.sh"),
        ("Prove", "site/anthocnet/test/parity.sh", ("The same sources are built natively and to WebAssembly; both "
         "run every built-in scenario for seeds 1, 2, 7 and 42 over 120 simulated seconds, and the decision traces "
         "must be byte-identical. A second comparison, of each frame's length and hash, must match too."),
         'FRAMES_GATE=1 web/test/parity.sh 120 "1 2 7 42"'),
        ("Check", ".github/workflows/pages.yml", ("The protocol's web tests (quests, translations, Nest coverage, "
         "tuning bench, campaign levels, labs), both crawls (every link, asset and anchor), and both browser smokes "
         "with axe, in day and night."), "node site/anthocnet/test/smoke.mjs …; node test/hub-smoke.mjs …"),
        ("Deploy", "actions/deploy-pages", ("Only main deploys: the assembled tree is uploaded as the Pages "
         "artifact and published. Pull requests run every step above and stop here."), ""),
        ("Verify", "site/anthocnet/test/live-smoke.mjs", ("After the deploy, the live site must serve the module this "
         "build made (its hash in engine.js), the game must deliver packets, the docs, API and 404 must carry the "
         "top bar, the hub and every project space must answer 200, and the pages must carry the consent mode "
         "default before the Google Tag Manager loader. A failure opens a tracking issue."), ""),
    ]
    rows = "".join(f'<tr><th scope="row">{i}. {E(n)}<br><code>{E(f)}</code></th><td>{E(w)}</td>'
                   f'<td>{f"<code>{E(c)}</code>" if c else "—"}</td></tr>'
                   for i, (n, f, w, c) in enumerate(steps, 1))
    body = f"""
{crumb(root, [("How it runs", None)])}
<section class="hero" aria-labelledby="pl-t">
  <div><p class="eyebrow">How the site runs and ships</p>
  <h1 id="pl-t">The original core, compiled</h1>
  <p class="lede">Every simulation on this site runs the protocol's own C++ routing code, the same
  <code>core/</code> the ns-3 benchmarks run, compiled to WebAssembly from the protocol's repository at a pinned
  commit. Nothing is rewritten in JavaScript and nothing is vendored. This page shows how that code is compiled,
  proven identical, packaged and deployed.</p>
  <p class="cta"><a class="button primary" href="{root}AntHocNet/">Play AntHocNet</a>
  <a class="button" href="#compile">The compile</a> <a class="button" href="#deploy">Package and deploy</a></p></div>
</section>
<section id="compile" aria-labelledby="c-t"><h2 id="c-t">The simulation is the real core</h2>
<div class="cols"><div>
<p>AntHocNet's routing logic lives once, in <code>core/</code>: simulator-agnostic C++23 that takes time,
randomness, neighbours and timers through ports and returns decisions. The browser build compiles exactly these
core sources, unmodified, at the commit this site pins ({pin}):</p>
<ul class="sources">{src}</ul>
<p>Around them, the browser adapter (<code>site/anthocnet/src/</code>: the world, mobility and radio in
<code>world.cpp</code>, AntHocNet's glue class in <code>node.cpp</code>, the scenarios, and the Embind binding in
<code>bindings.cpp</code>) only moves packets and carries out the core's decisions. The JavaScript draws what the WebAssembly module reports; it holds no routing
logic (AntHocNet ADR-0021).</p></div>
<aside class="facts" aria-labelledby="cf-t"><h2 id="cf-t">The module</h2><dl>
<div><dt>Language</dt><dd>C++23, the core unmodified</dd></div>
<div><dt>Compiler</dt><dd>Emscripten, emsdk 4.0.10 (the protocol's pin)</dd></div>
<div><dt>Flags</dt><dd><code>-ffp-contract=off</code>, Release, no fast-math</dd></div>
<div><dt>Output</dt><dd><code>anthocnet.wasm</code> + ES module <code>anthocnet.js</code> (<code>createAntHocNet</code>)</dd></div>
<div><dt>Licence</dt><dd>core <code>MIT OR GPL-2.0-only</code>; the built site GPL-2.0-only</dd></div>
</dl></aside></div>
{dg.pipeline("pl-compile", "From the C++ core to the page", "The compile: the protocol's core sources at the pinned commit and the browser adapter go through Emscripten's CMake toolchain with floating-point contraction off; the result is a WebAssembly module and its ES-module loader, which the game's engine.js imports, cache-busted by the module's hash.", "The compile. The core sources come from the protocol's repository at the pinned commit, never from a copy here.", [("core/ (C++23)", ["the protocol's repo", "at the pinned commit"], "d-contract"), ("browser adapter", ["site/anthocnet/src", "sim · scenarios · bind"], ""), ("emcmake + CMake", ["emsdk 4.0.10", "-ffp-contract=off"], ""), ("anthocnet.wasm", ["+ anthocnet.js", "createAntHocNet()"], "d-good"), ("the game", ["engine.js imports it", "?v=<sha256>"], "")], bw=150, wrap=5)}
</section>
<section id="parity" aria-labelledby="p-t"><h2 id="p-t">Proof: byte-identical to the native build</h2>
<p class="intro">"The same code" is checked, not claimed. The same sources are built twice, natively and to
WebAssembly, and both builds of the trace runner replay every built-in scenario. Every ant and data
transmission, reception, route change, queue and drop is written with its simulated time; the two traces must
match byte for byte, and so must the scenario features' link-rule checks. It runs on every pull request here and on every <code>core/</code> pull request in
AntHocNet, whose CI fetches this adapter.</p>
<p class="intro">That proves the two builds decide the same. A second, stricter comparison gates too
(<code>FRAMES_GATE=1</code>): the length and a 32-bit hash of every frame on the air must match. It found what the
decisions had hidden: pheromone values one unit in the last place apart, from a library <code>pow</code> in the core
that the two platforms round differently, since fixed
(<a href="{GH}/swarm-routing.github.io/issues/400">#400</a>).</p>
{dg.pipeline("pl-parity", "Native vs WebAssembly parity", "The parity gate: the same sources build a native and a WebAssembly trace runner; both run every scenario for seeds 1, 2, 7 and 42 over 120 simulated seconds; the traces are compared byte for byte and must also show delivered packets.", "Determinism makes the comparison possible: randomness is drawn into named locals, mobility uses arithmetic sine and cosine, never libm trigonometry.", [("same sources", ["core/ + adapter"], ""), ("native build", ["ahn-web-trace", "g++ / clang"], ""), ("WASM build", ["ahn-web-trace", "emcc, node"], ""), ("every scenario", ["seeds 1 2 7 42", "120 s simulated"], ""), ("diff", ["byte-identical", "and delivering"], "d-good")], bw=150, wrap=5)}
</section>
<section id="deploy" aria-labelledby="d-t"><h2 id="d-t">Package and deploy</h2>
<p class="intro">One script builds the site, locally and in CI (<code>tools/build-site.sh</code>); one workflow
gates and ships it (<code>.github/workflows/pages.yml</code>). A newer core reaches the site only through a
<code>protocols.lock</code> bump pull request, which runs every step before anything is published.</p>
{dg.pipeline("pl-deploy", "From a pinned commit to the live site", "The deploy pipeline: pin the commit in protocols.lock, check the protocol out at it, overlay this repository's browser adapter as its web directory, compile the core to WebAssembly, assemble the game, docs, API and hub, prove parity, run the tests, crawls and browser smokes with axe, deploy from main to GitHub Pages, and smoke the live site.", "Pull requests run steps 1 to 7; main also deploys and verifies the live site.", [("1 pin", ["protocols.lock", "40-char SHA"], ""), ("2 fetch", ["checkout", "at the pin"], ""), ("3 overlay", ["site/anthocnet", "→ its web/"], ""), ("4 compile", ["core → WASM", "emsdk 4.0.10"], "d-contract"), ("5 assemble", ["game · docs · API", "hub · this page"], ""), ("6 prove", ["parity", "byte-identical"], "d-good"), ("7 check", ["tests · crawls", "smokes + axe"], "d-good"), ("8 deploy", ["main only", "GitHub Pages"], ""), ("9 verify", ["live smoke", "module hash"], "d-good")], bw=140, wrap=5)}
<div class="table-scroll" tabindex="0" role="group" aria-label="The pipeline step by step"><table class="tree"><caption class="sr">The pipeline step by step</caption>
<thead><tr><th scope="col">Step and where</th><th scope="col">What happens</th><th scope="col">Run it</th></tr></thead>
<tbody>{rows}</tbody></table></div>
<p class="note">The full write-up, with the local commands and the toolchain pins, is
<a href="{GH}/swarm-routing.github.io/blob/main/docs/pipeline.md">docs/pipeline.md</a>; the decision behind it is
<a href="{GH}/swarm-routing.github.io/blob/main/docs/adr/0001-the-site-builds-protocols-from-pinned-commits.md">ADR-0001</a>.</p>
</section>
"""
    return page("Pipeline — Colony Arena",
                "The site's simulations run the protocol's own C++ core compiled to WebAssembly: how it is compiled, "
                "proven byte-identical to the native build, packaged and deployed.", root, body, "run", path="pipeline/",
                ld={"@type": "TechArticle", "headline": "How the site runs a protocol's C++ core in the browser",
                    "publisher": {"@type": "Organization", "name": "swarm-routing", "url": GH}})


def project_page(p, pins, data, sink=None, api=False, docs=False, cited=None, records=()) -> str:
    """`api`: this build has the project's class docs at /<id>/api/ (tools/project_api.py, #334); `docs`: its
    docs/ at /<id>/docs/ (tools/project_docs.py, #437). The page links them, as it lists nothing typed for them.
    `cited`: read_cff's answer when the caller has it; `records`: fetch_versions' for the version DOIs."""
    pid = p["id"]
    root = "../../"
    cls = STATUS[p["status"]][1]
    gen, when = p["gen"], as_of(data)
    issues = f'https://github.com/{E(p["repo"])}/issues'

    def href(h):
        return root + h[1:] if h.startswith("/") else h
    shown = list(p["links"])
    if api and not any(h == f"/{pid}/api/" for _, h in shown):
        shown.append(("API reference", f"/{pid}/api/"))
    if docs and not any(h == f"/{pid}/docs/" for _, h in shown):
        shown.append(("Documentation", f"/{pid}/docs/"))
    links = "".join(f'<a class="button{" primary" if i == 0 else ""}" href="{E(href(h))}">{E(t)}</a>'
                    for i, (t, h) in enumerate(shown))
    facts = "".join(f"<div><dt>{E(k)}</dt><dd>{E(v)}</dd></div>" for k, v in p["facts"])
    pin = pins.get(pid)
    ref, cff = cited or read_cff(p, pins, data)
    if pin:
        facts += (f'<div><dt>Pinned here</dt><dd><a href="https://github.com/{E(pin["repo"])}/commit/{E(pin["commit"])}">'
                  f'<code>{E(pin["commit"][:12])}</code></a> (protocols.lock)</dd></div>')
    tree = "".join(
        f'<tr class="t-{E(st)}"><th scope="row"><code>{E(path)}</code></th><td>{E(note)}</td>'
        f'<td><span class="lic">{E(lic)}</span></td><td><span class="chip st-{E(st)}">{E(st)}</span></td></tr>'
        for path, note, lic, st in p["tree"])
    def quest(e):
        done = e["status"] == "Done"
        tail = f', closed {E(e["closed"])}' if e.get("closed") else ""
        return (f'<li class="{"q-done" if done else "q-open"}"><span class="q-box" aria-hidden="true">{"✓" if done else ""}</span>'
                f'<span><a href="{E(e["url"])}" translate="no" lang="en">#{e["number"]} {E(epic_title(e["title"]))}</a><br>'
                f'<span class="note">{E(e["status"])}{tail} · '
                f'{str(e["completed"]) + " / " + str(e["total"]) + " sub-issues closed" if e["total"] else "no sub-issues"}</span></span></li>')
    order = {"In progress": 0, "Planned": 1}
    live = sorted((e for e in gen["epics"] if e["state"] == "open"), key=lambda e: (order[e["status"]], e["number"]))
    shut = sorted((e for e in gen["epics"] if e["state"] != "open"), key=lambda e: (e.get("closed") or "", e["number"]), reverse=True)
    if p["status"] == "unknown":
        status = (f'<p class="status" data-status="unknown">{chip(p)} <span class="note">This build has no issue data for '
                  f'this repository: see <a href="{issues}">its issues</a>.</span></p>')
        quests = f'<p class="intro">Status not available. The repository\'s <a href="{issues}?q=label%3Aepic">epics</a> are its quests.</p>'
    else:
        rel = (f' · <a href="{E(gen["release"]["url"])}">release {E(gen["release"]["tag"])}</a>' if gen["release"] else "")
        status = (f'<p class="status" data-status="{p["status"]}">{chip(p)} <span class="note">Computed from '
                  f'<a href="{E(gen["source"])}">its {plural(len(gen["epics"]), "epic")}</a>{rel}, as they stood on {when}.</span></p>')
        quests = (f'<p class="intro">The repository\'s <a href="{E(gen["source"])}">epics</a> and their sub-issues, as the issues '
                  f'stood on {E(data["hub"]["asOf"])}: {gen["done"]} of {plural(gen["total"], "sub-issue")} closed.</p>'
                  if gen["epics"] else
                  f'<p class="intro">No epic yet: the work here is tracked as <a href="{issues}">single issues</a> '
                  f'(as of {E(data["hub"]["asOf"])}).</p>')
        if live:
            quests += f'<ul class="quests">{"".join(quest(e) for e in live)}</ul>'
        if shut:
            quests += (f'<details{" open" if not live else ""}><summary>Closed: {plural(len(shut), "epic")}</summary>'
                       f'<ul class="quests">{"".join(quest(e) for e in shut)}</ul></details>')
    sources = "".join("<li>" + (f'<a href="{E(href(h))}">{E(t)}</a>' if h else E(t)) + "</li>"
                      for t, h in p["sources"])
    figs = "".join(project_diagrams(p, pins)) or (
        '<p class="intro">No diagram of its own yet. Where it sits in the colony is drawn below.</p>')
    menu, linked, ends = project_nav(p, data["projects"], root)
    # A project with a game: its page and the game point at each other from the
    # same place, the end of the breadcrumb row (the game's is in its index.html).
    game = next((href(h) for t, h in p["links"] if h == f"/{pid}/"), None)
    pair = f'<a class="ahn-pair" href="{E(game)}"><span aria-hidden="true">▶</span> Play the game</a>' if game else ""
    body = f"""
{crumb(root, [("Projects", f"{root}{PROJECTS}/"), (p["name"], None)], pair)}
{menu}
<section class="hero proj {cls}" aria-labelledby="p-t">
  <svg class="hero-g" viewBox="-60 -60 120 100" aria-hidden="true">{glyph(p['glyph'])}</svg>
  <div><p class="eyebrow">{E(p['place'])} · {E(KIND[p['kind']])} · <a href="https://github.com/{E(p['repo'])}">{E(p['repo'])}</a></p>
  <h1 id="p-t">{E(p['name'])}</h1>
  <p class="lede">{E(p['tagline'])}</p>
  {status}
  <p class="cta">{links}</p></div>
</section>
<div class="cols">
<section aria-labelledby="w-t"><h2 id="w-t">What it does</h2>{"".join(f"<p>{md(s)}</p>" for s in p['summary'])}</section>
<aside class="facts" aria-labelledby="f-t"><h2 id="f-t">At a glance</h2><dl>{facts}</dl></aside>
</div>
<section aria-labelledby="d-t"><h2 id="d-t">Diagrams</h2>{figs}</section>
<section aria-labelledby="s-t"><h2 id="s-t">Package structure</h2>
<p class="intro">The repository's layout, its licence per directory (<code>LICENSING.md</code>) and what exists today.</p>
<div class="table-scroll" tabindex="0" role="group" aria-label="Directories of {E(p['repo'])}"><table class="tree"><caption class="sr">Directories of {E(p['repo'])}</caption>
<thead><tr><th scope="col">Path</th><th scope="col">What</th><th scope="col">Licence</th><th scope="col">State</th></tr></thead>
<tbody>{tree}</tbody></table></div></section>
<section aria-labelledby="c-t"><h2 id="c-t">Where it sits in the colony</h2>
{dg.org_graph(f"{pid}-org", pid if pid in dg.ORG_NODES else None, f"{E(p['name'])} and its neighbours in the organisation.")}{linked}</section>
<section id="quests" aria-labelledby="q-t"><h2 id="q-t">Quests</h2>{quests}</section>
{project_cite(p, ref, cff, records)}{project_refs(p, pins, data, sink=sink)}<section aria-labelledby="r-t"><h2 id="r-t">Sources</h2><ul class="sources">{sources}</ul>
<p class="note">The status and the quests come from the repository's issues and releases{" (" + E(data["hub"]["asOf"]) + ")" if when else ""}; the other
facts on this page are kept by hand from its <code>AGENTS.md</code> (as of {E(data['asOf'])}).</p></section>
{ends}
"""
    return page(f"{p['name']} — Colony Arena", p["tagline"], root, body, "projects", path=f"{PROJECTS}/{pid}/", meta=citation_meta(cff),
                ld={"@type": "SoftwareSourceCode", "name": p["name"], "description": p["tagline"],
                    "codeRepository": f"https://github.com/{p['repo']}"})


def in_order(ps) -> list:
    """The projects in the hub's order: region by region, as its cards are."""
    return [p for n in REGIONS for p in ps if p["group"] == n]


def project_nav(p, ps, root) -> tuple[str, str, str]:
    """How a project page reaches the others (#31): the menu of every project, by region; the projects the
    map's trails join it to; the previous and the next one in the hub's order. check_hub.py checks all three."""
    def link(q, rel="", text=None):
        here = ' aria-current="page"' if q is p else ""
        return f'<a href="{root}{PROJECTS}/{E(q["id"])}/"{here}{rel}>{text or E(q["name"])}</a>'
    menu = "".join(f'<li><span>{E(n)}</span><ul>{"".join(f"<li>{link(q)}</li>" for q in ps if q["group"] == n)}</ul></li>'
                   for n in REGIONS if any(q["group"] == n for q in ps))
    menu = (f'<details class="places"><summary>All {len(ps)} projects</summary>'
            f'<nav aria-label="All projects"><ul>{menu}</ul></nav></details>')
    near = {b if a == p["id"] else a for a, b in TRAILS if p["id"] in (a, b)}
    linked = [link(q) for q in in_order(ps) if q["id"] in near]
    if "site" in near:
        linked.append(f'<a href="{root}">This site</a>')
    linked = f'<nav class="others linked" aria-label="Connected to"><span>Connected to</span>{"".join(linked)}</nav>' if linked else ""
    order = in_order(ps)
    i = order.index(p)
    ends = ""
    if i:
        ends += link(order[i - 1], ' rel="prev"', f'<span aria-hidden="true">←</span> Previous: {E(order[i - 1]["name"])}')
    if i + 1 < len(order):
        ends += link(order[i + 1], ' rel="next"', f'Next: {E(order[i + 1]["name"])} <span aria-hidden="true">→</span>')
    return menu, linked, f'<nav class="others ends" aria-label="Previous and next project">{ends}</nav>'


def group_cards(ps, root, h: str = "h2") -> str:
    """The cards by region, in the map's six regions and the maintainer's order; an empty region says why."""
    out = []
    for n, (section, _) in REGIONS.items():
        group = [p for p in ps if p["group"] == n]
        body = (f'<ul class="cards">{"".join(card(p, root) for p in group)}</ul>' if group
                else f'<p class="intro">{E(" ".join(REGION_NOTE.get(n, ("No project yet.",))))}</p>')
        out.append(f'<{h}>{E(n)} <span class="region-k">{E(section)}</span></{h}>{body}')
    return "".join(out)


def projects_index(data) -> str:
    root = "../"
    body = f"""
{crumb(root, [("Projects", None)])}
<section class="hero" aria-labelledby="pi-t"><div><p class="eyebrow">swarm-routing · {len(data['projects'])} projects</p>
<h1 id="pi-t">Projects</h1>
<p class="lede">Every project of the organisation has a page: what it does, its diagrams and package structure,
its quests, how to cite it, and the works it rests on. <a href="{root}references/">All references</a> on one page.</p>
<p class="note">{"Each status is computed from the repository's epics and releases, as they stood on " + as_of(data) + "; a project's page links them." if as_of(data) else "Status not available: this build has no issue data."}</p></div></section>
{group_cards(data['projects'], root)}
"""
    return page("Projects — Colony Arena", "Every swarm-routing project: what it does, how to cite it and its references.",
                root, body, "projects", path=f"{PROJECTS}/")


def not_found_names(data) -> dict:
    """What the 404 page can suggest: every name a reader may type for a project
    (its id, its repository's name, an id it had before a rename), lower-cased,
    to the project's id; and the site's own first-level places."""
    ids = {p["id"] for p in data["projects"]}
    names = {i.lower(): i for i in ids}
    for p in data["projects"]:
        for alias in [p.get("repo", "").rpartition("/")[2], *p.get("was", [])]:
            if alias:
                names.setdefault(alias.lower(), p["id"])
    return {"projects": dict(sorted(names.items())), "places": ["projects", "references", "images", "pipeline", "search"]}


# The 404 page's script (#32). Pages serves one 404.html for every missing
# address, so the page cannot know the address when it is rendered: the script
# reads it and fills the one line the page leaves empty. Without script the
# page is the same, less that line. Text goes in as text, never as markup.
NOT_FOUND_JS = """(() => {
  const D = %s;
  const hint = document.getElementById("nf-hint");
  const seg = location.pathname.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (!hint || !seg.length) return;
  const say = (lead, links) => {
    hint.textContent = lead + " ";
    links.forEach(([href, text], i) => {
      const a = document.createElement("a");
      a.href = href; a.textContent = text;
      if (i) hint.append(i === links.length - 1 ? " or " : ", ");
      hint.append(a);
    });
    hint.append(links.length > 1 ? "." : "?");
    hint.hidden = false;
  };
  if (seg[0].toLowerCase() === "anthocnet") {
    return say("This address is inside AntHocNet, which has moved some pages. Try", [["/AntHocNet/", "the game"],
      ["/AntHocNet/docs/", "the field guide and docs"], ["/AntHocNet/api/", "the API reference"]]);
  }
  const first = seg[0].toLowerCase();
  const name = ((first === "projects" || first === "arena") && seg[1] ? seg[1] : seg[0]).toLowerCase();
  const dist = (a, b) => {
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  };
  // Own names only: "constructor" or "toString" in the address is not a project.
  const known = (key) => Object.hasOwn(D.projects, key);
  const to = (key) => (known(key) ? ["/projects/" + D.projects[key] + "/", D.projects[key]] : ["/" + key + "/", "/" + key + "/"]);
  if (known(name)) return say("Did you mean", [to(name)]);
  let best = null, bestD = 3;
  for (const key of Object.keys(D.projects).concat(D.places)) {
    const d = dist(name, key);
    if (d < bestD && 2 * d < name.length) { best = key; bestD = d; }
  }
  if (best) say("Did you mean", [to(best)]);
})();"""


def not_found(data) -> str:
    """The site's one 404 page (#32). Pages serves it for any missing address, at
    any depth, so every link in it is root-absolute."""
    root = "/"
    script = NOT_FOUND_JS % json.dumps(not_found_names(data), separators=(",", ":")).replace("</", "<\\/")
    body = f"""
<section class="hero" aria-labelledby="nf-t"><div><p class="eyebrow">404 · swarm-routing</p>
<h1 id="nf-t">Page not found</h1>
<p class="lede">Nothing lives at this address. It may have moved, or the address may be mistyped.</p>
<p class="lede" id="nf-hint" hidden></p>
<p class="cta"><a class="button primary" href="{root}">Colony Arena</a>
<a class="button" href="{root}{PROJECTS}/">Projects</a>
<a class="button" href="{root}AntHocNet/">Play AntHocNet</a>
<a class="button" href="{root}pipeline/">How it runs</a></p>
<p class="note">Every project has a page at <code>/{PROJECTS}/&lt;name&gt;/</code>; <a href="{root}references/">References</a> and
<a href="{root}images/">Images</a> have their own.</p></div></section>
<script>{script}</script>
"""
    return page("Page not found — Colony Arena", "This address is not a page of the swarm-routing site.", root, body)


def references_page(sink) -> str:
    root = "../"
    works = sorted(sink.values(), key=lambda w: w["sort"])
    items = "".join(
        f'<li>{w["item"]} <span class="ref-by"><span>Cited by</span> '
        + ", ".join(f'<a href="{root}{PROJECTS}/{E(i)}/#references">{E(n)}</a>' for i, n in w["by"]) + "</span></li>"
        for w in works)
    body = f"""
{crumb(root, [("References", None)])}
<section class="hero" aria-labelledby="ra-t"><div><p class="eyebrow">swarm-routing · {len(works)} works</p>
<h1 id="ra-t">References</h1>
<p class="lede">Every work the <a href="{root}{PROJECTS}/">projects</a> rest on, once, with the projects that cite it.
Each is read from a repository's <code>docs/references.bib</code> when this site is built, and links its DOI.</p></div></section>
<section class="reflist" aria-label="All references">{f'<ul class="sources refs">{items}</ul>' if works else '<p class="intro">No project lists a reference yet.</p>'}</section>
"""
    return page("References — Colony Arena", "Every work the swarm-routing projects cite, with its DOI link.", root, body, "refs", path="references/")


def search_page() -> str:
    """/search/ (#35): the search box of the top bar as a page of its own, which a link or a browser without
    the dialog can reach; its links stay until the box has loaded, and come back when its index has not. The box is shell/find.js, over /search.json (tools/search_index.py) and each docs/ index."""
    root = "../"
    body = f"""
{crumb(root, [("Search", None)])}
<section aria-labelledby="se-t"><h1 id="se-t">Search the site</h1>
<p class="intro">The hub, the project pages and every project's docs. On any page, the <kbd>/</kbd> key or the bar's Search opens this box.</p>
<div id="find-page"><p>The search needs JavaScript and its index, and one has not loaded. Without them: <a href="{root}{PROJECTS}/">every project</a>,
<a href="{root}references/">every reference</a>, <a href="{root}llms-full.txt">the hub as one text file</a>.</p></div></section>
<script type="module">import {{ rank }} from "{root}arena/{asset("shell.js")}"; import {{ initFindPage }} from "{root}arena/{asset("find.js")}"; initFindPage(rank);</script>
"""
    return page("Search — Colony Arena", "Search the Colony Arena hub, its project pages and every project's docs.", root, body, path="search/")


# -- /leaderboard/: benchmarks' paired verdicts, from data/leaderboard.json (tools/leaderboard.py, #12) --
def load_leaderboard(path: str = LEADERBOARD) -> dict | None:
    """data/leaderboard.json, or None when it is missing or unreadable (the page says so). Its content is
    leaderboard.py --check's: the build regenerates it from the pinned benchmarks commit."""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        if not re.fullmatch(r"[0-9a-f]{40}", d["commit"]) or any(r["run"] not in d["runs"] for r in d["rows"]):
            raise ValueError("no pinned commit, or a row without its run")
        if not isinstance(d["repo"], str) or not isinstance(d["runs"], dict):  # with no row too
            raise ValueError("no repo, or runs is no object")
        for r in d["rows"]:  # every field leaderboard_page reads
            run = d["runs"][r["run"]]
            text = [d["repo"], run["campaign_image"]["digest"], *(m[k] for m in run["modules"] for k in ("repo", "commit")),
                    *(r[k] for k in ("family", "protocol", "reference", "ns3_version")), r["label"] or "", r["protocol_commit"] or ""]
            nums = [r["n"], *(r["metrics"][m][k] for m in ("pdr", "delay99", "nrl") for k in ("delta", "ci95_lo", "ci95_hi"))]
            if (r["verdict"] not in VERDICT or not all(isinstance(t, str) for t in text)
                    or not all(isinstance(n, (int, float)) and abs(n) < 1e300 for n in nums)):
                raise ValueError(f"row {r['family']}/{r['protocol']}: an unknown verdict, or a field of another type or size")
            family_words(r["family"], run["scenarios"][r["family"]])
        return d
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        print(f"render_hub.py: no leaderboard data ({path}: {e!r}); /leaderboard/ says it is not available", file=sys.stderr)
        return None


# benchmarks README "Verdicts": the reader's words, and what each says of the arm against the reference.
# In the order the leaderboard lists them: by verdict, never by a mean.
VERDICT = {"PAIRED-IMPROVED": ("st-live", "better"), "PAIRED-NOISE": ("st-lock", "no clear difference"),
           "PAIRED-MIXED": ("st-build", "mixed"), "PAIRED-WORSE": ("st-lock", "worse")}
REFERENCE = {"aodv": "ns-3 AODV"}  # ns-3's model, not the protocol as its RFC specifies it
FAMILY = {"grid-rwp": "moving nodes (random waypoint)", "static-mesh": "nodes that stand still",
          "paper-base": "moving nodes, the AntHocNet paper's base field", "fanet-main": "a swarm of drones in 3-D"}


def family_words(fam: str, params: dict) -> str:
    """What a scenario is, in words: its field (FAMILY) and, from the run's own parameters, its attackers."""
    field = next((w for f, w in FAMILY.items() if fam == f or fam.startswith(f + "-")), "")
    drop = []
    if params.get("blackhole"):
        n = len(params["blackhole"].split(","))
        drop.append(f'{n} of {params["nNodes"]} nodes drop all the data they should forward')
    if params.get("grayhole"):  # node ids, then the chance each packet is dropped
        *ids, share = params["grayhole"].split(",")
        drop.append(f'{len(ids)} of {params["nNodes"]} nodes drop, at random, {float(share):.0%} of the data they should forward')
    return "; ".join([field] * bool(field) + drop)


def family_order(fam: str, params: dict) -> tuple:
    """Scenarios without attackers first, then by name, a number in it read as a number."""
    return (bool(params.get("blackhole") or params.get("grayhole")),
            [(int(x), "") if x.isdigit() else (-1, x) for x in re.split(r"(\d+)", fam)])


def leaderboard_page(lb, data) -> str:
    root = "../"
    crumbs = crumb(root, [("Leaderboard", None)])
    title, desc = "Leaderboard — Colony Arena", ("Each routing protocol against the same reference on the same seeds: "
                                                 "the paired verdicts of swarm-routing/benchmarks.")
    if not lb:
        return page(title, desc, root, f"""
{crumbs}
<section class="hero" aria-labelledby="lb-t"><div><h1 id="lb-t">Leaderboard</h1>
<p class="note" data-leaderboard="none">Results not available: this build has no <code>data/leaderboard.json</code>
(<code>tools/leaderboard.py</code> writes it). The verdicts are in
<a href="{GH}/benchmarks/tree/main/verdicts">swarm-routing/benchmarks</a>.</p></div></section>
""", "", path="leaderboard/")
    src = f'https://github.com/{E(lb["repo"])}'
    proj = {p["id"].replace("-", "").lower(): p for p in data["projects"] if p["kind"] == "protocol"}

    def delta(m) -> str:
        return (f'<td class="img-n"><strong>{m["delta"]:+.2f}</strong>'
                f'<span class="img-sub">{m["ci95_lo"]:+.2f} to {m["ci95_hi"]:+.2f}</span></td>')

    def row(r) -> str:
        run, p = lb["runs"][r["run"]], proj.get(r["protocol"].replace("-", "").lower())
        name = f'<a href="{root}{PROJECTS}/{E(p["id"])}/">{E(p["name"])}</a>' if p else E(r["protocol"].upper())
        repo = next((m["repo"] for m in run["modules"] if m["commit"] == r["protocol_commit"]), None)
        code = (f'commit <a href="https://github.com/{E(repo)}/commit/{E(r["protocol_commit"])}"><code>{E(r["protocol_commit"][:7])}</code></a>'
                if repo else "ns-3's own model")
        label = f'<span class="img-sub">{E(r["label"])}</span>' if r["label"] else ""
        cls, words = VERDICT[r["verdict"]]
        img = run["campaign_image"]["digest"]
        return (f'<tr id="{E(r["family"])}-{E(r["reference"])}-{E(r["protocol"])}"><th scope="row">{name}{label}</th>'
                f'{"".join(delta(r["metrics"][m]) for m in ("pdr", "delay99", "nrl"))}'
                f'<td><span class="chip {cls}">{E(words)}</span><span class="img-sub"><code>{E(r["verdict"])}</code></span></td>'
                f'<td><a href="{src}/blob/{E(lb["commit"])}/runs/{E(r["run"])}/manifest.json">{E(r["run"])}</a>'
                f'<span class="img-sub">{code} · ns-3 {E(r["ns3_version"])} · {E(plural(r["n"], "paired seed"))} · '
                f'image <code title="{E(img)}">{E(img[:19])}…</code></span></td></tr>')

    out = []
    params = {r["family"]: lb["runs"][r["run"]]["scenarios"][r["family"]] for r in lb["rows"]}
    for fam, ref in sorted({(r["family"], r["reference"]) for r in lb["rows"]},
                           key=lambda k: (family_order(k[0], params[k[0]]), k[1])):
        rows = sorted((r for r in lb["rows"] if (r["family"], r["reference"]) == (fam, ref)),
                      key=lambda r: (list(VERDICT).index(r["verdict"]), r["protocol"]))
        ref_name = REFERENCE.get(ref, ref.upper())
        cap = f"{fam}: each protocol minus {ref_name}"
        words = family_words(fam, params[fam])
        what = f' <span class="region-k">{E(words)}</span>' if words else ""
        out.append(f"""<section class="img-pkg" aria-labelledby="{E(fam)}-{E(ref)}"><h2 id="{E(fam)}-{E(ref)}"><span translate="no">{E(fam)}</span>{what}</h2>
<div class="table-scroll" tabindex="0" role="group" aria-label="{E(cap)}"><table class="tree lb-t"><caption class="sr">{E(cap)}</caption>
<thead><tr><th scope="col">Protocol</th><th scope="col">Delivery, points<span class="img-sub">higher is better</span></th>
<th scope="col">99th-percentile delay, ms<span class="img-sub">lower is better</span></th>
<th scope="col">Routing load<span class="img-sub">lower is better</span></th>
<th scope="col">Against {E(ref_name)}</th><th scope="col">Run</th></tr></thead>
<tbody>{"".join(row(r) for r in rows)}</tbody></table></div></section>""")
    none = "" if out else '<p class="intro">No released run yet.</p>'
    # RFC 3561 6.11 step 1 against SendRerrWhenBreaksLinkToNextHop and InvalidateRoutesWithDst in ns-3.48 and 3.49
    aodv = (f"""
<li>The reference is <strong>ns-3's own AODV model</strong>, not AODV as specified: when a link breaks, it does not raise the lost
destinations' sequence numbers, as step 1 of <a href="https://www.rfc-editor.org/rfc/rfc3561#section-6.11">RFC 3561, section 6.11</a>
asks (<a href="{GH}/sim-tools/issues/577">sim-tools#577</a>). The effect is not measured on these runs. Defects found in recorded runs are listed under
<a href="{src}/blob/{E(lb["commit"])}/README.md#known-issues">Known issues</a>.</li>"""
            if any(r["reference"] == "aodv" for r in lb["rows"]) else "")
    # benchmarks suites/attack-grid.toml, "Reading it"
    attack = ("""
<li>In a scenario with nodes that drop data, a row still compares the protocol with the reference under the same attack. It is
not what the attack cost the protocol, and does not rank protocols by how well they resist it.</li>"""
              if any(family_order(f, p)[0] for f, p in params.items()) else "")
    ran = {r["protocol"].replace("-", "").lower() for r in lb["rows"]}
    absent = [p for k, p in proj.items() if k not in ran]
    missing = (f"""<section aria-labelledby="lb-none"><h2 id="lb-none">No result yet</h2>
<p class="intro">{", ".join(f'<a href="{root}{PROJECTS}/{E(p["id"])}/">{E(p["name"])}</a>' for p in absent)}: no recorded run
compares {"it" if len(absent) == 1 else "them"} with the reference.</p></section>""" if absent else "")
    body = f"""
{crumbs}
<section class="hero" aria-labelledby="lb-t"><div><p class="eyebrow">swarm-routing · {plural(len(lb["runs"]), "recorded run")}</p>
<h1 id="lb-t">Leaderboard</h1>
<p class="lede">How each protocol does against the same reference protocol, on the same seeds. Every number is the protocol
minus the reference, averaged over the paired seeds, with its 95% interval below it.</p>
<p class="note" data-leaderboard="{E(lb["commit"])}">Copied by <code>tools/leaderboard.py</code> from the verdicts of
<a href="{src}/tree/{E(lb["commit"])}/verdicts">swarm-routing/benchmarks at <code>{E(lb["commit"][:7])}</code></a>, never typed.
Each run links its manifest: the image, the commits, the scenario, the seeds and the commands that rebuild it.</p>
<p class="cta"><a class="button" href="{root}results/">Explore every seed</a></p></div></section>
<section aria-labelledby="lb-how"><h2 id="lb-how">How to read it</h2>
<ul><li>A row is paired with the reference <strong>inside its own run</strong>. Two rows from different runs come from
different builds, and sometimes different ns-3 releases, so the difference between them is not a measured result. Rows are listed by
verdict, then by name.</li>{aodv}
<li>Delay counts <strong>delivered packets only</strong>: a protocol that loses many more packets can show a lower delay.</li>
<li>Routing load is routing packets sent per data packet delivered.</li>
<li>The verdict is the org's reader's, not a person's. A measure counts when its interval excludes zero: “better” means
every measure that counts is better, “mixed” that some are better and some worse.</li>{attack}</ul></section>
{"".join(out)}{none}{missing}
"""
    return page(title, desc, root, body, "", path="leaderboard/")


# -- /images/: the org's container images, from data/images.json (tools/images_data.py) --
def load_images(path: str = IMAGES) -> dict | None:
    """data/images.json, or None when it is missing or unreadable (the page says so; the build goes on)."""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        if not isinstance(d.get("packages"), list) or not re.match(r"^\d{4}-\d\d-\d\d$", str(d.get("asOf"))):
            raise ValueError("no packages or no asOf date")
        for k, t in (("registry", str), ("org", str), ("notListed", list)):
            if not isinstance(d.get(k), t):
                raise ValueError(f"no {k}")
        for p in d["packages"]:
            for k, t in IMAGE_PACKAGE.items():
                if k not in p or not isinstance(p[k], t):  # a nullable field must still be there
                    raise ValueError(f"package {p.get('name')!r}: {k} missing or not {t}")
            if len(p["guide"]) != 2 or not p["images"]:
                raise ValueError(f"package {p['name']!r}: no guide link or no image")
            for r in p["images"]:
                for k, t in IMAGE_ROW.items():
                    if k not in r or not isinstance(r[k], t):
                        raise ValueError(f"package {p['name']!r}: an image's {k} missing or not {t}")
        return d
    except (OSError, ValueError, AttributeError, TypeError) as e:
        print(f"render_hub.py: no image data ({path}: {e}); /images/ says it is not available", file=sys.stderr)
        return None


# What images_page reads, and its type (None allowed where it says so).
IMAGE_PACKAGE = {"name": str, "repo": str, "versions": str, "guide": list, "package": str, "images": list,
                 "about": (str, type(None)), "current": (str, type(None))}
IMAGE_ROW = {"digest": str, "tags": list, "rolling": list, "pin": (str, type(None)), "olderPins": int,
             "version": (str, type(None)), "profile": (str, type(None)), "base": (str, type(None)),
             "created": (str, type(None)), "size": int}


# How a package's versions read: the release the pipeline supports and the
# rest (sim-containers golden rule 16), a repository's releases, or builds.
VERSION_WORDS = {"ns-3": ("ns-3 ", "supported release", "on demand: history, never rebuilt by the pipelines"),
                 "release": ("", "current release", "earlier release"),
                 "build": ("", "latest build", "earlier build")}


def size_mb(n) -> str:
    return f"{n / 1e9:.2f} GB" if n >= 1e9 else f"{round(n / 1e6)} MB"


def images_page(img, data) -> str:
    root = "../"
    by_repo = {p["repo"].split("/", 1)[1]: p for p in data["projects"]}
    if not img:
        body = f"""
{crumb(root, [("Images", None)])}
<section class="hero" aria-labelledby="im-t"><div><p class="eyebrow">swarm-routing · container images</p>
<h1 id="im-t">Images</h1>
<p class="lede">The organisation's container images on GitHub's registry, with their tags.</p>
<p class="note" data-images="none">Image data not available: this build has no <code>data/images.json</code>
(<code>tools/images_data.py</code> writes it from the registry). The packages are listed on
<a href="https://github.com/orgs/swarm-routing/packages">GitHub</a>.</p></div></section>
"""
        return page("Images — Colony Arena", "The swarm-routing container images and their tags.", root, body, "images", path="images/")
    pkgs = img["packages"]
    tag_of = {r["digest"]: (p["name"], (r["tags"] or r["rolling"] or [""])[0]) for p in pkgs for r in p["images"]}
    n = sum(len(p["images"]) for p in pkgs)
    when = f'<time datetime="{E(img["asOf"])}">{E(img["asOf"])}</time>'

    def row(p, r) -> str:
        ref = f'{img["registry"]}/{img["org"]}/{p["name"]}'
        tags = " ".join(f"<code>{E(t)}</code>" for t in r["tags"])
        roll = " ".join(f'<span class="chip st-live img-roll"><code>{E(t)}</code></span>' for t in r["rolling"])
        extra = []
        if r["pin"]:
            extra.append(f'pin <code>{E(r["pin"])}</code>')
        if r["olderPins"]:
            extra.append(f'{plural(r["olderPins"], "earlier build")} pinned')
        if r.get("from"):
            src = tag_of.get(r["from"])
            extra.append(f'on <a href="#{E(src[0])}">{E(src[0])}</a> <code>{E(src[1])}</code>' if src
                         else f'on ns3-dev <code>{E(r["from"][:19])}</code>')
        if r.get("title"):
            extra.insert(0, f'<span translate="no" lang="en">{E(r["title"])}</span>')
        sub = f'<span class="img-sub">{" · ".join(extra)}</span>' if extra else ""
        d = r["digest"]
        return (f'<tr><th scope="row"><span class="img-tags">{tags}{" " if tags and roll else ""}{roll}</span>{sub}</th>'
                f'<td><span translate="no">{E(r["profile"] or "—")}</span></td><td><span translate="no">{E(r["base"] or "—")}</span></td>'
                f'<td><code title="{E(d)}">{E(d[:19])}…</code> {copy_button(f"{ref}@{d}", "Copy digest")}</td>'
                f'<td>{E(r["created"] or "—")}</td><td class="img-n">{E(size_mb(r["size"]))}</td></tr>')

    def table(p, rows, cap) -> str:
        return (f'<div class="table-scroll" tabindex="0" role="group" aria-label="{E(cap)}"><table class="tree img-t"><caption class="sr">{E(cap)}</caption>'
                f'<thead><tr><th scope="col">Tags</th><th scope="col">Profile</th><th scope="col">Base</th>'
                f'<th scope="col">Digest</th><th scope="col">Created</th><th scope="col">Size</th></tr></thead>'
                f'<tbody>{"".join(row(p, r) for r in rows)}</tbody></table></div>')

    out = []
    for p in pkgs:
        pre, now_w, old_w = VERSION_WORDS.get(p["versions"], VERSION_WORDS["build"])
        groups: dict = {}
        for r in p["images"]:
            groups.setdefault(r["version"], []).append(r)
        ref = f'{img["registry"]}/{img["org"]}/{p["name"]}'
        # the tag that moves with each build: latest, else the first latest-<profile>, else the first image's
        rolling = [t for r in p["images"] for t in r["rolling"]]
        tag = "latest" if "latest" in rolling else (rolling or p["images"][0]["tags"])[0]
        pull = f'docker pull {ref}:{tag}'
        proj = by_repo.get(p["repo"])
        links = [(f'{GH}/{p["repo"]}', f'Source: {p["repo"]}'), (p["guide"][1], p["guide"][0]),
                 (p["package"], "Package on GitHub")]
        if proj:
            links.append((f'{root}{PROJECTS}/{proj["id"]}/', f'Project page: {proj["name"]}'))
        secs = []
        for v, rows in groups.items():
            name = f"{pre}{v}" if v else "Builds"
            cur = v == p["current"]
            words = now_w if cur else old_w
            cap = f"{p['name']}: {name}, {words}"
            head = (f'<span>{E(name)}</span> <span class="chip {"st-live" if cur else "st-lock"}">{E(words)}</span>'
                    f' <span class="note">{plural(len(rows), "image")}</span>')
            if cur or len(groups) == 1:
                secs.append(f'<h3>{head}</h3>{table(p, rows, cap)}')
            else:
                secs.append(f'<details class="img-old"><summary>{head}</summary>{table(p, rows, cap)}</details>')
        about = (f'<p class="intro"><span translate="no" lang="en">{E(p["about"])}</span>'
                 f'{" <span class=note>(from its README)</span>" if p.get("aboutFrom") == "readme" else ""}</p>'
                 if p.get("about") else "")
        out.append(f"""<section class="img-pkg" id="{E(p['name'])}" aria-labelledby="{E(p['name'])}-t">
<h2 id="{E(p['name'])}-t">{E(p['name'])} <span class="region-k" translate="no">{E(ref)}</span></h2>
{about}<div class="cite-acts img-pull"><code>{E(pull)}</code> {copy_button(pull, "Copy pull command")}</div>
<nav class="onpage" aria-label="{E(p['name'])} links">{"".join(f'<a href="{E(h)}">{E(t)}</a>' for h, t in links)}</nav>
{"".join(secs)}</section>""")
    skipped = "".join(f'<li><code>{E(x["name"])}</code>: {E(x["why"])}</li>' for x in img.get("notListed", []))
    jump = "".join(f'<a href="#{E(p["name"])}">{E(p["name"])}</a>' for p in pkgs)
    body = f"""
{crumb(root, [("Images", None)])}
<section class="hero" aria-labelledby="im-t"><div><p class="eyebrow">swarm-routing · {plural(n, "image")} in {plural(len(pkgs), "package")}</p>
<h1 id="im-t">Images</h1>
<p class="lede">Every container image the organisation publishes on GitHub's registry, with its tags. They are public:
<code>docker pull</code> needs no login. Rolling tags (<code>latest</code>, <code>latest-*</code>) move with each build; a
published number pins the immutable <code>-&lt;sha7&gt;</code> tag or the digest.</p>
<p class="note" data-images="{E(img['asOf'])}">Read from the registry as it stood on {when} by <code>tools/images_data.py</code>
(tags, digests, image labels), refreshed daily; never typed. Sizes are the compressed layers of the linux/amd64 image.</p></div></section>
<nav class="onpage" aria-label="Packages">{jump}</nav>
{"".join(out)}
<section aria-labelledby="im-skip"><h2 id="im-skip">Not listed</h2>
<p class="intro">Public packages that are not images to pull by hand: candidates, caches, per-commit campaign images, and
frozen predecessors that stay pullable for old pins.</p><ul class="sources">{skipped}</ul></section>
"""
    return page("Images — Colony Arena", "The swarm-routing container images, their tags, digests and sizes.",
                root, body, "images", path="images/")


def self_test() -> None:
    data = {"repos":[{"repo": "X", "visibility": "public"}, {"repo": "P", "visibility": "private"}]}
    good = """% header
@software{AHN, author = {Joppi, Daniel}, title = {Tool & co}, year = {2026}, version = {v1},
  doi = {10.5281/zenodo.1}, keywords = {tool}}
@incollection{DDG04, author = {Di Caro, Gianni and Ducatelle, Frederick}, title = {A <b>paper</b>},
  booktitle = {PPSN}, year = {2004}, pages = {461--470}, doi = {https://doi.org/10.1007/x_47},
  keywords = {implemented, compared}}
@phdthesis{W07, author = {Wang, Jianping}, title = {T}, school = {U}, year = {2007},
  url = {https://example.org/t.pdf}, keywords = {background}}
"""
    seen = []

    def fake(text):
        return lambda repo, ref: seen.append((repo, ref)) or text
    p = {"id": "X", "repo": "swarm-routing/X"}
    out = project_refs(p, {}, data, fake(good))
    assert seen == [("swarm-routing/X", "main")], seen
    for want in ('id="refs-t"', "<h3>Implemented</h3>", "<h3>Software it builds on</h3>", "<h3>Background</h3>",
                 'href="https://doi.org/10.1007/x_47"', 'href="https://doi.org/10.5281/zenodo.1"',
                 'href="https://example.org/t.pdf"', "<cite>A &lt;b&gt;paper&lt;/b&gt;</cite>", "Tool &amp; co"):
        assert want in out, (want, out)
    assert out.index("Implemented") < out.index("Software it builds on") < out.index("Background"), out
    assert "Compared against" not in out, out  # one role per entry: implemented wins
    pin = {"X": {"repo": "swarm-routing/X", "commit": "a" * 40}}
    seen.clear()
    assert "aaaaaaaaaaaa" in project_refs(p, pin, data, fake(good)) and seen[0][1] == "a" * 40, seen
    out = project_refs(p, {}, data, fake(good + "@misc{N, title = {No link}}\n@misc{H, title = {Plain}, url = {http://e.org/}}\n"
                                       "@misc{U, title = {Hostless}, url = {https://}}\n"
                                       "@misc{V, title = {Bracket}, url = {https://[bad}}\n"
                                       "@misc{W, title = {Spaced}, url = {https://bad host/path}}\n"
                                       "@misc{Y, title = {Dotted}, url = {https://example..org/p}}\n"))
    assert "No link" not in out and "Plain" not in out and "Hostless" not in out and "Bracket" not in out and "Spaced" not in out and "Dotted" not in out and "A &lt;b&gt;" in out, out
    for empty in ("", "% header alone\n", "@misc{broken, title = {x}", "@misc{N, title = {No link}}"):
        assert project_refs(p, {}, data, fake(empty)) == "", empty
    for repo in ("swarm-routing/P", "swarm-routing/unknown"):
        try:
            project_refs({"id": "P", "repo": repo}, {}, data, fake(good))
        except SystemExit:
            continue
        raise AssertionError(f"fetched the references of {repo}")
    class Truncated:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            raise http.client.IncompleteRead(b"@", 9)
    real, urllib.request.urlopen = urllib.request.urlopen, lambda *a, **k: Truncated()
    try:
        assert fetch_bib("swarm-routing/X", "main") == ""  # a cut-off response: no section, no crash
    finally:
        urllib.request.urlopen = real
    # the site-wide sink: one work per link, with every project that cites it
    sink: dict = {}
    project_refs(p, {}, data, fake(good), sink)
    project_refs({"id": "X2", "repo": "swarm-routing/X", "name": "Second"}, {}, data, fake(good), sink)
    project_refs({"id": "X3", "repo": "swarm-routing/X", "name": "Third"}, {}, data,
                 fake("@misc{D, title = {Same work}, doi = {10.1007/X_47}}\n"), sink)
    assert len(sink) == 3 and sink["https://doi.org/10.1007/x_47"]["by"] == [("X", "X"), ("X2", "Second"), ("X3", "Third")], sink
    refs = references_page(sink)
    assert refs.count('class="doi"') == 3 and 'href="../projects/X2/#references"' in refs, refs
    assert "DOI 10.1007/x_47" in out and ">example.org</a>" in out and 'data-copy="@incollection{DDG04,' in out, out
    # the cite block: every field from CITATION.cff, nothing from its nested blocks
    cff = """# a comment
cff-version: 1.2.0
title: "Tool <X> for NS-3"
abstract: >-
  title: not this
  doi: 10.1/not-this
type: software
authors:
  - family-names: Joppi
    given-names: Daniel Henrique
    orcid: "https://orcid.org/0000-0000-0000-0001"
  - name: "The Team"
version: 2.6.1   # a trailing comment
date-released: "2026-10-29"
license:
  - GPL-2.0-only
  - MIT
repository-code: "https://github.com/swarm-routing/X"
doi: "10.5281/zenodo.123"
identifiers:
  - type: doi
    value: "10.5281/zenodo.999"
references:
  - type: book
    title: "A cited book"
    authors:
      - family-names: "Other"
    doi: "10.1007/other"
"""
    got = parse_cff(cff)
    assert got["title"] == "Tool <X> for NS-3" and got["version"] == "2.6.1" and got["doi"] == "10.5281/zenodo.123", got
    assert got["authors"] == [{"family-names": "Joppi", "given-names": "Daniel Henrique",
                               "orcid": "https://orcid.org/0000-0000-0000-0001"}, {"name": "The Team"}], got
    assert got["license"] == ["GPL-2.0-only", "MIT"], got
    seen.clear()

    def zenodo(*hits):
        return [{"doi": d, "conceptdoi": c, "metadata": {"version": v}} for d, c, v in hits]

    def cite(pins, text, records=(), q=p):
        return project_cite(q, *read_cff(q, pins, data, fake(text)), records)
    out = cite(pin, cff)
    assert seen == [("swarm-routing/X", "a" * 40)], seen
    for want in ('id="cite-t"', "Joppi, Daniel Henrique; The Team (2026). Tool &lt;X&gt; for NS-3 (version 2.6.1) "
                 "[Computer software]. https://doi.org/10.5281/zenodo.123", "@software{x,", "author  = {Joppi, Daniel Henrique and {The Team}}",
                 'href="https://doi.org/10.5281/zenodo.123"', 'href="https://orcid.org/0000-0000-0000-0001"',
                 "2.6.1 · released 2026-10-29", "GPL-2.0-only, MIT", "/blob/" + "a" * 40 + "/CITATION.cff"):
        assert want in out, (want, out)
    for absent in ("zenodo.999", "10.1007/other", "not-this", "A cited book", "Other"):
        assert absent not in out, (absent, out)
    # the version's own DOI: Zenodo's record of that work and that version, or none
    assert versioned(got) == ("10.5281/zenodo.123", "2.6.1") and "<dt>DOI</dt>" in out and "DOI of version" not in out, out
    mine, other = ("10.5281/zenodo.130", "10.5281/zenodo.123", "v2.6.1"), ("10.5281/zenodo.131", "10.5281/zenodo.123", "v2.6.10")
    out = cite(pin, cff, zenodo(other, ("10.5281/zenodo.132", "10.5281/zenodo.9", "v2.6.1"), mine))
    assert ('<dt>DOI, all versions</dt><dd><a class="doi" href="https://doi.org/10.5281/zenodo.123">' in out
            and '<dt>DOI of version 2.6.1</dt><dd><a class="doi" href="https://doi.org/10.5281/zenodo.130">' in out
            and "zenodo.131" not in out and "zenodo.132" not in out), out
    assert "DOI of version" not in cite(pin, cff, zenodo(other, ('10.5281/"><script>', "10.5281/zenodo.123", "2.6.1")))
    assert "zenodo.130" in cite(pin, cff.replace("10.5281/zenodo.123", "10.5281/ZENODO.123"), zenodo(mine))
    opened, clock = urllib.request.urlopen, (time.monotonic, time.sleep)
    record = zenodo(mine)[0]
    now, asked, pauses = [0.0], [], []

    def answers(*steps):
        """Zenodo's next answers, on a clock of its own: (seconds it takes, the
        body or the HTTP error's code); the last one repeats."""
        now[0], steps = 0.0, list(steps)
        asked.clear()
        pauses.clear()

        def ask(url, timeout):
            takes, what = steps.pop(0) if len(steps) > 1 else steps[0]
            asked.append((url, timeout))
            now[0] += min(takes, timeout)
            if takes >= timeout:
                raise TimeoutError("slow")
            if isinstance(what, int):
                raise urllib.error.HTTPError(url, what, "refused", None, None)
            return io.BytesIO(what if isinstance(what, bytes) else json.dumps({"hits": {"hits": what}}).encode())
        urllib.request.urlopen = ask
        return fetch_versions([got, {}, got])
    try:
        # a body that does not end is given up at the deadline, not read to its end
        ended = threading.Event()

        class Trickle(io.BytesIO):
            def read(self, *a):
                ended.wait(5)
                return super().read(*a)
        urllib.request.urlopen = lambda *_a, **_k: Trickle(b"{}")
        try:
            json_within("u", 0.1)
            raise AssertionError("read past its deadline")
        except TimeoutError:
            assert not ended.is_set()
        ended.set()
        time.monotonic, time.sleep = lambda: now[0], lambda s: pauses.append(s) or now.__setitem__(0, now[0] + s)
        assert answers((1, [record])) == [record] and len(asked) == 1 and asked[0][0].count("conceptdoi") == 1, asked
        assert "DOI of version 2.6.1" in cite(pin, cff, answers((1, [None, {**record, "metadata": None}, record])))
        assert answers((40, b""), (1, b"slow"), (1, [record])) == [record] and len(asked) == 3  # a later try counts
        # no answer: no DOI, and never more than the limit, pauses included
        for steps, tries, paused in ((((1, None),), [30] * 4, []), (((1, 404),), [30], []), (((40, b""),), [30] * 4, []),
                                     (((1, 503),), [30] * 4, [5, 10, 20, 0]), (((29, 429),), [30] * 3, [5, 10, 18])):
            assert answers(*steps) == [], steps
            assert [t for _, t in asked] == tries and pauses == paused and now[0] <= ZENODO_SECONDS, (steps, asked, pauses, now)
        works = [{"doi": f"10.5281/zenodo.{i}", "version": "1.0"} for i in range(30)]
        assert answers((1, [])) == [] and fetch_versions(works) == [] and [u.count("conceptdoi") for u, _ in asked] == [1, 25, 5]
        asked.clear()
        assert fetch_versions([{}, {"doi": "10.5281/zenodo.1"}, {"doi": "10.5281/zenodo.1", "version": '1" OR *'}]) == [] and not asked
    finally:
        urllib.request.urlopen, (time.monotonic, time.sleep) = opened, clock
    # the same citation for a reference manager, in the page's <head>
    tags = citation_meta(read_cff(p, pin, data, fake(cff))[1])
    assert tags == ('<meta name="citation_title" content="Tool &lt;X&gt; for NS-3">\n<meta name="citation_author" content="Joppi, Daniel Henrique">\n'
                    '<meta name="citation_author" content="The Team">\n<meta name="citation_publication_date" content="2026/10/29">\n'
                    '<meta name="citation_doi" content="10.5281/zenodo.123">\n'), tags
    assert citation_meta({}) == "" and tags in page("T", "d", "../", "", path="x/", meta=tags)
    folded = parse_cff('title: >-\n  A folded\n  title\nabstract: |\n  line one\n  line two\ndoi: "10.5281/zenodo.7"  # the concept DOI\n'
                       "version: '1.0' # quoted\nauthors:\n  - name: N\n")
    assert folded["title"] == "A folded title" and folded["abstract"] == "line one\nline two", folded
    assert folded["doi"] == "10.5281/zenodo.7" and folded["version"] == "1.0" and folded["authors"] == [{"name": "N"}], folded
    assert 'href="https://doi.org/10.5281/zenodo.7"' in cite(
        {}, 'title: >-\n  A folded\n  title\nauthors:\n  - name: N\ndoi: "10.5281/zenodo.7"  # the concept DOI\n')
    unreleased = cite({}, 'title: T\nauthors:\n  - name: N\ndoi: "javascript:alert(1)"\n')
    assert "None: its CITATION.cff gives no DOI" in unreleased and "https://github.com/swarm-routing/X" in unreleased and "javascript" not in unreleased, unreleased
    given = read_cff(p, {}, data, fake("title: T\nauthors:\n  - orcid: https://orcid.org/0\n  - given-names: G\n"))[1]
    assert given["authors"] == [{"given-names": "G"}] and 'citation_author" content="G"' in citation_meta(given), given
    for empty in ("", "title: T\n", "authors:\n  - name: N\n", "title: T\nauthors:\n  - orcid: https://orcid.org/0\n", ": : :\n- x\n"):
        assert cite({}, empty) == "", empty
    try:
        cite({}, cff, q={"id": "P", "repo": "swarm-routing/P"})
    except SystemExit:
        pass
    else:
        raise AssertionError("fetched the citation of a private repository")
    # one top bar: this renderer and shell/inject.py (run, not imported: it is
    # GPL-2.0-only) fill the same template, so a hub page's bar is the game's
    # without AntHocNet's row, the current place and the paths apart
    def norm(bar: str, hub: str, ahn: str) -> str:
        bar = re.sub(r' aria-current="(?:page|true)"', "", bar)
        bar = re.sub(r'[ \t]*<div class="ahn-row ahn-row2">.*?</div>\n(?=\s*</header>)', "", bar, flags=re.DOTALL)
        return re.sub(r'((?:href|action|data-root)=")(' + re.escape(ahn) + "|" + re.escape(hub) + r')(?=[\w"#])',
                      lambda m: m.group(1) + ("@ahn/" if m.group(2) == ahn else "@hub/"), bar)
    theirs = subprocess.run([sys.executable, os.path.join(SHELL, "inject.py"), "bar", "./", "lab"],
                            check=True, capture_output=True, text=True).stdout.strip()
    for root, active in (("", ""), ("../", "projects"), ("../../", "projects"), ("../", "refs"), ("../", "images"), ("../", "run")):
        mine = topbar(root, active)
        assert "{" not in mine and "AHN-" not in mine and "ahn-row2" not in mine, mine
        assert norm(mine, root or "./", root + "AntHocNet/") == norm(theirs, "/", "./"), (root, mine, theirs)
        assert mine.count("aria-current") == (1 if active else 0), mine
        assert not active or f'data-top="{active}" href="{root}' in mine and re.search(
            rf'data-top="{active}"[^>]*aria-current="page"', mine), mine
    assert "ahn-row2" in theirs and 'data-place="lab"' in theirs, theirs
    out = page("T", "d", "../", "<p>x</p>", "refs")
    assert out.index("arena/tokens.css") < out.index("arena/shell.css") < out.index("arena/arena.css") < out.index("arena/theme.js") < out.index("</head>"), out
    trail = crumb("../../", [("Projects", "../"), ("A & B", None)], "<a>pair</a>")
    assert ('<li><a href="../../">Colony Arena</a></li><li><a href="../">Projects</a></li>'
            '<li><span aria-current="page">A &amp; B</span></li>') in trail and trail.endswith("<a>pair</a></div>"), trail
    stub = redirect("../../projects/X/", "X & co")
    assert 'content="0; url=../../projects/X/"' in stub and 'rel="canonical" href="../../projects/X/"' in stub and "X &amp; co" in stub, stub
    # The renamed repositories' old pages (2026-11-22) still answer: /projects/<was>/ and /arena/<was>/ move to the new page.
    with open(os.path.join(HUB, "projects.json"), encoding="utf-8") as f:
        real = json.load(f)
    for p in real["projects"]:
        p.setdefault("name", p["id"])
    old = {rel: to for rel, to, _ in moved(real)}
    for was, now in (("ns3-swarm-core", "swarm-adapter-ns3"), ("ns3-tools", "sim-tools"), ("ns3-containers", "sim-containers")):
        assert old[f"{PROJECTS}/{was}"] == old[f"arena/{was}"] == f"../../{PROJECTS}/{now}/", (was, old)
    assert all(old[f"arena/{p['id']}"] == f"../../{PROJECTS}/{p['id']}/" for p in real["projects"]), old
    assert not {f"{PROJECTS}/{p['id']}" for p in real["projects"]} & set(old), "a redirect over a live page"
    for bad in ("ARA", "../x", "..", "."):  # a current id, or a path (".." would overwrite the hub), is not an old id
        try:
            moved({"projects": [{"id": "ARA", "name": "ARA"}, {"id": "B", "name": "B", "was": [bad]}]})
        except SystemExit:
            continue
        raise AssertionError(f"moved() let was={bad!r} through")
    # The 404 page (#32): a name a reader may type goes to the project's page; every link is root-absolute.
    nf = {"projects": [{"id": "ARA", "repo": "swarm-routing/ARA"}, {"id": "org-commons", "repo": "swarm-routing/.github"},
                       {"id": "sim-tools", "repo": "swarm-routing/sim-tools", "was": ["ns3-tools"]}]}
    names = not_found_names(nf)
    assert names["projects"] == {".github": "org-commons", "ara": "ARA", "ns3-tools": "sim-tools",
                                 "org-commons": "org-commons", "sim-tools": "sim-tools"}, names
    lost = not_found(nf)
    for want in ('<meta name="robots" content="noindex">', 'id="nf-hint" hidden', '"ara":"ARA"', 'href="/projects/"',
                 f'href="/arena/{asset("tokens.css")}"', 'class="ahn-brand" href="/"', 'data-top="play" href="/AntHocNet/"',
                 'href="/arena/icon.svg"'):
        assert want in lost, want
    assert 'rel="canonical"' not in lost and "og:" not in lost, lost  # no address of its own
    relative = re.findall(r'(?:href|src)="(?!/|https://|#)[^"]*"', lost)
    assert not relative, relative
    # The head of a page with an address (#29): canonical, Open Graph, Twitter, the icons, theme-color, JSON-LD.
    head = seo("T & co", 'a "d"', "../", "pipeline/", {"@type": "TechArticle", "headline": "</script><b>"})
    for want in ('<link rel="canonical" href="https://swarm-routing.github.io/pipeline/">', 'property="og:title" content="T &amp; co"',
                 'property="og:description" content="a &quot;d&quot;"', 'property="og:url" content="https://swarm-routing.github.io/pipeline/"',
                 'property="og:image" content="https://swarm-routing.github.io/arena/og.png"', 'name="twitter:card" content="summary_large_image"',
                 'href="../arena/icon.svg"', 'href="../arena/icon-32.png"', f'content="{token("bg")}"', f'content="{token("bg", night=True)}"'):
        assert want in head, (want, head)
    assert token("bg") != token("bg", night=True) and "noindex" not in head
    ld = re.search(r'<script type="application/ld\+json">(.*?)</script>', head).group(1)
    assert "<" not in ld and json.loads(ld) == {"@context": "https://schema.org", "@type": "TechArticle", "headline": "</script><b>",
                                                "url": "https://swarm-routing.github.io/pipeline/"}, ld
    assert icon_svg().count(token("accent")) == 2 and token("accent-soft") in icon_svg()
    png = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 32, 32) + b"rest"
    file = ico(png)
    assert file[:6] == b"\x00\x00\x01\x00\x01\x00" and file[6:8] == b"\x20\x20" and file[22:] == png, file[:22]
    assert struct.unpack("<II", file[14:22]) == (len(png), 22)
    for bad in (b"GIF89a" + png, png[:16] + struct.pack(">II", 512, 512)):
        try:
            ico(bad)
        except SystemExit:
            continue
        raise AssertionError("ico() took a file that is not a PNG of at most 256 px")
    maps = sitemaps(["", "projects/A&B/"], ["AntHocNet/docs/sitemap.xml"], "2026-11-29")
    assert "<loc>https://swarm-routing.github.io/</loc><lastmod>2026-11-29</lastmod>" in maps["sitemap-hub.xml"], maps
    assert "<loc>https://swarm-routing.github.io/projects/A&amp;B/</loc>" in maps["sitemap-hub.xml"]
    assert maps["sitemap.xml"].count("<sitemap>") == 2 and "/AntHocNet/docs/sitemap.xml</loc>" in maps["sitemap.xml"]
    assert maps["robots.txt"].endswith("Sitemap: https://swarm-routing.github.io/sitemap.xml\n")
    assert "lastmod" not in sitemaps([""], [], None)["sitemap-hub.xml"] and sitemaps([""], [], None)["sitemap.xml"].count("<sitemap>") == 1
    self_test_status()
    self_test_diagrams()
    self_test_images()
    test_leaderboard_page()
    test_project_nav()
    print("render_hub.py self-test: ok")


def test_project_nav() -> None:
    """#31: a page's menu holds every project, its links are the map's trails, the previous and next follow the hub's order."""
    g = list(REGIONS)
    ps = [{"id": i, "name": i, "group": n} for i, n in (("sim-tools", g[3]), ("ARA", g[0]), ("AntHocNet", g[0]), ("new", g[-1]))]
    menu, linked, ends = project_nav(ps[2], ps, "../../")
    assert menu.count("<a ") == 4 and menu.count('aria-current="page"') == 1 and '/AntHocNet/" aria-current="page"' in menu, menu
    want = {b if a == "AntHocNet" else a for a, b in TRAILS if "AntHocNet" in (a, b)}
    assert ("sim-tools" in want) == ("projects/sim-tools/" in linked) and "projects/ARA/" not in linked, linked
    assert ("site" in want) == ('<a href="../../">This site</a>' in linked), linked
    assert 'projects/ARA/" rel="prev"' in ends and 'projects/sim-tools/" rel="next"' in ends, ends
    assert 'rel="prev"' not in project_nav(ps[1], ps, "")[2] and 'rel="next"' not in project_nav(ps[3], ps, "")[2]
    assert project_nav(ps[3], ps, "")[1] == "", "no trail, no row"


def test_leaderboard_page() -> None:
    """/leaderboard/ from data/leaderboard.json: every row with its verdict and its run's manifest; no file, no table."""
    import tempfile
    c, d = "c" * 40, "sha256:" + "d" * 64
    ps = {"projects": [{"id": i, "name": i, "kind": "protocol"} for i in ("Ant", "Q-Bee", "New")]}

    def r(proto, pdr, **kw):
        m = {"delta": pdr, "ci95_lo": pdr - 1, "ci95_hi": pdr + 1, "p": None}
        return {"family": "static-mesh", "protocol": proto, "reference": "aodv", "metrics": {k: dict(m) for k in ("pdr", "delay99", "nrl")},
                "n": 20, "verdict": "PAIRED-MIXED", "label": None, "protocol_commit": None, "ns3_version": "3.49", "run": "r1", **kw}
    lb = {"repo": "o/b", "commit": c, "rows": [r("olsr", -3.0), r("ant", 2.5, protocol_commit="e" * 40, label="a <label>"),
                                             r("qbee", 0.0, verdict="PAIRED-NOISE")],
          "runs": {"r1": {"campaign_image": {"digest": d}, "modules": [{"repo": "o/Ant", "commit": "e" * 40}],
                          "scenarios": {"static-mesh": {"nNodes": 50}}}}}
    out = leaderboard_page(lb, ps)
    body = out.split("<tbody>")[1]
    assert body.count('"><th scope="row">') == 3 and '<tr id="static-mesh-aodv-olsr">' in body and body.index("Q-Bee</a>") < body.index("Ant</a>") < body.index("OLSR"), out
    assert "Against ns-3 AODV</th>" in out and "sim-tools/issues/577" in out and f"/blob/{c}/README.md#known-issues" in out, out
    assert "<strong>+2.50</strong>" in out and "+1.50 to +3.50" in out and "a &lt;label&gt;" in out, out
    assert out.count(f'href="https://github.com/o/b/blob/{c}/runs/r1/manifest.json"') == 3 and "ns-3's own model" in out, out
    assert f'href="https://github.com/o/Ant/commit/{"e" * 40}"' in out and "no clear difference" in out and "20 paired seeds" in out, out
    assert f'data-leaderboard="{c}"' in out and '../projects/New/">New</a>: no recorded run' in out, out
    assert "nodes that stand still</span>" in out and "same attack" not in out, out
    assert "No released run yet" in leaderboard_page({**lb, "rows": [], "runs": {}}, ps)
    # scenarios with attackers: after the others, in number order, said in words from the run's own parameters
    fams = {"paper-base-blackhole-10": {"nNodes": 50, "blackhole": ",".join(map(str, range(20, 30)))},
            "paper-base-blackhole-2": {"nNodes": 50, "blackhole": "24,25"},
            "paper-base-grayhole-5": {"nNodes": 50, "grayhole": "23,24,25,26,27,0.5"},
            "paper-base": {"nNodes": 50}, "9-new": {"nNodes": 50}}
    out = leaderboard_page({**lb, "rows": [r("olsr", 0.0, family=f) for f in fams],
                            "runs": {"r1": {**lb["runs"]["r1"], "scenarios": fams}}}, ps)
    assert re.findall(r'<h2 id="([\w-]+)-aodv">', out) == ["9-new", "paper-base", "paper-base-blackhole-2",
                                                          "paper-base-blackhole-10", "paper-base-grayhole-5"], out
    assert "; 2 of 50 nodes drop all the data" in out and "; 5 of 50 nodes drop, at random, 50% of the data" in out, out
    assert out.count("same attack") == 1 and family_words("9-new", fams["9-new"]) == "", out
    assert 'data-leaderboard="none"' in leaderboard_page(None, ps) and "<table" not in leaderboard_page(None, ps)
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "leaderboard.json")
        assert load_leaderboard(path) is None
        for text, want in ((json.dumps(lb), lb), ("{", None), ("[]", None), (json.dumps({**lb, "runs": {}}), None),
                           (json.dumps({k: v for k, v in lb.items() if k != "repo"}), None),
                           *((json.dumps({**{k: v for k, v in lb.items() if k != gone}, "rows": []}), None) for gone in ("repo", "runs")),
                           (json.dumps({**lb, "rows": [], "runs": []}), None),
                           *((json.dumps({**lb, "rows": [r("ant", n)]}), None) for n in (float("nan"), float("inf"), 10**400)),
                           *((json.dumps({**lb, "rows": [r("ant", 1.0, **kw)]}), None) for kw in
                             ({"metrics": {}}, {"verdict": "BEST"}, {"label": 3}, {"family": "not-in-the-run"})),
                           (json.dumps({**lb, "runs": {"r1": {}}}), None)):
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
            assert load_leaderboard(path) == want, text


def self_test_diagrams() -> None:
    """A diagram's own file (#33): well-formed, its title and description, the tokens it uses, day and night."""
    import xml.etree.ElementTree as ET
    d = dg.Diagram("t-x", 640, 200, "A & b", "What <it> shows")
    d.box(1, 2, 30, 40, "Box")
    d.edge([(0, 0), (9, 9)])
    page = "<main>" + d.render() + "<svg viewBox='0 0 1 1'></svg></main>"
    assert '<a href="t-x.svg">Open full size' in page
    nested = dg.sequence("t-n", "t", "d", "", ["A", "B"], [("frame", "x", 1), ("frame", "y", 1), ("msg", 0, 1, "m", "")])
    ends = {int(y) + int(h) for y, h in re.findall(r'y="(\d+)" width="\d+" height="(\d+)" class="d-frame"', nested)}
    assert len(ends) == 1, f"frames that close together end together: {ends}"
    tokens = ":root { /* --d-ink: no; */ --d-ink: day; --d-fill: f; --other: o; } @media (x) { :root { --d-ink: night; } } [y] { --d-ink: night; }"
    files = dg.standalone(page, tokens, ".fig { x: y; }\n.d-t { fill: var(--d-ink); }\n.d-box { fill: var(--d-fill); }\n")
    assert list(files) == ["t-x.svg"]
    root = ET.fromstring(files["t-x.svg"])  # our own text, parsed to show that it is XML
    ns = "{http://www.w3.org/2000/svg}"
    assert root.tag == ns + "svg" and (root.get("width"), root.get("height")) == ("640", "200")
    assert root.find(ns + "title").text == "A & b" and root.find(ns + "desc").text == "What <it> shows"
    css = root.find(ns + "style").text
    assert css.index("--d-ink: day;") < css.index("prefers-color-scheme: dark") < css.index("--d-ink: night;")
    assert "--other" not in css and ".fig" not in css and ".d-t" in css and css.count("night") == 1


def self_test_images() -> None:
    """/images/ from data/images.json: rows, digests, the supported release; no file, no table."""
    import tempfile
    projects = {"projects": [{"repo": "swarm-routing/r", "id": "x", "name": "X & co"}]}
    d1, d2, d3 = ("sha256:" + c * 64 for c in "abc")

    def r(v, tags, rolling, digest, **kw):
        return {"version": v, "tags": tags, "rolling": rolling, "digest": digest, "pin": None, "olderPins": 0,
                "profile": "debug", "base": "ubuntu", "created": "2026-11-23", "size": 736022881, **kw}
    img = {"asOf": "2026-11-24", "registry": "ghcr.io", "org": "swarm-routing", "notListed": [{"name": "c", "why": "a <cache>"}],
           "packages": [
               {"name": "dev", "repo": "r", "versions": "ns-3", "guide": ["Which", "https://g/"], "package": "https://p/",
                "about": "ns-3 <warm>", "aboutFrom": "label", "current": "3.49", "images": [
                    r("3.49", ["3.49-debug"], ["latest", "latest-debug"], d1, pin="3.49-debug-abc1234", olderPins=3),
                    r("3.48", ["3.48-debug"], [], d2)]},
               {"name": "tools", "repo": "other", "versions": "release", "guide": ["G", "https://h/"],
                "package": "https://q/", "about": None, "aboutFrom": None, "current": "v1", "images": [
                    r("v1", ["v1-debug"], ["latest"], d3, **{"from": d1, "size": 1500000000})]}]}
    out = images_page(img, projects)
    assert out.count("<tbody>") == 3 and out.count('<tr><th scope="row">') == 3, out
    assert f'data-copy="ghcr.io/swarm-routing/dev@{d1}"' in out and f'<code title="{d1}">{d1[:19]}…</code>' in out, out
    assert 'data-copy="docker pull ghcr.io/swarm-routing/dev:latest"' in out, out
    img["packages"][0]["images"] = [r("3.49", ["3.49-debug-old"], [], d1), r("3.49", ["3.49-debug"], ["latest-debug"], d2)]
    assert 'data-copy="docker pull ghcr.io/swarm-routing/dev:latest-debug"' in images_page(img, projects), "no latest: a latest-*"
    assert '<span>ns-3 3.49</span> <span class="chip st-live">supported release</span>' in out, out
    assert '<details class="img-old"><summary><span>ns-3 3.48</span> <span class="chip st-lock">on demand' in out, out
    assert "pin <code>3.49-debug-abc1234</code> · 3 earlier builds pinned" in out, out
    assert 'on <a href="#dev">dev</a> <code>3.49-debug</code>' in out and "1.50 GB" in out and "736 MB" in out, out
    assert "ns-3 &lt;warm&gt;" in out and "a &lt;cache&gt;" in out and 'href="../projects/x/">Project page: X &amp; co' in out, out
    assert 'data-top="images" href="../images/" aria-current="page"' in out and 'data-images="2026-11-24"' in out, out
    none = images_page(None, projects)
    assert 'data-images="none"' in none and "<table" not in none, none
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "images.json")
        assert load_images(p) is None
        with open(p, "w", encoding="utf-8") as f:
            json.dump({"asOf": "soon", "packages": []}, f)
        assert load_images(p) is None
        with open(p, "w", encoding="utf-8") as f:
            json.dump(img, f)
        assert load_images(p) == img
        # an incomplete record: the page says the data is not available, the build goes on
        for broken in (("size",), ("tags",), ("digest",), ("pin",), ("created",)):
            bad = json.loads(json.dumps(img))
            del bad["packages"][1]["images"][0][broken[0]]
            with open(p, "w", encoding="utf-8") as f:
                json.dump(bad, f)
            assert load_images(p) is None, broken
        bad = json.loads(json.dumps(img))
        del bad["packages"][1]["about"]  # null is valid, a missing key is not
        with open(p, "w", encoding="utf-8") as f:
            json.dump(bad, f)
        assert load_images(p) is None
        bad = json.loads(json.dumps(img))
        bad["packages"][0]["guide"] = ["only a label"]
        with open(p, "w", encoding="utf-8") as f:
            json.dump(bad, f)
        assert load_images(p) is None


def self_test_status() -> None:
    """The generated fields (#104): the rule, the pages with and without data."""
    import contextlib
    import io
    import tempfile

    def e(n, state="open", done=0, total=0, reason=None, closed=None, title=None):
        return {"number": n, "title": title or f"[epic][x] quest {n}", "url": f"{GH}/R/issues/{n}", "state": state,
                "state_reason": reason, "closed": closed, "total": total, "completed": done}

    def repo(epics=(), tag=None):
        return {"url": f"{GH}/R", "epics": list(epics), "release": {"tag": tag, "url": f"{GH}/R/releases/{tag}"} if tag else None}

    assert [epic_status(x) for x in (e(1), e(2, done=1, total=2), e(3, "closed", reason="completed"),
                                     e(4, "closed", reason="not_planned"))] == ["Planned", "In progress", "Done", "Dropped"]
    assert epic_title("[epic][protocol] ARA as | x") == "ARA as | x" and epic_title("epic: image tests") == "image tests"
    done, drop = e(3, "closed", 2, 2, "completed", "2026-10-01"), e(4, "closed", 0, 1, "not_planned", "2026-10-02")
    cases = [  # (repository, status, text)
        (repo([e(1, done=1, total=3)], "v2.6.1"), "live", "v2.6.1 released, 1 epic in progress"),
        (repo([e(1, done=1, total=3), e(2)], "v0.1.0"), "building", "v0.1.0 released, 1 epic in progress, 1 planned"),
        (repo([e(1, done=1, total=3), e(2, done=2, total=2)]), "building", "no release, 2 epics in progress"),
        (repo([done, drop]), "live", "no release, every epic closed"),
        (repo([drop]), "planned", "no release, every epic closed"),  # nothing was ever done
        (repo([done], "v0.3.0"), "live", "v0.3.0 released, every epic closed"),
        (repo([e(1), done], "v0.1.0"), "building", "v0.1.0 released, 1 epic planned"),
        (repo([], "v0.1.0"), "building", "v0.1.0 released, no epic yet"),
        (repo([e(1), e(2)]), "planned", "no release, 2 epics planned"),
        (repo([]), "planned", "no release, no epic yet"),
        (repo([e(1)], "nightly"), "building", "nightly released, 1 epic planned"),  # a tag that is no version: not 1.0
    ]
    for r, want, text in cases:
        got = repo_status("R", {"repos": {"R": r}})
        assert (got["status"], got["text"]) == (want, text), (got["status"], got["text"], want, text)
        assert got["source"] == f"{GH}/R/issues?q=label%3Aepic", got
    got = repo_status("R", {"repos": {"R": repo([e(1, done=1, total=3), done, drop])}})
    assert (got["done"], got["total"]) == (3, 6), got  # closed sub-issues over all sub-issues, every epic
    for nodata in ({}, {"repos": {}}, {"repos": {"Other": repo()}}):
        got = repo_status("R", nodata)
        assert got["status"] == "unknown" and not got["text"] and not got["epics"], got
    # A record that lacks a field the pages read is no data, never a crash (the build goes on).
    for cut in ({}, [], "x", {"url": f"{GH}/R"}, {"epics": []}, {"url": f"{GH}/R", "epics": [{}]},
                {"url": f"{GH}/R", "epics": [dict(e(1), completed=None)]}, dict(repo(), release={"tag": "v1.0.0"})):
        got = repo_status("R", {"repos": {"R": cut}})
        assert got["status"] == "unknown" and not got["epics"] and got["release"] is None, (cut, got)
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stderr(io.StringIO()):
        assert load_hub(os.path.join(d, "none.json")) == {}
        for bad in ("{", "[]", '{"repos": {}}', '{"asOf": "today", "repos": {}}'):
            with open(os.path.join(d, "bad.json"), "w") as f:
                f.write(bad)
            assert load_hub(os.path.join(d, "bad.json")) == {}, bad

    # The real projects.json holds no status of its own, and renders with data, with none, and with a project missing.
    with open(os.path.join(HUB, "projects.json"), encoding="utf-8") as f:
        raw = f.read()
    for typed in ('"status"', '"statusText"', '"quests"', '"phases"', '"state"'):
        assert typed not in raw, f"projects.json types {typed}: it comes from data/hub.json"
    names = [r["repo"] for r in json.loads(raw)["repos"]]
    full = {"asOf": "2026-11-13", "repos": {n: repo([e(1, done=1, total=4), e(2), done, drop], "v0.1.0") for n in names}}
    full["repos"]["AntHocNet"] = repo([e(7, done=3, total=3, title="[epic] <b>ants</b>")], "v2.6.1")
    full["repos"]["HOPNET"] = repo([e(1), e(2)])
    full["repos"]["benchmarks"] = repo([], "v0.1.0")
    partial = {"asOf": "2026-11-13", "repos": {k: v for k, v in full["repos"].items() if k not in ("ARA", SITE_REPO)}}

    def render(hubdata):
        data = json.loads(raw)
        for p in data["projects"]:
            p.setdefault("name", p["id"])
        apply_status(data, hubdata)
        pages = {"": hub(data, {}), "projects/": projects_index(data)}
        for p in data["projects"]:
            pages[p["id"]] = project_page(p, {}, data, {})
            # #334: a build with the project's class docs links them, once; without them, no link
            api = project_page(p, {}, data, {}, api=True)
            assert api.count(f'href="../../{p["id"]}/api/"') == 1, p["id"]
            if not any(h == f"/{p['id']}/api/" for _, h in p["links"]):
                assert f'href="../../{p["id"]}/api/"' not in pages[p["id"]], p["id"]
            # #437: likewise its docs/
            both = project_page(p, {}, data, {}, api=True, docs=True)
            assert both.count(f'href="../../{p["id"]}/docs/"') == 1 and both.count(f'href="../../{p["id"]}/api/"') == 1, p["id"]
            if not any(h == f"/{p['id']}/docs/" for _, h in p["links"]):
                assert f'href="../../{p["id"]}/docs/"' not in pages[p["id"]], p["id"]
        return pages

    def down(*a, **k):
        raise OSError("unreachable")
    real, urllib.request.urlopen = urllib.request.urlopen, down  # GitHub unreachable: the build still succeeds
    try:
        with contextlib.redirect_stderr(io.StringIO()):
            with_data, without, missing = render(full), render({}), render(partial)
    finally:
        urllib.request.urlopen = real
    stamp = '<time data-asof datetime="2026-11-13">2026-11-13</time>'
    front = with_data[""]
    n_known, per = len(names), 3 + 2 + 0 + 1  # per repository of the default fixture: 1/4 + 0/0 + 2/2 + 0/1
    want_done, want_total = (n_known - 3) * 3 + 3, (n_known - 3) * 7 + 3
    assert per == 6 and f'<p class="xp-v">{want_done}<span>/ {want_total} sub-issues closed</span></p>' in front, front[:3000]
    assert stamp in front and "milestones" not in front
    assert stamp in with_data["projects/"] and "data-asof" not in without["projects/"]
    # HOPNET: its card, its place on both drawings of the map (wide and narrow), its table row; a padlock on each map
    assert front.count('data-status="planned"') == 4 and front.count('class="padlock"') == 2, "HOPNET: card, 2 places, table row"
    assert f'<a href="{GH}/R/issues/1" translate="no" lang="en">ARA#1 quest 1</a>' in front and "#2 quest 2" not in front  # the log: epics in progress only
    # The six regions (#282). Each project's region is the section the org profile files its repository under:
    # a pinned copy of swarm-routing/.github profile/README.md "Ecosystem Architecture" at aae92af (2026-11-22).
    # The profile puts Infra and Others both in layer 4; which of the two is the site's split (REGIONS).
    l4 = "4. Infrastructure and tooling"
    profile = {"swarm-core": "1. Core", **dict.fromkeys(("swarm-adapter-ns3", "swarm-routingd", "swarm-adapter-omnet"), "2. Runtimes and adapters"),
               **dict.fromkeys(("AntHocNet", "ARA", "BeeAdHoc", "Termite", "HOPNET", "POSANT", "BeeSensor", "Q-Swarm"), "3. The Protocols"),
               **dict.fromkeys(("sim-tools", "sim-containers", "benchmarks", "vcpkg-registry", SITE_REPO, "swarm-web-ui",
                                "ns3-upstream-report", ".github"), l4),
               **dict.fromkeys(("skills", "swarm-mcp"), f"{l4} · AI")}
    real_data = json.loads(raw)
    check_groups(real_data)
    assert sorted(profile) == sorted(names), "the pinned profile lists every repository projects.json lists"
    for p in real_data["projects"] + [{"repo": f"swarm-routing/{SITE_REPO}", "group": SITE_GROUP}]:
        assert profile[p["repo"].split("/", 1)[1]] == REGIONS[p["group"]][0], (p["repo"], p["group"])
    for r in real_data["repos"]:  # the repos rows agree with the profile too
        assert profile[r["repo"]].split(" · ")[0][:2] == r["layer"][:2] and profile[r["repo"]].endswith("AI") == (r.get("group") == "AI"), r
    for pid, bad in (("ARA", "Infrastructure"), ("ARA", None), ("ARA", "Core"), ("swarm-mcp", "Infra"), ("sim-tools", "AI")):
        d = json.loads(raw)
        for p in d["projects"]:
            if p["id"] == pid:
                p["group"] = bad
        try:
            check_groups(d)
        except SystemExit:
            continue
        raise AssertionError(f"check_groups let {pid} into {bad!r}")
    # The map: each drawing labels all six regions, and every place sits inside its region's box, none on another.
    assert front.count('class="region"') == 2 * len(REGIONS) and front.count('class="region-t"') == 2 * len(REGIONS)
    ps = [dict(p, id=p["id"]) for p in real_data["projects"]] + [{"id": "site", "group": SITE_GROUP}]
    for layout in ("wide", "narrow"):
        boxes, at, h = region_layout(ps, MAP_COLS[layout], MAP_W[layout], MAP_ROWS[layout])
        assert set(boxes) == set(REGIONS) and len(at) == len(ps), layout
        for p in ps:
            (x, y), (bx, by, bw, bh) = at[p["id"]], boxes[p["group"]]
            assert bx + TAG_W // 2 <= x <= bx + bw - TAG_W // 2 and by + 52 <= y - 30 and y + 40 + TAG_H <= by + bh <= h, (layout, p["id"])
        spots = list(at.values())  # no two places' tags (TAG_W wide, from 40 below the centre) or buildings (to 60 above it) overlap
        assert all(abs(a[0] - b[0]) >= TAG_W or abs(a[1] - b[1]) >= 100 + TAG_H for i, a in enumerate(spots) for b in spots[i + 1:]), layout
    # The org graph: every project has a box in its own region's frame, and no edge runs through a box it does
    # not join. Each region's frame holds its projects' boxes.
    assert set(dg.ORG_NODES) == {p["id"] for p in real_data["projects"]} | {"site"}, set(dg.ORG_NODES) ^ {p["id"] for p in real_data["projects"]}
    group_of = {p["id"]: p["group"] for p in real_data["projects"]} | {"site": SITE_GROUP}
    frames = {n: (x0, x1, dg.ORG_ROWS[r]) for n, x0, x1, r in dg.ORG_REGIONS}
    for k, (x, y, *_) in dg.ORG_NODES.items():
        x0, x1, fy = frames[group_of[k]]
        assert x0 <= x - 75 and x + 75 <= x1 and y == fy, ("org graph: a box outside its region's frame", k)
    boxes_ = {k: v[:2] for k, v in dg.ORG_NODES.items()}
    for a, b, _ in dg.ORG_EDGES:
        pts = dg.org_edge_points(a, b)
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            for s in range(101):
                x, y = x1 + (x2 - x1) * s / 100, y1 + (y2 - y1) * s / 100
                inside = [k for k, (cx, cy) in boxes_.items() if k not in (a, b) and abs(x - cx) < 73 and abs(y - cy) < 24]
                assert not inside, f"org graph: {a} -> {b} crosses {inside}"
    # The ROADMAP's four layers and its Now / Later split; every deferred repository says so in its row.
    deferred = [r["repo"] for r in json.loads(raw)["repos"] if r.get("deferred")]
    assert deferred and front.count('<a href="#roadmap">planned (deferred)</a>') == len(deferred), deferred
    assert 'id="roadmap"' in front and "<h3>Later: planned (deferred)</h3>" in front and front.count("<td>1. Core</td>") == 1
    assert all(f'<td>{layer}</td>' in front for layer in LAYERS)
    ai = [r["repo"] for r in json.loads(raw)["repos"] if r.get("group") == "AI"]  # the AI grouping inside layer 4
    assert ai and front.count(f"<td>{LAYERS[3]} · AI</td>") == len(ai) and "«AI»" in front, ai
    for r in json.loads(raw)["repos"]:  # no AGENTS.md link to a repository that has none yet
        assert (f'{GH}/{r["repo"]}/blob/main/AGENTS.md' in front) == r.get("agents", True), r["repo"]
    assert f'<a href="{GH}/R/issues?q=label%3Aepic">epics</a>' in front  # each repository's status links its issues
    # The package diagram follows the project's own package table, not whether this site builds it.
    solid, dashed = protocol_pkgs("ARA", "ara", False, [["core/", "", "", "present"], ["ns3/", "", "", "present"]]), protocol_pkgs("T", "t", False, [["core/", "", "", "planned"], ["docs/adr/", "", "", "present"]])
    assert solid.count("d-planned") + 2 == dashed.count("d-planned"), (solid.count("d-planned"), dashed.count("d-planned"))
    ant = with_data["AntHocNet"]
    assert 'data-status="live"' in ant and "Unlocked: v2.6.1 released, 1 epic in progress" in ant, ant[:3000]
    assert f'<a href="{GH}/R/issues/7" translate="no" lang="en">#7 &lt;b&gt;ants&lt;/b&gt;</a>' in ant and "<b>ants</b>" not in ant
    assert f'Computed from <a href="{GH}/R/issues?q=label%3Aepic">its 1 epic</a> · <a href="{GH}/R/releases/v2.6.1">release v2.6.1</a>' in ant
    assert stamp in ant and "3 / 3 sub-issues closed" in ant
    ara = with_data["ARA"]
    assert "Under construction: v0.1.0 released, 1 epic in progress, 1 planned" in ara
    assert ara.index("#1 quest 1") < ara.index("#2 quest 2") < ara.index("<details>") < ara.index("#4 quest 4") < ara.index("#3 quest 3")
    assert "Dropped, closed 2026-10-02" in ara and "Done, closed 2026-10-01" in ara and ara.count("q-done") == 1
    assert 'data-status="planned"' in with_data["HOPNET"] and "Locked: no release, 2 epics planned" in with_data["HOPNET"]
    assert "No epic yet" in with_data["benchmarks"] and '<ul class="quests">' not in with_data["benchmarks"]
    for name, page_ in without.items():
        assert "data-asof" not in page_ and 'data-status="live"' not in page_ and 'class="padlock"' not in page_, name
        assert "tatus not available" in page_, name
    n_proj = len(json.loads(raw)["projects"])
    assert without[""].count('data-status="unknown"') == n_proj + 2 * (n_proj + 1) + len(names), "every card, place (twice) and table row"
    assert "Status not available" in missing["ARA"] and 'data-status="unknown"' in missing["ARA"]
    assert '<a href="https://github.com/swarm-routing/ARA/issues">its issues</a>' in missing["ARA"]
    assert "Under construction" in missing["BeeAdHoc"] and stamp in missing[""]
    assert missing[""].count('data-status="unknown"') == 7, "ARA: card, 2 places, table row; this site: 2 places, table row"


def main(argv) -> int:
    if argv == ["--self-test"]:
        self_test()
        return 0
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    out = argv[0]
    with open(os.path.join(HUB, "projects.json"), encoding="utf-8") as f:
        data = json.load(f)
    for p in data["projects"]:
        p.setdefault("name", p["id"].replace("org-commons", "Org commons"))
    check_groups(data)
    apply_status(data, load_hub())
    pins = lock.read()
    os.makedirs(os.path.join(out, "arena"), exist_ok=True)
    # The shell's are copied, so the hub also works without /AntHocNet/ beside it; docs.css: /<id>/docs/ (#437).
    for name in ("arena.css", "arena.js") + SHELL_ASSETS + ("docs.css", "find.js"):
        shutil.copyfile(arena_file(name), os.path.join(out, "arena", name))
    with open(os.path.join(SHELL, "tokens.css"), encoding="utf-8") as f:
        tokens = f.read()
    with open(os.path.join(HUB, "arena.css"), encoding="utf-8") as f:
        sheet = f.read()

    def write(rel: str, text: str) -> None:
        d = os.path.join(out, rel)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "index.html"), "w", encoding="utf-8") as f:
            f.write(text)
        for name, svg in dg.standalone(text, tokens, sheet).items():  # each diagram's full-size file (#33)
            with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                f.write(svg)
    write("", hub(data, pins))
    write("pipeline", pipeline_page(pins))
    sink: dict = {}
    cited = {p["id"]: read_cff(p, pins, data) for p in data["projects"]}
    records = fetch_versions(cff for _, cff in cited.values())
    for p in data["projects"]:
        own = p["id"] != "AntHocNet"  # AntHocNet's API and docs are its build-pages.sh's, linked by hand
        api = own and os.path.isfile(os.path.join(out, p["id"], "api", "index.html"))
        docs = own and os.path.isfile(os.path.join(out, p["id"], "docs", "index.html"))
        write(os.path.join(PROJECTS, p["id"]), project_page(p, pins, data, sink, api, docs, cited[p["id"]], records))
    old = moved(data)
    for rel, to, title in old:
        write(rel, redirect(to, title))
    write(PROJECTS, projects_index(data))
    write("arena", redirect(f"../{PROJECTS}/", "Projects — Colony Arena"))
    write("references", references_page(sink))
    write("search", search_page())
    write("images", images_page(load_images(), data))
    board = load_leaderboard()
    write("leaderboard", leaderboard_page(board, data))
    import results_page  # tools/results_page.py (#56), which renders through this module's page()
    results_page.write(out, data, board)
    with open(os.path.join(out, "404.html"), "w", encoding="utf-8") as f:
        f.write(not_found(data))
    # The favicon, the link-preview image, robots.txt and the sitemaps (#29).
    with open(os.path.join(out, "arena", "icon.svg"), "w", encoding="utf-8") as f:
        f.write(icon_svg())
    for name in (OG_IMAGE[0], ICON_PNG):
        shutil.copyfile(os.path.join(HUB, name), os.path.join(out, "arena", name))
    with open(os.path.join(HUB, ICON_PNG), "rb") as f:
        favicon = ico(f.read())
    with open(os.path.join(out, "favicon.ico"), "wb") as f:
        f.write(favicon)
    paths = ["", "pipeline/", f"{PROJECTS}/"] + [f"{PROJECTS}/{p['id']}/" for p in data["projects"]] + ["references/", "images/", "leaderboard/", "results/"]
    own = [p for p in paths if p != "results/"]  # the pages /search.json reads section by section; that one's text is its numbers
    paths.append("search/")
    # AntHocNet's half, when this build has it: the game and the API reference here, its docs in mkdocs' own sitemap.
    paths += [rel for rel in ("AntHocNet/", "AntHocNet/api/") if os.path.isfile(os.path.join(out, rel, "index.html"))]
    # Every other pinned protocol's play page, when this build has it (tools/protocol_page.py writes it first).
    paths += [f"{name}/" for name in pins if name != "AntHocNet" and os.path.isfile(os.path.join(out, name, "index.html"))]
    # ... and its experiment page (#432).
    paths += [f"{name}/experiment.html" for name in pins if name != "AntHocNet" and os.path.isfile(os.path.join(out, name, "experiment.html"))]
    # Duel mode (#100): two of those protocols on one world, when this build has two play pages or more.
    import duel_page  # tools/duel_page.py, which renders through this module's page()
    if duel_page.write(out, pins):
        paths += ["duel/", "duel/compare/"]  # and its paired comparison (#486)
    # Each docs/ has mkdocs' own sitemap: AntHocNet's, and every other project's (tools/project_docs.py, #437).
    docmaps = [f"{p['id']}/docs/sitemap.xml" for p in data["projects"]]
    docmaps = [m for m in ["AntHocNet/docs/sitemap.xml"] + [m for m in docmaps if not m.startswith("AntHocNet/")]
               if os.path.isfile(os.path.join(out, m))]
    for name, text in sitemaps(paths, docmaps, build_date()).items():
        with open(os.path.join(out, name), "w", encoding="utf-8") as f:
            f.write(text)
    # /search.json (#35): the hub's sections, the other pages by title, and where each docs/ index is.
    found = search_index.index(out, own, [p for p in paths if p not in own and p != "search/"],
                               [(f"{m.split('/')[0]} docs", m.removesuffix("sitemap.xml")) for m in docmaps])
    print(f"render_hub.py: hub, pipeline page, {len(data['projects'])} project pages, the references page "
          f"({len(sink)} works), the images page, the leaderboard, the results explorer, {len(found['docs'])} sections to search and {len(old)} redirects from old addresses in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
