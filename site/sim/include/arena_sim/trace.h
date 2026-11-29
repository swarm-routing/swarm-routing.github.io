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

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

#include "arena_sim/scenarios.h"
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

/// A protocol's parity runner, whole (its main() returns this):
///   <runner> [--frames] [seconds=60] [seed=1]   every built-in scenario, traced
///   <runner> --decode                           hex control bytes per stdin line -> `decode`'s
///                                               text per line (the X-ray's JSON, for the
///                                               module test to compare with the page's)
/// `WorldT` is the glue's World (built from a seed); `decode` reads one
/// control frame's bytes with the protocol's own codec.
template <typename WorldT, typename Decode>
int traceMain(int argc, char** argv, Decode decode) {
    if (argc > 1 && std::strcmp(argv[1], "--decode") == 0) {
        std::string line;
        while (std::getline(std::cin, line)) {
            // Whole bytes in hex, or the line is no message.
            if (line.size() % 2 != 0 ||
                line.find_first_not_of("0123456789abcdefABCDEF") != std::string::npos) {
                std::printf("{\"ok\":false}\n");
                continue;
            }
            std::vector<std::uint8_t> bytes;
            for (std::size_t i = 0; i + 1 < line.size(); i += 2) {
                bytes.push_back(static_cast<std::uint8_t>(
                    std::strtoul(line.substr(i, 2).c_str(), nullptr, 16)));
            }
            std::printf("%s\n", decode(bytes).c_str());
        }
        return 0;
    }
    const bool frames = argc > 1 && std::strcmp(argv[1], "--frames") == 0;
    if (frames) {
        --argc;
        ++argv;
    }
    const double seconds = argc > 1 ? std::strtod(argv[1], nullptr) : 60.0;
    if (!std::isfinite(seconds) || seconds <= 0) {
        // A run of no length traces nothing, and one of infinite length never ends.
        std::fprintf(stderr, "%s: the run's seconds must be a positive number, not '%s'\n", argv[0],
                     argv[1]);
        return 2;
    }
    const unsigned long long seed = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 1ULL;
    for (const std::string& name : scenarioNames()) {
        WorldT w(seed);
        buildScenario(w, name);
        const std::vector<std::string> t = traceRun(w, seconds, frames);
        std::printf("## scenario %s seed=%llu %s\n", name.c_str(), seed, t[0].c_str());
        for (std::size_t i = 1; i < t.size(); ++i) std::printf("%s\n", t[i].c_str());
    }
    return 0;
}

}  // namespace arena_sim

#endif  // ARENA_SIM_TRACE_H
