// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * BeeAdHoc's glue against the recording host (arena_sim/test_host.h, #443): on a
 * line of four nodes, and on a diamond whose link breaks so that sends fail,
 * BeeAdHoc's own core runs, and each node in turn goes off while it sends each of
 * its frames. However the core's call that sent it goes on, an off node must
 * deliver nothing, send no data and hold no packet.
 *
 * Usage: beeadhoc-web-glue-test   (exit 0: every check passed; tools/protocol_parity.sh runs it)
 */
#include <cstdio>
#include <memory>

#include "arena_sim/test_host.h"
#include "bee_web/node.h"

int main() {
    static const beeadhoc::core::Config config;  // the core's defaults; the nodes keep a reference
    const int failed = arena_sim::test::sweepAll("BeeAdHoc", [](arena_sim::IHost& host, int) {
        return std::unique_ptr<arena_sim::IProtocolNode>(new bee_web::BeeNode(host, config));
    });
    std::printf(failed ? "beeadhoc glue: FAIL (%d)\n" : "beeadhoc glue: PASS\n", failed);
    return failed ? 1 : 0;
}
