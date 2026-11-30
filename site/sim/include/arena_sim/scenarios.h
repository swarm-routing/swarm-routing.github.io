// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Copyright (C) 2026 Daniel Henrique Joppi
// SPDX-License-Identifier: GPL-2.0-only

/**
 * Built-in teaching scenarios: one per network family, shaped like the repo's
 * presets but scaled down to what reads well on a screen. They change the
 * scenario only -- mobility, channel, size, traffic -- never a protocol's
 * Config (AntHocNet ADR-0019), so every protocol plays the same worlds
 * (ADR-0002). Each protocol's parity test runs every one of them.
 */
#ifndef ARENA_SIM_SCENARIOS_H
#define ARENA_SIM_SCENARIOS_H

#include <string>
#include <vector>

#include "arena_sim/world.h"

namespace arena_sim {

/// Names accepted by buildScenario(), in display order.
std::vector<std::string> scenarioNames();

/// Populate an empty World with the named scenario. Returns false if unknown.
bool buildScenario(World& w, const std::string& name);

}  // namespace arena_sim

#endif  // ARENA_SIM_SCENARIOS_H
