#!/usr/bin/env bash
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# Set up an Ubuntu 24.04 container (CI's system) for the full site build, the
# parity check and the browser smokes (#171). .devcontainer/devcontainer.json
# runs it when the container is made. No version is typed here; each comes from
# where CI reads it:
#   emsdk            AntHocNet's .github/actions/setup-emsdk/action.yml, at the commit in protocols.lock
#   mkdocs-material  AntHocNet's requirements/mkdocs-material.txt, at the same commit
#   Node             the one that emsdk ships
#   browser tools    site/anthocnet/test/browser-tools/package-lock.json, and the Chromium it asks for
#   doxygen, CMake, GCC  Ubuntu 24.04's
# After a pin moved, run it again: it installs only what changed.
#
# Usage: tools/dev-setup.sh     (apt runs through sudo when not root)
# Env:   SITE_DEV=<dir>  where the tools go (default ~/.cache/site-dev)
# Afterwards `source <dir>/env.sh` puts them on the PATH; ~/.bashrc does it for
# new shells. $SITE_BROWSER_TOOLS is the directory the smokes run from.
set -euo pipefail
unset CDPATH  # with it, cd may print, or go elsewhere
cd "$(dirname "$0")/.."
ROOT=$(pwd -P)
DEV=${SITE_DEV:-$HOME/.cache/site-dev}
mkdir -p "$DEV"
DEV=$(cd "$DEV" && pwd -P)  # env.sh and ~/.bashrc name it from any directory

root() { if [[ $(id -u) == 0 ]]; then "$@"; else sudo "$@"; fi; }
# done_for NAME KEY: true when NAME was installed for this KEY already. If not,
# the old mark goes first: an install that stops half way is never taken as done.
done_for() {
  [[ $(cat "$DEV/$1.done" 2>/dev/null) == "$2" ]] && return 0
  rm -f "$DEV/$1.done"
  return 1
}
mark() { echo "$2" > "$DEV/$1.done"; }

# Ubuntu's packages, the index refreshed inside a retry (golden rule 8). The
# fonts are the wide and the narrow one test/hub-smoke.mjs measures with (#602).
for i in 1 2 3; do
  root apt-get update -qq --error-on=any && break
  [[ $i == 3 ]] && exit 1
  sleep $((i * 15))
done
root apt-get install -y -qq --no-install-recommends build-essential ca-certificates cmake curl doxygen \
  fonts-dejavu-core fonts-liberation git make python3 python3-venv xz-utils > /dev/null

repo=$(python3 tools/lock.py AntHocNet repo)
commit=$(python3 tools/lock.py AntHocNet commit)
at_pin() { curl -fsSL --proto '=https' --retry 3 "https://raw.githubusercontent.com/$repo/$commit/$1"; }

action=$(at_pin .github/actions/setup-emsdk/action.yml)
emsdk=$(sed -n "s/^ *default: *'\([0-9][0-9.]*\)' *$/\1/p" <<< "$action")
[[ $emsdk =~ ^[0-9]+(\.[0-9]+)+$ ]] || { echo "no single emsdk version in $repo's setup-emsdk action at $commit" >&2; exit 1; }
if ! done_for emsdk "$emsdk"; then
  rm -rf "$DEV/emsdk"
  git clone -q --depth 1 --branch "$emsdk" https://github.com/emscripten-core/emsdk.git "$DEV/emsdk"
  "$DEV/emsdk/emsdk" install "$emsdk"
  "$DEV/emsdk/emsdk" activate "$emsdk"
  mark emsdk "$emsdk"
fi

at_pin requirements/mkdocs-material.txt > "$DEV/mkdocs-material.txt"
key=$(sha256sum < "$DEV/mkdocs-material.txt")
if ! done_for mkdocs "$key"; then
  rm -rf "$DEV/venv"
  python3 -m venv "$DEV/venv"
  "$DEV/venv/bin/pip" install -q --require-hashes -r "$DEV/mkdocs-material.txt"
  mark mkdocs "$key"
fi

cat > "$DEV/env.sh" <<EOF
# written by tools/dev-setup.sh: the site's build tools on the PATH
source "$DEV/emsdk/emsdk_env.sh" 2> /dev/null
export PATH="$DEV/venv/bin:\$(dirname "\$EMSDK_NODE"):\$PATH"
export SITE_BROWSER_TOOLS="$DEV/browser-tools"
EOF
# shellcheck source=/dev/null
source "$DEV/env.sh"

key=$(sha256sum < site/anthocnet/test/browser-tools/package-lock.json)
if ! done_for browser "$key"; then
  mkdir -p "$DEV/browser-tools"
  cp site/anthocnet/test/browser-tools/package.json site/anthocnet/test/browser-tools/package-lock.json "$DEV/browser-tools/"
  (cd "$DEV/browser-tools" && npm ci --ignore-scripts --no-audit --no-fund \
    && npx --no-install playwright-core install --with-deps chromium)
  mark browser "$key"
fi

# last: only a whole set of tools reaches new shells
line="source \"$DEV/env.sh\""
grep -qxF "$line" "$HOME/.bashrc" 2> /dev/null || echo "$line" >> "$HOME/.bashrc"

echo "ready: emsdk $emsdk, node $(node --version), $(mkdocs --version | cut -d' ' -f1-3), doxygen $(doxygen --version), $(cmake --version | head -1)"
echo "new shells have the tools; in this one: source $DEV/env.sh. Then see $ROOT/docs/development.md"
