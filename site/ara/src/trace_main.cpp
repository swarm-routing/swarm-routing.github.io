// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * ara-web-trace: run every built-in scenario with ARA at every node for a
 * fixed time and print the full event log, as ahn-web-trace does for
 * AntHocNet (ADR-0002 item 6): the same scenarios, seeds and interactions.
 * The parity gate (tools/protocol_parity.sh) builds this natively and with
 * Emscripten and requires byte-identical output.
 *
 * Usage: ara-web-trace [--frames] [seconds=60] [seed=1]
 *        --frames: print each frame's length and a hash of its bytes in place
 *        of what the protocol decoded from it (ADR-0002 item 3)
 *        ara-web-trace --decode   (hex ant bytes per stdin line -> the X-ray's
 *                                  JSON; site/ara/test/module.test.mjs)
 */
#include <cstdint>
#include <vector>

#include "ara_web/node.h"
#include "ara_web/xray.h"
#include "arena_sim/trace.h"

int main(int argc, char** argv) {
    return arena_sim::traceMain<ara_web::World>(
        argc, argv, [](const std::vector<std::uint8_t>& bytes) { return ara_web::antJson(bytes); });
}
