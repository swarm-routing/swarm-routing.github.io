#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Daniel Henrique Joppi
# Assemble the learn site (#545/#548): build the WASM core and copy it next to
# the static front end. Output: <out>/ (default web/build-site), ready to serve
# or to be the Pages artifact's root (site/; the docs go in under site/docs/).
# Needs an activated emsdk (emcmake) — pinned in ci.yml / pages.yml.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${1:-web/build-site}
emcmake cmake -S web -B web/build-wasm -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build web/build-wasm -j"$(nproc)" --target anthocnet >/dev/null
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r web/site/. "$OUT/"
cp web/build-wasm/anthocnet.js web/build-wasm/anthocnet.wasm "$OUT/"
# ns-3 replay traces (#641), fetched on demand: not part of the offline shell.
mkdir -p "$OUT/replay"
cp results/replay/*.jsonl "$OUT/replay/" 2>/dev/null || true
# The tuning bench's field data (#638): defaults from the core's config_dump
# (AntHocNet#793), doc comments from config.h, the rest from configuration.md.
python3 web/tools/config_fields.py json "$OUT/config-fields.json"
# The site's one top bar (#627), shared with the docs and the API reference.
python3 web/shell/inject.py game "$OUT"
# The comments of the page's own scripts stay in the repository
# (swarm-routing.github.io#647); before the rewrites below, whose text it keeps.
node web/tools/strip-comments.mjs --self-test
node web/tools/strip-comments.mjs "$OUT/js" "$OUT/shell" "$OUT/sw.js"
# Cache-busting: the core and its glue must always arrive as a pair. Version
# both URLs with the WASM's content hash, so a deploy can never serve a cached
# old core to new JavaScript (GitHub Pages caches for 10 minutes).
v=$(sha256sum "$OUT/anthocnet.wasm" | cut -c1-12)
sed -i "s#'\.\./anthocnet\.js'#'../anthocnet.js?v=$v'#" "$OUT/js/engine.js"
sed -i "s#anthocnet\.wasm#anthocnet.wasm?v=$v#g" "$OUT/anthocnet.js"
grep -qF "anthocnet.js?v=$v" "$OUT/js/engine.js" || { echo "cache-bust: engine.js import not rewritten" >&2; exit 1; }
grep -qF "anthocnet.wasm?v=$v" "$OUT/anthocnet.js" || { echo "cache-bust: anthocnet.js's .wasm address not rewritten" >&2; exit 1; }
# Offline shell + download budget (#624): fills sw.js's precache list and
# build id, writes size-report.json, fails over web/size-budget.json.
python3 web/site-manifest.py "$OUT"
echo "learn site assembled in $OUT ($(du -sh "$OUT" | cut -f1))"
