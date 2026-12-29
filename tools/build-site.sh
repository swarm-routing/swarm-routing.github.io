#!/usr/bin/env bash
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# Assemble the whole org site (ADR-0001) into one Pages artefact:
#   /                  the Colony Arena hub          (site/hub, tools/render_hub.py)
#   /<Project>/        a space per org project       (site/hub/projects.json)
#   /AntHocNet/        AntHocNet's game, /docs/, /api/ (site/anthocnet on the pinned commit)
#   /ARA/, /BeeAdHoc/, /Termite/, /HOPNET/  each in the game's shell  (site/<name> on the pinned commit, tools/protocol_page.py)
#   /llms{,-full}.txt  the site for language models (tools/llms_txt.py, llmstxt.org)
# AntHocNet's core/, docs/ and API headers come from swarm-routing/AntHocNet at
# the commit in protocols.lock; this repo's site/anthocnet/ is laid over that
# checkout as its web/ and the checkout's own web/build-pages.sh runs. Nothing
# of AntHocNet's is vendored here.
#
# Usage: tools/build-site.sh [out-dir]            (default build/site)
# Env:   AHN_SRC=<dir>  use this AntHocNet checkout instead of fetching the pin
#                       (it must be at the pinned commit; its web/ is replaced)
#        ARA_SRC=<dir>, BEEADHOC_SRC=<dir>, TERMITE_SRC=<dir>, HOPNET_SRC=<dir>  use this checkout of the protocol
#                       instead of fetching the pin (it must be at the pinned
#                       commit; read only)
#        SKIP_ANTHOCNET=1  hub and project spaces only (no emsdk/mkdocs/doxygen)
#        SITE_BUILD=<40-char commit>  the build marker's commit (default: git rev-parse HEAD)
# Needs: git, python3; for AntHocNet: an activated emsdk, mkdocs-material
#        (AntHocNet requirements/mkdocs-material.txt), doxygen.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd -P)
OUT=$(mkdir -p "${1:-build/site}" && cd "${1:-build/site}" && pwd -P)
# The output is emptied first: never let it be /, the repository or above it
# (physical paths, so a symlink cannot alias the repository).
refuse() { echo "refusing output $OUT: $1" >&2; exit 1; }
[ "$OUT" = / ] && refuse "it is the filesystem root"
case "$ROOT/" in "$OUT"/*) refuse "it contains the repository";; esac
find "$OUT" -mindepth 1 -delete

# pin NAME DIR GIVEN [LOCK]: DIR holds NAME at the commit LOCK (protocols.lock
# by default; projects.lock for the other C++ projects, #334) pins. It is
# fetched there unless GIVEN (the caller's own checkout) is set; either way
# it must be at the pin.
pin() {
  local name=$1 src=$2 given=$3 lockfile=${4:-protocols.lock} repo sha got
  repo=$(python3 tools/lock.py --file "$lockfile" "$name" repo)
  sha=$(python3 tools/lock.py --file "$lockfile" "$name" commit)
  if [ -z "$given" ]; then
    mkdir -p "$src"
    git -C "$src" init -q
    git -C "$src" fetch -q --depth 1 "https://github.com/$repo.git" "$sha"
    git -C "$src" checkout -q --force FETCH_HEAD
  fi
  got=$(git -C "$src" rev-parse HEAD)
  [ "$got" = "$sha" ] || { echo "$name checkout is at $got, $lockfile pins $sha" >&2; exit 1; }
}

if [ "${SKIP_ANTHOCNET:-0}" != 1 ]; then
  # data/leaderboard.json is what benchmarks' verdicts/ say at its pinned commit
  # (#12, golden rule 12): regenerated and compared byte for byte, so a hand edit fails.
  # benchmarks unreadable: main's own file passes with a warning, a changed one fails.
  python3 tools/leaderboard.py --check
  python3 tools/results_data.py --check  # the seeds behind it, at the same commit (#56)
  src=${AHN_SRC:-$ROOT/build/src/AntHocNet}
  pin AntHocNet "$src" "${AHN_SRC:-}"
  # ARA (ADR-0002): its core/ at the pin, for its module (below) and for
  # tools/protocol_parity.sh.
  ara=${ARA_SRC:-$ROOT/build/src/ARA}
  pin ARA "$ara" "${ARA_SRC:-}"
  # BeeAdHoc: its core/ at the pin, likewise.
  bee=${BEEADHOC_SRC:-$ROOT/build/src/BeeAdHoc}
  pin BeeAdHoc "$bee" "${BEEADHOC_SRC:-}"
  # Termite: its core/ at the pin, likewise.
  termite=${TERMITE_SRC:-$ROOT/build/src/Termite}
  pin Termite "$termite" "${TERMITE_SRC:-}"
  # HOPNET: its core/ at the pin, likewise.
  hopnet=${HOPNET_SRC:-$ROOT/build/src/HOPNET}
  pin HOPNET "$hopnet" "${HOPNET_SRC:-}"
  # The adapter as the checkout's web/, and the world beside it as sim/
  # (web/CMakeLists.txt reads ../sim: the same layout AntHocNet's own CI
  # fetches, tools/checks/fetch-site-web.sh there).
  rm -rf "$src/web" "$src/sim"
  cp -r site/anthocnet "$src/web"
  cp -r site/sim "$src/sim"
  # The measured result and the paper on the card that ends a level (#101).
  python3 tools/evidence.py < "$src/docs/references.bib" > "$src/web/site/evidence.json"
  (cd "$src" && web/build-pages.sh "$OUT/AntHocNet")
  python3 "$src/tools/checks/check-site.py" "$OUT/AntHocNet"
  # Class docs (#334) and docs/ (#437): every other pinned C++ project's Doxygen
  # at /<name>/api/ and its docs/ at /<name>/docs/ (mkdocs, links out of docs/
  # to GitHub at the pinned commit), under the site's top bar; one with no
  # Doxyfile, or no docs/README.md, at its pin is skipped with a warning.
  # AntHocNet's /AntHocNet/{api,docs}/ are its own build-pages.sh's (above).
  # The protocols' come before their play pages, which keep them and link
  # them in the footer (tools/protocol_page.py, #437).
  for name in ARA BeeAdHoc Termite HOPNET; do
    case $name in ARA) src=$ara ;; BeeAdHoc) src=$bee ;; Termite) src=$termite ;; HOPNET) src=$hopnet ;; esac
    tag=$(python3 tools/lock.py "$name" tag)
    [ "$tag" != - ] || tag=$(python3 tools/lock.py "$name" commit | cut -c1-12)  # pinned between releases
    python3 tools/project_api.py "$name" "$src" "$tag" "$OUT"
    python3 tools/project_docs.py "$name" "$src" "$(python3 tools/lock.py "$name" commit)" "$(python3 tools/lock.py "$name" repo)" "$OUT"
  done
  # /ARA/: the game's shell with ARA's own module, built from its core/ at
  # the pin (the build tree tools/protocol_parity.sh uses too).
  emcmake cmake -S site/ara -B build/ara/wasm -DCMAKE_BUILD_TYPE=Release -DARA_SRC="$ara" >/dev/null
  cmake --build build/ara/wasm -j"$(nproc)" --target ara >/dev/null
  python3 tools/protocol_page.py ARA build/ara/wasm "$OUT/ARA"
  # /BeeAdHoc/: the same shell with BeeAdHoc's own module.
  emcmake cmake -S site/beeadhoc -B build/beeadhoc/wasm -DCMAKE_BUILD_TYPE=Release -DBEEADHOC_SRC="$bee" >/dev/null
  cmake --build build/beeadhoc/wasm -j"$(nproc)" --target beeadhoc >/dev/null
  python3 tools/protocol_page.py BeeAdHoc build/beeadhoc/wasm "$OUT/BeeAdHoc"
  # /Termite/: the same shell with Termite's own module.
  emcmake cmake -S site/termite -B build/termite/wasm -DCMAKE_BUILD_TYPE=Release -DTERMITE_SRC="$termite" >/dev/null
  cmake --build build/termite/wasm -j"$(nproc)" --target termite >/dev/null
  python3 tools/protocol_page.py Termite build/termite/wasm "$OUT/Termite"
  # /HOPNET/: the same shell with HOPNET's own module.
  emcmake cmake -S site/hopnet -B build/hopnet/wasm -DCMAKE_BUILD_TYPE=Release -DHOPNET_SRC="$hopnet" >/dev/null
  cmake --build build/hopnet/wasm -j"$(nproc)" --target hopnet >/dev/null
  python3 tools/protocol_page.py HOPNET build/hopnet/wasm "$OUT/HOPNET"
  # an assignment, so a missing or broken projects.lock stops the build (a for-list's failure would not)
  projects=$(python3 tools/lock.py --file projects.lock names)
  for name in $projects; do
    pin "$name" "$ROOT/build/src/$name" "" projects.lock
    python3 tools/project_api.py "$name" "$ROOT/build/src/$name" "$(python3 tools/lock.py --file projects.lock "$name" tag)" "$OUT"
    python3 tools/project_docs.py "$name" "$ROOT/build/src/$name" "$(python3 tools/lock.py --file projects.lock "$name" commit)" \
      "$(python3 tools/lock.py --file projects.lock "$name" repo)" "$OUT"
  done
  # The hub's own scripts without their comments, as the game's (#647): render_hub.py copies and hashes these. The hub
  # alone (SKIP_ANTHOCNET=1) has no emsdk, so no terser, and serves them as they are written.
  export ARENA_JS=$ROOT/build/arena-js
  rm -rf "$ARENA_JS" && mkdir -p "$ARENA_JS"
  cp site/hub/arena.js site/anthocnet/shell/{theme,shell,find}.js "$ARENA_JS/"
  node site/anthocnet/tools/strip-comments.mjs "$ARENA_JS"
fi

# One token file for every style sheet of the site (#97), before anything is rendered with them.
python3 tools/check_tokens.py
# Every container image the sources name is one data/images.json lists (#386).
python3 tools/check_image_refs.py
# render_hub.py also writes /404.html, the one 404 page Pages serves for every
# missing address (#32): the site's top bar, root-absolute links, and for a
# path under /AntHocNet/ the game, docs and API (AntHocNet's live smoke checks
# the bar's Play and Colony Arena links on it).
python3 tools/render_hub.py "$OUT"
# llms.txt and llms-full.txt (#234), from the same data; check_hub.py checks their links.
python3 tools/llms_txt.py "$OUT"
# The hub in Portuguese under /pt-BR/ (#37), from the finished English pages and site/hub/i18n/pt-BR.json; it lists
# each text without a translation, which stays English and never fails the build.
python3 tools/translate_hub.py "$OUT"
# Google Tag Manager (#494): the one loader, after <head> of every page the steps above wrote, with the
# Consent Mode v2 default before it (#499; tools/gtm.py holds the container ID and the regions);
# check_hub.py fails on a page without them.
python3 tools/gtm.py tag "$OUT"
python3 tools/check_hub.py "$OUT"
# The build marker (#28): every page says which commit of this repository it
# was built from, so the live smoke can tell this deploy from a copy served
# from anywhere else. SITE_BUILD overrides the commit (a build outside git).
build=${SITE_BUILD:-$(git rev-parse HEAD)}
python3 tools/stamp_build.py stamp "$OUT" "$build"
python3 tools/stamp_build.py check "$OUT" "$build"
# Each protocol's experiment page names the commit its core was built from (#110).
python3 tools/stamp_build.py pins "$OUT"
touch "$OUT/.nojekyll"
echo "site assembled in $OUT ($(du -sh "$OUT" | cut -f1))"
