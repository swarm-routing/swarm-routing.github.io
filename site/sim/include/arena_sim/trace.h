// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Copyright (C) 2026 Daniel Henrique Joppi
// SPDX-License-Identifier: GPL-2.0-only

/**
 * One traced run, the same for every protocol's parity runner (ADR-0002
 * item 6): a world is started, run half way, a node is switched off and
 * another dragged, the first comes back at three quarters, and the run ends;
 * the trace is the header, every event and the flows' totals.
 */
#ifndef ARENA_SIM_TRACE_H
#define ARENA_SIM_TRACE_H

#include <cstdio>
#include <string>
#include <vector>

#include "arena_sim/world.h"

namespace arena_sim {

/// Run the built world `w` for `seconds` and return its trace. `halfWay`, if
/// given, runs with the interactions; `batteries` appends each node's battery.
/// `frames`: see World::formatEvent.
template <typename WorldT>
std::vector<std::string> traceRun(WorldT& w, double seconds, bool frames,
                                  void (*halfWay)(WorldT&) = nullptr, bool batteries = false) {
    std::vector<std::string> out;
    char line[160];
    w.start();
    std::snprintf(line, sizeof line, "nodes=%d", w.nodeCount());
    out.push_back(line);
    const double half = seconds / 2;
    w.advanceTo(half);
    w.setNodeUp(1, false);
    const Vec3 p = w.position(2);
    w.moveNode(2, p.x + 120, p.y, p.z);
    if (halfWay) halfWay(w);
    w.advanceTo(half + seconds / 4);
    w.setNodeUp(1, true);
    w.advanceTo(seconds);
    for (const LogEvent& e : w.log()) out.push_back(World::formatEvent(e, frames));
    for (std::size_t i = 0; i < w.flows().size(); ++i) {
        const Flow& fl = w.flows()[i];
        std::snprintf(line, sizeof line, "# flow %zu %d->%d sent=%d delivered=%d delaySum=%.9g", i,
                      fl.src, fl.dst, fl.sent, fl.delivered, fl.delaySum);
        out.push_back(line);
    }
    if (batteries) {
        for (int n = 0; n < w.nodeCount(); ++n) {
            std::snprintf(line, sizeof line, "# battery %d left=%.9g", n, w.batteryLeft(n));
            out.push_back(line);
        }
    }
    return out;
}

}  // namespace arena_sim

#endif  // ARENA_SIM_TRACE_H
