#!/usr/bin/env bash
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# Every browser smoke of a built site, in three lanes side by side (#47): one
# after the other they were half of the Pages job. A smoke starts its own
# server on a free port and its own Chromium, so lanes share nothing but the
# CPU. Each line is printed as it comes, behind its lane's name; a failed
# smoke does not stop the others, and the script fails when any did.
#
# Usage: tools/browser-smokes.sh <built site>
#        run it where playwright-core and axe-core resolve (docs/development.md)
set -euo pipefail

# Without the docs, or evidence.json (#101), the game's smoke skips their checks: here that is an error, so CI cannot skip them unseen.
[[ $# == 1 && -f $1/index.html && -f $1/AntHocNet/docs/index.html && -f $1/AntHocNet/api/index.html && -f $1/AntHocNet/evidence.json ]] \
  || { echo "usage: $0 <built site, with AntHocNet/ and its docs/, api/ and evidence.json>" >&2; exit 2; }
site=$(cd "$1" && pwd -P)
repo=$(cd "$(dirname "$0")/.." && pwd -P)

bad=0  # each lane's own
smoke() {
  local script=$1
  shift
  node "$repo/$script" "$@" 2>&1 || { echo "FAIL: $script $*"; bad=1; }
}
pids=()

{ {
  smoke site/anthocnet/test/smoke.mjs "$site/AntHocNet"
  exit "$bad"
} | sed -u 's/^/[game] /'; } &
pids+=("$!")

{ {
  smoke test/hub-smoke.mjs "$site"
  smoke site/anthocnet/test/ants.test.mjs "$site/AntHocNet"  # the map draws the ants the core logs (#94) and every device as itself (#97)
  smoke test/duel-smoke.mjs "$site"  # Duel mode (#100)
  exit "$bad"
} | sed -u 's/^/[hub] /'; } &
pids+=("$!")

{ {
  # Each other protocol's page in the game's shell (ADR-0002)
  for name in ARA BeeAdHoc Termite HOPNET; do smoke test/protocol-smoke.mjs "$site" "$name"; done
  exit "$bad"
} | sed -u 's/^/[protocols] /'; } &
pids+=("$!")

failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
exit "$failed"
