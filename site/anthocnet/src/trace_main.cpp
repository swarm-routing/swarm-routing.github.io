// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Daniel Henrique Joppi

/**
 * ahn-web-trace: run every built-in scenario for a fixed time and print the
 * full event log -- every ant and data transmission, reception, route change,
 * queue and drop, with simulated time. The parity gate (web/test/parity.sh)
 * builds this natively and with Emscripten and requires byte-identical output:
 * the browser runs the same core, deciding the same things, as native. After
 * the scenarios come the campaign's upgrades and level 5.3's cut link (#376),
 * each on the world it is played in.
 *
 * Usage: ahn-web-trace [--frames] [seconds=60] [seed=1]
 *        --frames: print each frame's length and a hash of its bytes in place
 *        of what the protocol decoded from it (ADR-0002 item 3), so two builds
 *        agree only if every byte on the air is the same
 *        ahn-web-trace --decode   (hex ant bytes per stdin line -> the X-ray's
 *                                  JSON, #637; web/test/xray.test.mjs)
 */
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <vector>
#include <string>

#include "ahn_web/scenarios.h"
#include "ahn_web/sim.h"
#include "ahn_web/xray.h"

namespace {

/// One traced run's variation on a built-in scenario (#376).
struct Feature {
    const char* name = "";
    const char* scenario = "";
    void (*before)(ahn_web::World&) = nullptr;   ///< before start(): config, metric
    void (*halfWay)(ahn_web::World&) = nullptr;  ///< with the interactions, half way
    bool batteries = false;                      ///< print batteryLeft per node
};

/// Run `name` for `seconds` and return the trace: the header, every event,
/// the flows' totals. Half way a node is switched off and another dragged,
/// then the first comes back, so the interaction paths are traced too.
std::vector<std::string> run(const std::string& name, double seconds, unsigned long long seed,
                             const Feature& f, bool frames) {
    std::vector<std::string> out;
    char line[160];
    ahn_web::World w(seed);
    ahn_web::buildScenario(w, name);
    if (f.before) f.before(w);
    w.start();
    std::snprintf(line, sizeof line, "nodes=%d", w.nodeCount());
    out.push_back(line);
    const double half = seconds / 2;
    w.advanceTo(half);
    w.setNodeUp(1, false);
    const ahn_web::Vec3 p = w.position(2);
    w.moveNode(2, p.x + 120, p.y, p.z);
    if (f.halfWay) f.halfWay(w);
    w.advanceTo(half + seconds / 4);
    w.setNodeUp(1, true);
    w.advanceTo(seconds);
    for (const ahn_web::LogEvent& e : w.log()) out.push_back(ahn_web::World::formatEvent(e, frames));
    for (std::size_t i = 0; i < w.flows().size(); ++i) {
        const ahn_web::Flow& fl = w.flows()[i];
        std::snprintf(line, sizeof line, "# flow %zu %d->%d sent=%d delivered=%d delaySum=%.9g", i,
                      fl.src, fl.dst, fl.sent, fl.delivered, fl.delaySum);
        out.push_back(line);
    }
    if (f.batteries) {
        for (int n = 0; n < w.nodeCount(); ++n) {
            std::snprintf(line, sizeof line, "# battery %d left=%.9g", n, w.batteryLeft(n));
            out.push_back(line);
        }
    }
    return out;
}

void emit(const std::string& label, unsigned long long seed, const std::vector<std::string>& t) {
    std::printf("## scenario %s seed=%llu %s\n", label.c_str(), seed, t[0].c_str());
    for (std::size_t i = 1; i < t.size(); ++i) std::printf("%s\n", t[i].c_str());
}

}  // namespace

int main(int argc, char** argv) {
    if (argc > 1 && std::strcmp(argv[1], "--decode") == 0) {
        std::string line;
        while (std::getline(std::cin, line)) {
            std::vector<std::uint8_t> bytes;
            for (std::size_t i = 0; i + 1 < line.size(); i += 2) {
                bytes.push_back(static_cast<std::uint8_t>(
                    std::strtoul(line.substr(i, 2).c_str(), nullptr, 16)));
            }
            std::printf("%s\n", ahn_web::antJson(bytes).c_str());
        }
        return 0;
    }
    const bool frames = argc > 1 && std::strcmp(argv[1], "--frames") == 0;
    if (frames) {
        --argc;
        ++argv;
    }
    const double seconds = argc > 1 ? std::strtod(argv[1], nullptr) : 60.0;
    const unsigned long long seed = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 1ULL;
    for (const std::string& name : ahn_web::scenarioNames()) {
        emit(name, seed, run(name, seconds, seed, Feature{}, frames));
    }
    // #376: what the campaign's upgrades and level 5.3's hazard switch on, on
    // the worlds they are played in. Each prints the same event log, plus
    // whether it differs from the plain world: a knob that changes nothing
    // would prove nothing.
    constexpr double kPi = 3.141592653589793, kLight = 299792458.0;
    const Feature features[] = {
        // Look-ahead (#574, ADR-0025): upgrades.js 'lookahead'.
        {"lookahead", "vanet",
         [](ahn_web::World& w) {
             w.setTunable("shareKinematics", 1);
             w.setTunable("enableLinkLifetime", 1);
             w.setTunable("linkLifetimeRange", 250);
         },
         nullptr, false},
        // Long-haul (#205): T_hop is the shell's in-plane ISL delay (8 slots at
        // 1200 km), as upgrades.js 'longhaul' computes it; then an ISL link is
        // cut half way (level 5.3's hazard).
        {"longhaul+cut", "satellite",
         [](ahn_web::World& w) {
             w.setTunable("hopTimeSec", 2 * (6.371e6 + 1.2e6) * ahn_web::detSin(kPi / 8) / kLight);
         },
         [](ahn_web::World& w) { w.cutIslLink(0, 1); }, false},
        // Battery saver (#145): the energy link metric over the forest's batteries.
        {"energy", "forest", [](ahn_web::World& w) { w.setLinkMetric("energy"); }, nullptr, true},
    };
    for (const Feature& f : features) {
        // The control prints what the feature run prints (the batteries too),
        // so the two differ only when the feature changed the simulation.
        Feature control;
        control.batteries = f.batteries;
        const std::vector<std::string> plain = run(f.scenario, seconds, seed, control, frames);
        const std::vector<std::string> with = run(f.scenario, seconds, seed, f, frames);
        emit(std::string(f.scenario) + "+" + f.name, seed, with);
        std::printf("# feature %s live=%d\n", f.name, plain != with ? 1 : 0);
    }
    return 0;
}
