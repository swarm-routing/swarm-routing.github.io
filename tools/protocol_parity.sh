#!/usr/bin/env bash
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# Native-vs-WebAssembly parity for a protocol in the browser simulator
# (ADR-0002 item 6), as site/anthocnet/test/parity.sh is for AntHocNet: builds
# site/<name>/'s trace runner both ways from the protocol's own core/ at the
# pin, runs every built-in scenario for several seeds with the same
# interactions, and requires byte-identical traces (every control and data
# transmission, reception, route change and drop, with simulated time).
#
# It then compares the same runs with each frame's length and a hash of its
# bytes (--frames). That comparison is reported, and gates with FRAMES_GATE=1.
# A protocol whose values pass through libm (swarm-core's evaporationFactor
# is a pow, which glibc and Emscripten round differently:
# swarm-routing/swarm-core#113, swarm-routing.github.io#400) may hold values
# one unit in the last place apart while deciding the same, so its byte
# comparison gates only once its pin sits on a fixed swarm-core.
#
# Usage: tools/protocol_parity.sh <name> <checkout> [seconds=120] [seeds="1 2 7 42"]
#        <name>: the protocol's directory under site/ (ara, beeadhoc, termite, hopnet); its CMake
#        takes the checkout as <NAME>_SRC and builds <name>-web-trace.
# Env:   BUILD=<dir>  where the two build trees go (default: build/<name>)
#        FRAMES_GATE=1  a frame whose bytes differ fails the run
#        KNOWN_ISSUE=<ref>  the issue a reported byte difference is tracked in
#                       (default swarm-routing.github.io#400; Termite's own libm
#                       calls are swarm-routing/Termite#259)
# Needs: a native C++ toolchain, cmake, node, and an activated emsdk (emcmake).
set -euo pipefail
NAME=${1:?usage: protocol_parity.sh <name> <checkout> [seconds] [seeds]}
SRC=$(cd "${2:?usage: protocol_parity.sh <name> <checkout> [seconds] [seeds]}" && pwd)
SECONDS_RUN=${3:-120}
SEEDS=${4:-"1 2 7 42"}
# No seed, no comparison: a run that compared nothing must not say PASS.
# shellcheck disable=SC2086  # the seeds are a list on purpose
set -- $SEEDS
[ "$#" -gt 0 ] || { echo "protocol_parity.sh: no seed in '$SEEDS'" >&2; exit 2; }
ROOT=$(cd "$(dirname "$0")/.." && pwd)
HERE=$ROOT/site/$NAME
[ -f "$HERE/CMakeLists.txt" ] || { echo "protocol_parity.sh: no site/$NAME/CMakeLists.txt" >&2; exit 2; }
BUILD=${BUILD:-$ROOT/build/$NAME}
VAR=$(printf '%s' "$NAME" | tr '[:lower:]' '[:upper:]')_SRC
TRACE=$NAME-web-trace
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

cmake -S "$HERE" -B "$BUILD/native" -DCMAKE_BUILD_TYPE=Release "-D$VAR=$SRC" >/dev/null
cmake --build "$BUILD/native" -j"$(nproc)" >/dev/null
emcmake cmake -S "$HERE" -B "$BUILD/wasm" -DCMAKE_BUILD_TYPE=Release "-D$VAR=$SRC" >/dev/null
cmake --build "$BUILD/wasm" -j"$(nproc)" >/dev/null

fail=0
# A glue's own test against a host made in the test, where it has one
# (site/<name>/test/glue_test.cpp): what no world reaches.
if [ -x "$BUILD/native/$NAME-web-glue-test" ]; then
    "$BUILD/native/$NAME-web-glue-test" || fail=1
fi
for s in $SEEDS; do
    "$BUILD/native/$TRACE" "$SECONDS_RUN" "$s" > "$OUT/native-$s.txt"
    node "$BUILD/wasm/$TRACE.js" "$SECONDS_RUN" "$s" > "$OUT/wasm-$s.txt"
    lines=$(wc -l < "$OUT/native-$s.txt")
    if cmp -s "$OUT/native-$s.txt" "$OUT/wasm-$s.txt"; then
        echo "ok: seed $s — $lines trace lines byte-identical"
    else
        fail=1
        echo "FAIL: seed $s — native and WASM traces differ:"
        # diff exits 1 on a difference: it must not end the run before the
        # frames and the other seeds are compared.
        diff "$OUT/native-$s.txt" "$OUT/wasm-$s.txt" | head -20 || true
    fi
    "$BUILD/native/$TRACE" --frames "$SECONDS_RUN" "$s" > "$OUT/native-frames-$s.txt"
    node "$BUILD/wasm/$TRACE.js" --frames "$SECONDS_RUN" "$s" > "$OUT/wasm-frames-$s.txt"
    if cmp -s "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt"; then
        echo "ok: seed $s — every frame's bytes are the same in both builds"
    else
        differ=$(diff "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt" | grep -c '^<' || true)
        first=$(diff "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt" | grep -m1 '^<' || true)
        if [ "${FRAMES_GATE:-0}" = 1 ]; then
            echo "FAIL: seed $s — $differ frame line(s) carry different bytes in the two builds; first: $first"
            fail=1
        else
            echo "KNOWN (${KNOWN_ISSUE:-swarm-routing.github.io#400}): seed $s — $differ frame line(s) carry different bytes in the two builds; first: $first"
        fi
    fi
    # Which scenarios delivered on this seed ($6 of a flow line is delivered=N).
    awk '/^## scenario/ { name = $3 }
         /^# flow/ { split($6, d, "="); got[name] += d[2] }
         END { for (n in got) if (got[n] > 0) print n }' "$OUT/native-$s.txt" >> "$OUT/delivered.txt"
    awk '/^## scenario/ { print $3 }' "$OUT/native-$s.txt" >> "$OUT/scenarios.txt"
done
# A trace that delivers nothing proves nothing: every scenario must deliver
# on some seed of the run. (Not on every seed, as AntHocNet's floor asks: a
# protocol that holds no packet while it looks for a route, as ARA, can pass
# a seed with nothing delivered in a world that is partitioned most of the time.)
sort -u "$OUT/scenarios.txt" > "$OUT/names.txt"  # a command of its own: its failure stops the run
[ -s "$OUT/names.txt" ] || { echo "FAIL: the traces name no scenario"; fail=1; }
while read -r name; do
    grep -qx "$name" "$OUT/delivered.txt" || {
        echo "FAIL: scenario $name delivered nothing on any of the seeds ($SEEDS)"
        fail=1
    }
done < "$OUT/names.txt"
if [ "$fail" -ne 0 ]; then
    echo "$NAME parity: FAIL"
    exit 1
fi
echo "$NAME parity: PASS"
