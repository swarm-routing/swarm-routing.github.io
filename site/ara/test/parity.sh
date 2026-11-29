#!/usr/bin/env bash
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: GPL-2.0-only
# Native-vs-WebAssembly parity for ARA (ADR-0002 item 6), as
# site/anthocnet/test/parity.sh is for AntHocNet: builds ara-web-trace both
# ways from ARA's own core/ at the pin, runs every built-in scenario for
# several seeds with the same interactions, and requires byte-identical
# traces (every ant and data transmission, reception, route change and drop,
# with simulated time).
#
# It then compares the same runs with each frame's length and a hash of its
# bytes (--frames). That comparison is reported, and gates with FRAMES_GATE=1:
# ARA's decay goes through swarm-core's evaporationFactor, a libm pow that
# glibc and Emscripten round differently (swarm-routing/swarm-core#113,
# swarm-routing.github.io#400), so until ARA is pinned at a release on a
# fixed swarm-core the two builds may hold values one unit in the last place
# apart while deciding the same.
#
# Usage: site/ara/test/parity.sh <ARA checkout> [seconds=120] [seeds="1 2 7 42"]
# Env:   BUILD=<dir>  where the two build trees go (default: build/ara)
# Needs: a native C++ toolchain, cmake, node, and an activated emsdk (emcmake).
set -euo pipefail
ARA_SRC=$(cd "${1:?usage: parity.sh <ARA checkout> [seconds] [seeds]}" && pwd)
SECONDS_RUN=${2:-120}
SEEDS=${3:-"1 2 7 42"}
HERE=$(cd "$(dirname "$0")/.." && pwd)
BUILD=${BUILD:-$HERE/../../build/ara}
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

cmake -S "$HERE" -B "$BUILD/native" -DCMAKE_BUILD_TYPE=Release -DARA_SRC="$ARA_SRC" >/dev/null
cmake --build "$BUILD/native" -j"$(nproc)" >/dev/null
emcmake cmake -S "$HERE" -B "$BUILD/wasm" -DCMAKE_BUILD_TYPE=Release -DARA_SRC="$ARA_SRC" >/dev/null
cmake --build "$BUILD/wasm" -j"$(nproc)" >/dev/null

fail=0
for s in $SEEDS; do
    "$BUILD/native/ara-web-trace" "$SECONDS_RUN" "$s" > "$OUT/native-$s.txt"
    node "$BUILD/wasm/ara-web-trace.js" "$SECONDS_RUN" "$s" > "$OUT/wasm-$s.txt"
    lines=$(wc -l < "$OUT/native-$s.txt")
    if cmp -s "$OUT/native-$s.txt" "$OUT/wasm-$s.txt"; then
        echo "ok: seed $s — $lines trace lines byte-identical"
    else
        echo "FAIL: seed $s — native and WASM traces differ:"
        diff "$OUT/native-$s.txt" "$OUT/wasm-$s.txt" | head -20
        fail=1
    fi
    "$BUILD/native/ara-web-trace" --frames "$SECONDS_RUN" "$s" > "$OUT/native-frames-$s.txt"
    node "$BUILD/wasm/ara-web-trace.js" --frames "$SECONDS_RUN" "$s" > "$OUT/wasm-frames-$s.txt"
    if cmp -s "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt"; then
        echo "ok: seed $s — every frame's bytes are the same in both builds"
    else
        differ=$(diff "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt" | grep -c '^<' || true)
        first=$(diff "$OUT/native-frames-$s.txt" "$OUT/wasm-frames-$s.txt" | grep -m1 '^<' || true)
        if [ "${FRAMES_GATE:-0}" = 1 ]; then
            echo "FAIL: seed $s — $differ frame line(s) carry different bytes in the two builds; first: $first"
            fail=1
        else
            echo "KNOWN (swarm-routing/swarm-core#113): seed $s — $differ frame line(s) carry different bytes in the two builds; first: $first"
        fi
    fi
    # Which scenarios delivered on this seed ($6 of a flow line is delivered=N).
    awk '/^## scenario/ { name = $3 }
         /^# flow/ { split($6, d, "="); got[name] += d[2] }
         END { for (n in got) if (got[n] > 0) print n }' "$OUT/native-$s.txt" >> "$OUT/delivered.txt"
    awk '/^## scenario/ { print $3 }' "$OUT/native-$s.txt" >> "$OUT/scenarios.txt"
done
# A trace that delivers nothing proves nothing: every scenario must deliver
# on some seed of the run. (Not on every seed, as AntHocNet's floor asks: ARA
# holds no packet while it looks for a route, so in a world that is
# partitioned most of the time a seed can pass with nothing delivered.)
while read -r name; do
    grep -qx "$name" "$OUT/delivered.txt" || {
        echo "FAIL: scenario $name delivered nothing on any of the seeds ($SEEDS)"
        fail=1
    }
done < <(sort -u "$OUT/scenarios.txt")
if [ "$fail" -ne 0 ]; then
    echo "ara parity: FAIL"
    exit 1
fi
echo "ara parity: PASS"
