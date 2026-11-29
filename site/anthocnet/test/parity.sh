#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Daniel Henrique Joppi
# Native-vs-WASM decision-trace parity (#544, ADR-0021): the browser must run
# the same core making the same decisions as a native build. Builds
# ahn-web-trace both ways, runs every built-in scenario for several seeds, and
# requires byte-identical traces (every ant and data transmission, reception,
# route change, queue and drop, with simulated time). It then compares the
# same runs with each frame's length and a hash of its bytes (--frames):
# reported, and gating with FRAMES_GATE=1.
#
# Usage: web/test/parity.sh [seconds=120] [seeds="1 2 7 42"]
# Needs: a native C++ toolchain, cmake, node, and an activated emsdk (emcmake).
set -euo pipefail
cd "$(dirname "$0")/../.."
SECONDS_RUN=${1:-120}
SEEDS=${2:-"1 2 7 42"}
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

cmake -S web -B web/build -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build web/build -j"$(nproc)" >/dev/null
emcmake cmake -S web -B web/build-wasm -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build web/build-wasm -j"$(nproc)" >/dev/null

fail=0
# #582: the scenario features' link rules, in both builds.
web/build/ahn-web-features > "$OUT/features-native.txt" || { cat "$OUT/features-native.txt"; fail=1; }
node web/build-wasm/ahn-web-features.js > "$OUT/features-wasm.txt" || { cat "$OUT/features-wasm.txt"; fail=1; }
if cmp -s "$OUT/features-native.txt" "$OUT/features-wasm.txt"; then
    echo "ok: features — $(grep -c '^ok:' "$OUT/features-native.txt") link-rule checks pass in both builds"
else
    echo "FAIL: features — native and WASM differ"
    diff "$OUT/features-native.txt" "$OUT/features-wasm.txt" | head -20
    fail=1
fi
for s in $SEEDS; do
    web/build/ahn-web-trace "$SECONDS_RUN" "$s" > "$OUT/native-$s.txt"
    node web/build-wasm/ahn-web-trace.js "$SECONDS_RUN" "$s" > "$OUT/wasm-$s.txt"
    lines=$(wc -l < "$OUT/native-$s.txt")
    if cmp -s "$OUT/native-$s.txt" "$OUT/wasm-$s.txt"; then
        echo "ok: seed $s — $lines trace lines byte-identical"
    else
        echo "FAIL: seed $s — native and WASM traces differ:"
        diff "$OUT/native-$s.txt" "$OUT/wasm-$s.txt" | head -20
        fail=1
    fi
    # A trace that delivers nothing proves nothing: require traffic in every
    # scenario (some flow of each scenario delivers; one flow of a sparse world
    # may legitimately deliver nothing in the window). $6 is delivered=N.
    if awk '/^## scenario/ { if (seen && !got) bad = 1; seen = 1; got = 0 }
            /^# flow/ { split($6, d, "="); if (d[2] + 0 > 0) got = 1 }
            END { if (seen && !got) bad = 1; exit bad }' \
        "$OUT/native-$s.txt"; then :; else
        echo "FAIL: seed $s — a scenario delivered nothing"
        grep '^# flow' "$OUT/native-$s.txt"
        fail=1
    fi
    # The same runs with every frame's length and a hash of its bytes in the
    # trace (ADR-0002 item 3): the two builds must put the same bytes on the
    # air, not only decide the same. Reported, not gating, until the pinned
    # core computes its evaporation factor without libm's pow, whose last
    # bit differs between glibc and Emscripten (swarm-routing.github.io#400);
    # FRAMES_GATE=1 makes it a failure.
    web/build/ahn-web-trace --frames "$SECONDS_RUN" "$s" > "$OUT/native-frames-$s.txt"
    node web/build-wasm/ahn-web-trace.js --frames "$SECONDS_RUN" "$s" > "$OUT/wasm-frames-$s.txt"
    if cmp -s "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt"; then
        echo "ok: seed $s — every frame's bytes are the same in both builds"
    else
        differ=$(diff "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt" | grep -c '^<' || true)
        first=$(diff "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt" | grep -m1 '^<' || true)
        if [ "${FRAMES_GATE:-0}" = 1 ]; then
            echo "FAIL: seed $s — $differ frame line(s) carry different bytes in the two builds; first: $first"
            fail=1
        else
            echo "KNOWN (swarm-routing.github.io#400): seed $s — $differ frame line(s) carry different bytes in the two builds; first: $first"
        fi
    fi
    # #376: the upgrades' and the ISL cut's sections are there, and each one
    # changed its world (live=1): a knob that does nothing proves nothing.
    for f in lookahead longhaul+cut energy; do
        grep -qx "# feature $f live=1" "$OUT/native-$s.txt" || {
            echo "FAIL: seed $s — feature $f is missing from the trace or changed nothing"
            fail=1
        }
    done
done
if [ "$fail" -ne 0 ]; then
    echo "parity: FAIL"
    exit 1
fi
echo "parity: PASS"
