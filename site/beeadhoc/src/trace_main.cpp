// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * beeadhoc-web-trace: run every built-in scenario with BeeAdHoc at every node for
 * a fixed time and print the full event log, as ahn-web-trace does for
 * AntHocNet (ADR-0002 item 6): the same scenarios, seeds and interactions.
 * The parity gate (tools/protocol_parity.sh) builds this natively and with
 * Emscripten and requires byte-identical output.
 *
 * Usage: beeadhoc-web-trace [--frames] [seconds=60] [seed=1]
 *        --frames: print each frame's length and a hash of its bytes in place
 *        of what the protocol decoded from it (ADR-0002 item 3)
 *        beeadhoc-web-trace --decode   (hex scout or swarm bytes per stdin
 *        line -> the X-ray's JSON, what the module's decode() returns)
 */
#include <cstdint>
#include <vector>

#include "arena_sim/trace.h"
#include "bee_web/node.h"
#include "bee_web/xray.h"

int main(int argc, char** argv) {
    return arena_sim::traceMain<bee_web::World>(
        argc, argv, [](const std::vector<std::uint8_t>& bytes) { return bee_web::beeJson(bytes); });
}
