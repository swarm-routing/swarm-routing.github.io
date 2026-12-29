#!/usr/bin/env bash
# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: MIT OR GPL-2.0-only
# The Chromium of the pinned playwright-core and its system packages, for CI.
# `playwright-core install --with-deps` runs a plain `apt-get update`, which
# reports a broken mirror as success; here any error fails it, and it is tried
# three times (golden rule 8).
#
# Usage: tools/install-chromium.sh   (where playwright-core is installed)
set -euo pipefail
echo 'APT::Update::Error-Mode "any";' | sudo tee /etc/apt/apt.conf.d/99-update-error-any > /dev/null
for i in 1 2 3; do
  npx --no-install playwright-core install --with-deps chromium && exit 0
  [[ $i == 3 ]] || sleep $((i * 15))
done
exit 1
