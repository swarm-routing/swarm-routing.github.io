// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * hopnet-web-trace: run every built-in scenario with HOPNET at every node for
 * a fixed time and print the full event log, as ahn-web-trace does for
 * AntHocNet (ADR-0002 item 6): the same scenarios, seeds and interactions.
 * The parity gate (tools/protocol_parity.sh) builds this natively and with
 * Emscripten and requires byte-identical output.
 *
 * Usage: hopnet-web-trace [--frames] [seconds=60] [seed=1]
 *        --frames: print each frame's length and a hash of its bytes in place
 *        of what the protocol decoded from it (ADR-0002 item 3)
 *        hopnet-web-trace --decode   (hex ant bytes per stdin line -> the
 *        X-ray's JSON, what the module's decode() returns)
 */
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

#include "arena_sim/scenarios.h"
#include "arena_sim/trace.h"
#include "hopnet_web/node.h"
#include "hopnet_web/xray.h"

int main(int argc, char** argv) {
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
            std::printf("%s\n", hopnet_web::antJson(bytes).c_str());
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
    for (const std::string& name : arena_sim::scenarioNames()) {
        hopnet_web::World w(seed);
        arena_sim::buildScenario(w, name);
        const std::vector<std::string> t = arena_sim::traceRun(w, seconds, frames);
        std::printf("## scenario %s seed=%llu %s\n", name.c_str(), seed, t[0].c_str());
        for (std::size_t i = 1; i < t.size(); ++i) std::printf("%s\n", t[i].c_str());
    }
    return 0;
}
