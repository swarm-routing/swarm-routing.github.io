// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * Termite's glue against a host made here, for what no world reaches: a
 * battery that ends inside one call of the core.
 *
 * Termite's core releases the packets it holds inside onReceive(), before it
 * returns the decision for the frame just heard. When a released frame is the
 * node's last (the host turns off while sending it), the decision that comes
 * back must not be carried out: an off node delivers nothing and sends no
 * more data; the packet is reported as lost with the node (NodeOff).
 *
 * Usage: termite-web-glue-test   (exit 0: every check passed)
 */
#include <cstdio>
#include <functional>
#include <vector>

#include "termite_web/node.h"

namespace {

using arena_sim::DataPacket;
using arena_sim::DropReason;
using arena_sim::Frame;
using arena_sim::FrameKind;
namespace core = termite::core;

/// A host that records what the glue asks of it, and can lose its battery
/// while it sends its next data frame, as arena_sim::World does.
struct Host final : arena_sim::IHost {
    arena_sim::IProtocolNode* node = nullptr;
    bool on = true;
    bool dieOnDataSend = false;
    int dataSent = 0, controlSent = 0, delivered = 0, queuedCount = 0;
    std::vector<DropReason> drops;

    int id() const override { return 1; }
    double now() const override { return 0.0; }
    bool up() const override { return on; }
    double uniform() override { return 0.5; }
    int uniformInt(int) override { return 0; }
    double jitter() override { return 0.0; }
    void schedule(double, std::function<void()>) override {}  // no timer runs here
    void scheduleAt(double, std::function<void()>) override {}
    void send(int, Frame frame) override {
        if (frame.kind == FrameKind::Control) {
            ++controlSent;
            return;
        }
        ++dataSent;
        if (dieOnDataSend && on) {
            on = false;  // this frame emptied the battery
            node->poweredOff();
        }
    }
    void deliver(const DataPacket&, int) override { ++delivered; }
    void dropped(const DataPacket&, DropReason reason) override { drops.push_back(reason); }
    void queued(const DataPacket&) override { ++queuedCount; }
    void routeChanged(int, int, bool) override {}
    double energyFraction() const override { return 1.0; }
    bool kinematics(arena_sim::Kinematics&) const override { return false; }
};

int failed = 0;
void check(const char* name, bool ok) {
    if (!ok) ++failed;
    std::printf("%s %s\n", ok ? "ok  " : "FAIL", name);
}

/// Node 1 holds a packet for node 5, then hears a data frame from node 5
/// addressed to itself: the core learns the way to 5, releases the held
/// packet, and returns Deliver for the frame. `dies`: the released frame is
/// the node's last.
Host run(bool dies) {
    Host host;
    const core::Config config;
    termite_web::TermiteNode node(host, config);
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

    host.dieOnDataSend = dies;
    node.receive(5, in);
    return host;
}

}  // namespace

int main() {
    const Host stays = run(false);
    check("held, then released: the packet for 5 was held and went out when 5 was heard",
          stays.queuedCount == 1 && stays.dataSent == 1);
    check("a node that stays on delivers the frame it was sent", stays.delivered == 1 && stays.drops.empty());

    const Host dies = run(true);
    check("the released frame was the node's last", dies.dataSent == 1 && !dies.on);
    check("an off node delivers nothing", dies.delivered == 0);
    check("the frame it was sent is lost with the node (NodeOff)",
          dies.drops.size() == 1 && dies.drops[0] == DropReason::NodeOff);

    std::printf(failed ? "termite glue: FAIL (%d)\n" : "termite glue: PASS\n", failed);
    return failed ? 1 : 0;
}
