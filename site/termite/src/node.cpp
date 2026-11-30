// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * Termite's glue (ADR-0002): termite::core::Router behind
 * arena_sim::IProtocolNode. See termite_web/node.h.
 */
#include "termite_web/node.h"

#include <map>
#include <span>
#include <utility>

namespace termite_web {

namespace core = termite::core;
using arena_sim::DataPacket;
using arena_sim::DropReason;
using arena_sim::Frame;
using arena_sim::FrameKind;
using swarm::core::kInvalidAddress;
using swarm::core::NodeAddress;
using swarm::core::RouteAction;

// --- World ---------------------------------------------------------------------------------

World::World(std::uint64_t seed)
    : arena_sim::World(seed, [this](arena_sim::IHost& host) {
          return std::unique_ptr<arena_sim::IProtocolNode>(new TermiteNode(host, config_));
      }) {}

// --- tunables (ADR-0002 item 7) ------------------------------------------------------------

namespace {

// The Config fields a scenario may change: the rates and timings of the
// algorithm that are plain numbers. The bounds guard against a value with no
// meaning; they are not a recommended range. The sizes of the bounded
// structures are not here (golden rule 7).
struct Knob {
    const char* key;
    double core::Config::* field;
    double min;
    double max;
};
const Knob kKnobs[] = {
    {"decayRate", &core::Config::decayRate, 0.0, 10.0},
    {"sensitivity", &core::Config::sensitivity, 0.0, 100.0},
    {"rreqTimeout", &core::Config::rreqTimeout, 0.001, 3600.0},
    {"helloPeriod", &core::Config::helloPeriod, 0.001, 3600.0},
};

}  // namespace

std::vector<arena_sim::Tunable> World::tunables() const {
    const core::Config defaults;
    std::vector<arena_sim::Tunable> out;
    for (const Knob& k : kKnobs)
        out.push_back({k.key, config_.*k.field, defaults.*k.field, k.min, k.max, {}});
    return out;
}

bool World::setTunable(const std::string& key, double value) {
    if (started()) return false;
    for (const Knob& k : kKnobs) {
        if (key != k.key) continue;
        if (!(value >= k.min && value <= k.max)) return false;  // also refuses NaN
        config_.*k.field = value;
        return true;
    }
    return false;
}

// --- TermiteNode: the core's ports ---------------------------------------------------------

TermiteNode::TermiteNode(arena_sim::IHost& host, const core::Config& config)
    : host_(host), config_(config) {}

void TermiteNode::schedule(swarm::core::Time delay, std::function<void()> callback) {
    (void)scheduleCancellable(delay, std::move(callback));
}

swarm::core::TimerHandle TermiteNode::scheduleCancellable(swarm::core::Time delay,
                                                          std::function<void()> callback) {
    const swarm::core::TimerHandle id = nextTimer_++;
    live_.insert(id);
    host_.schedule(delay, [this, id, fn = std::move(callback)] {
        if (live_.erase(id)) fn();
    });
    return id;
}

void TermiteNode::cancel(swarm::core::TimerHandle timer) { live_.erase(timer); }

// --- termite::core::IRouterOutput ----------------------------------------------------------

void TermiteNode::sendControl(const Decision& d) {
    // A RREQ, RREP, seed or hello reply: Unicast to a one-hop neighbour; a
    // hello: Broadcast. None and Drop send nothing (the adapter's SendControl).
    if (!d.message || (d.action != RouteAction::Unicast && d.action != RouteAction::Broadcast))
        return;
    Frame f;
    f.kind = FrameKind::Control;
    core::encodePacket(*d.message, f.bytes);  // a control packet is the header alone
    f.type = static_cast<int>(d.message->type);
    f.detail = d.message->ttl;
    const int kind = f.type - static_cast<int>(core::PacketType::Hello);
    if (host_.up() && kind >= 0 && kind < 4) ++sent_[kind];
    host_.send(d.action == RouteAction::Broadcast ? arena_sim::kBroadcast : d.nextHop,
               std::move(f));
}

void TermiteNode::release(NodeAddress destination, const std::vector<Decision>& decisions) {
    // The adapter's Release: each held packet takes the next decision of its
    // key (source, destination, message ID), both lists being in hold order.
    std::map<core::PacketKey, std::deque<const Decision*>> byKey;
    for (const Decision& d : decisions) {
        if (d.message) byKey[core::keyOf(*d.message)].push_back(&d);
    }
    std::deque<Held> mine;
    for (auto it = held_.begin(); it != held_.end();) {
        if (it->header.destination == destination) {
            mine.push_back(*it);
            it = held_.erase(it);
        } else {
            ++it;
        }
    }
    for (const Held& h : mine) {
        if (!host_.up()) {
            // An earlier send drained the battery. These left held_ before
            // poweredOff() ran, so they are lost here, with the node.
            host_.dropped(h.packet, DropReason::NodeOff);
            continue;
        }
        const Decision* decision = nullptr;
        const auto it = byKey.find(core::keyOf(h.header));
        if (it != byKey.end() && !it->second.empty()) {
            decision = it->second.front();
            it->second.pop_front();
        }
        if (!decision || decision->action != RouteAction::Unicast || !decision->message) {
            // Dropped by the core (the TTL, a dead end), or no longer held by it.
            host_.dropped(h.packet, DropReason::NoRoute);
            continue;
        }
        sendData(h.packet, *decision->message, h.arrival);
    }
}

void TermiteNode::discard(NodeAddress destination, std::size_t /*count*/) {
    // The route request timed out: what is held for `destination` is lost.
    for (auto it = held_.begin(); it != held_.end();) {
        if (it->header.destination == destination) {
            host_.dropped(it->packet, DropReason::QueueTimeout);
            it = held_.erase(it);
        } else {
            ++it;
        }
    }
}

// --- IProtocolNode -------------------------------------------------------------------------

void TermiteNode::start() {
    router_.reset(new core::Router(host_.id(), config_, *this, *this));
    router_->setObserver(this);
    router_->setOutput(this);
    router_->start();
}

void TermiteNode::originate(const DataPacket& p) {
    // The adapter's RouteInput for this node's own data.
    const Decision d = router_->originate(p.dst);
    const Header in{core::PacketType::Data, host_.id()};
    carry(d, d.message ? *d.message : in, p, kInvalidAddress);
}

void TermiteNode::receive(int from, const Frame& frame) {
    const auto h = core::decodePacket(std::span<const std::uint8_t>(frame.bytes));
    if (frame.kind == FrameKind::Control) {
        // The adapter's RecvControl: data never comes this way.
        if (!h || h->type == core::PacketType::Data) return;
        sendControl(router_->onReceive(*h));
        return;
    }
    const DataPacket& p = frame.data;
    if (!h || h->destination != p.dst) {
        host_.dropped(p, DropReason::NoRoute);  // no valid Termite header on the packet
        return;
    }
    carry(router_->onReceive(*h), *h, p, from);
}

void TermiteNode::overheard(int /*from*/, const Frame& frame) {
    // The adapter's Overhear: a frame addressed to another node deposits
    // once and is never forwarded.
    const auto h = core::decodePacket(std::span<const std::uint8_t>(frame.bytes));
    if (!h || h->nextHop == router_->self()) return;
    router_->onReceive(*h);
}

void TermiteNode::txFailed(int to, const Frame& frame) {
    // The adapter's OnLinkFailure, then OnDataUndelivered: the failed
    // neighbour's row goes, and the core may send the data another way.
    router_->onLinkLost(to);
    if (frame.kind != FrameKind::Data) return;
    const auto sent = core::decodePacket(std::span<const std::uint8_t>(frame.bytes));
    if (!sent) {
        host_.dropped(frame.data, DropReason::NoRoute);
        return;
    }
    // The link the packet came in on travels with the frame (its host tag).
    const Decision d = router_->onUndelivered(*sent, frame.tagNode);
    if (d.action != RouteAction::Unicast || !d.message) {
        host_.dropped(frame.data, DropReason::NoRoute);  // a dead end: lost
        return;
    }
    sendData(frame.data, *d.message, frame.tagNode);
}

void TermiteNode::poweredOff() {
    // What the node held is lost. The core has no reset: its table decays on
    // its own timer while the node is off (the world sends nothing for it).
    for (const Held& h : held_) host_.dropped(h.packet, DropReason::NodeOff);
    held_.clear();
}

void TermiteNode::inspect(arena_sim::Inspector& out) const {
    out.held(static_cast<int>(held_.size()));
    out.counter("hello", sent_[0]);
    out.counter("seed", sent_[1]);
    out.counter("rreq", sent_[2]);
    out.counter("rrep", sent_[3]);
    if (!router_) return;
    // Every cell of the core's table, read through its const readers: the
    // pheromone toward a destination over a neighbour. No chance is stated:
    // eq. 4.3 leaves out the link a packet arrived on, so it differs by packet.
    const swarm::core::PheromoneTable& table = router_->table();
    for (const NodeAddress dest : table.destinations()) {
        table.forEach(dest, [&](const swarm::core::PheromoneTable::Entry& e) {
            out.route(dest, e.neighbor, 0.0, e.value, "trail");
        });
    }
}

// --- carrying out --------------------------------------------------------------------------

void TermiteNode::carry(const Decision& d, const Header& in, const DataPacket& p, int arrival) {
    // The adapter's Carry.
    if (!host_.up()) {
        // The battery ended inside the core's call: the route request it sent
        // for this packet, or the held packets a frame heard just released
        // (release() runs before onReceive() returns), was the last thing
        // this node sent. An off node delivers, forwards and holds nothing.
        if (d.action != RouteAction::None) host_.dropped(p, DropReason::NodeOff);
        return;
    }
    switch (d.action) {
    case RouteAction::Unicast:
        if (d.message) sendData(p, *d.message, arrival);
        return;
    case RouteAction::Deliver:
        host_.deliver(p, arrival);
        return;
    case RouteAction::None:
        return;  // a frame the core only learns from
    case RouteAction::Queue:
        // Held with the header the core holds, until release() or discard().
        // The core bounds how many (Config::heldCapacity): it drops, not holds, past that.
        held_.push_back({d.message ? *d.message : in, p, arrival});
        host_.queued(p);
        return;
    default:
        // Drop: a full held buffer, the TTL, a dead end, a duplicate.
        host_.dropped(p, DropReason::NoRoute);
        return;
    }
}

void TermiteNode::sendData(DataPacket p, const Header& header, int arrival) {
    if (!host_.up()) {
        // Every path that sends data ends here (carry, release, txFailed):
        // the world still transmits a data frame for a node that is off.
        host_.dropped(p, DropReason::NodeOff);
        return;
    }
    if (--p.ttl <= 0) {
        host_.dropped(p, DropReason::Ttl);
        return;
    }
    Frame f;
    f.kind = FrameKind::Data;
    core::encodePacket(header, f.bytes);  // the Termite header travels with every packet
    f.data = p;
    f.tagNode = arrival;  // for onUndelivered, should this hop fail
    host_.send(header.nextHop, std::move(f));
}

}  // namespace termite_web
