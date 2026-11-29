// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Daniel Henrique Joppi

/**
 * The built-in scenarios are the world's (arena_sim/scenarios.h): the same
 * for every protocol. This header keeps the names this adapter's callers use.
 */
#ifndef AHN_WEB_SCENARIOS_H
#define AHN_WEB_SCENARIOS_H

#include "ahn_web/sim.h"
#include "arena_sim/scenarios.h"

namespace ahn_web {

using arena_sim::buildScenario;
using arena_sim::scenarioNames;

}  // namespace ahn_web

#endif  // AHN_WEB_SCENARIOS_H
