// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * Termite's glue against the recording host (arena_sim/test_host.h, #443).
 *
 * First the case no world reaches (#442): Termite's core releases the packets
 * it holds inside onReceive(), before it returns the decision for the frame
 * just heard. When a released frame is the node's last (the host turns off
 * while sending it), the decision that comes back must not be carried out: an
 * off node delivers nothing and sends no more data; the packet is reported as
 * lost with the node (NodeOff).
 *
 * Then the sweep every glue gets: on a line of four nodes, and on a diamond
 * whose link breaks so that sends fail, Termite's own core runs, and each node
 * in turn goes off while it sends each of its frames.
 *
 * Usage: termite-web-glue-test   (exit 0: every check passed; tools/protocol_parity.sh runs it)
 */
#include <cstdio>
#include <memory>

#include "arena_sim/test_host.h"
#include "termite_web/node.h"

namespace {

using arena_sim::DataPacket;
using arena_sim::DropReason;
using arena_sim::Frame;
using arena_sim::FrameKind;
using arena_sim::test::RecordingHost;
namespace core = termite::core;

const core::Config kConfig;  // the core's defaults; the nodes keep a reference

int failed = 0;
void check(const char* name, bool ok) {
    if (!ok) ++failed;
    std::printf("%s %s\n", ok ? "ok  " : "FAIL", name);
}

/// Node 1 holds a packet for node 5, then hears a data frame from node 5
/// addressed to itself: the core learns the way to 5, releases the held
/// packet, and returns Deliver for the frame. `dies`: the released frame is
/// the node's last.
RecordingHost run(bool dies) {
    RecordingHost host(1);
    termite_web::TermiteNode node(host, kConfig);
    host.node = &node;
    node.start();

    DataPacket out;
    out.flow = 0;
    out.src = 1;
    out.dst = 5;
    out.ttl = 16;
    node.originate(out);  // no route: a route request goes out, the packet is held

    core::PacketHeader h;
    h.type = core::PacketType::Data;
    h.source = 5;
    h.destination = 1;
    h.previousHop = 5;
    h.nextHop = 1;
    h.messageId = 1;
    h.ttl = 16;
    Frame in;
    in.kind = FrameKind::Data;
    core::encodePacket(h, in.bytes);
    in.data.flow = 1;
    in.data.src = 5;
    in.data.dst = 1;
    in.data.ttl = 16;

    if (dies) {  // the next data frame empties the battery
        host.dataOnly = true;
        host.offAtSend = host.sends + 1;
    }
    node.receive(5, in);
    host.node = nullptr;  // the node goes out of scope here
    return host;
}

}  // namespace

int main() {
    const RecordingHost stays = run(false);
    check("held, then released: the packet for 5 was held and went out when 5 was heard",
          stays.before.queued == 1 && stays.before.dataSent == 1);
    check("a node that stays on delivers the frame it was sent", stays.before.delivered == 1 && stays.before.drops.empty());

    const RecordingHost dies = run(true);
    check("the released frame was the node's last, and no data frame followed it",
          dies.before.dataSent == 1 && dies.after.dataSent == 0 && !dies.on);
    check("an off node delivers nothing", dies.before.delivered + dies.after.delivered == 0);
    check("the frame it was sent is lost with the node (NodeOff)",
          dies.after.drops.size() == 1 && dies.after.drops[0] == DropReason::NodeOff);

    failed += arena_sim::test::sweepAll("Termite", [](arena_sim::IHost& host, int) {
        return std::unique_ptr<arena_sim::IProtocolNode>(new termite_web::TermiteNode(host, kConfig));
    });

    std::printf(failed ? "termite glue: FAIL (%d)\n" : "termite glue: PASS\n", failed);
    return failed ? 1 : 0;
}
