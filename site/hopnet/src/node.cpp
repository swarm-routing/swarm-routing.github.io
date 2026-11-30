// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * HOPNET's glue (ADR-0002): hopnet::core::IntraZone and InterZone behind
 * arena_sim::IProtocolNode. See hopnet_web/node.h.
 */
#include "hopnet_web/node.h"

#include <algorithm>
#include <cmath>
#include <span>
#include <utility>

namespace hopnet_web {

namespace core = hopnet::core;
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
          return std::unique_ptr<arena_sim::IProtocolNode>(new HopnetNode(host, config_));
      }) {}

// --- tunables (ADR-0002 item 7) ------------------------------------------------------------

namespace {

// The Config fields a scenario may change: the zone's radius and the rates
// and timings of the algorithm that are plain numbers. The bounds guard
// against a value with no meaning; they are not a recommended range. The
// sizes of the bounded structures are not here (golden rule 7).
struct Knob {
    const char* key;
    double core::Config::* real;
    int core::Config::* count;
    double min;
    double max;
};
const Knob kKnobs[] = {
    {"zoneRadius", nullptr, &core::Config::zoneRadius, 1, 10},
    {"internalAntPeriod", &core::Config::internalAntPeriod, nullptr, 0.001, 3600},
    {"evaporation", &core::Config::evaporation, nullptr, 0.0, 1.0},
    {"beta", &core::Config::beta, nullptr, 0.0, 100.0},
    {"routeLifetime", &core::Config::routeLifetime, nullptr, 0.001, 3600},
};

double read(const core::Config& c, const Knob& k) {
    return k.real ? c.*k.real : static_cast<double>(c.*k.count);
}

}  // namespace

std::vector<arena_sim::Tunable> World::tunables() const {
    const core::Config defaults;
    std::vector<arena_sim::Tunable> out;
    for (const Knob& k : kKnobs)
        out.push_back({k.key, read(config_, k), read(defaults, k), k.min, k.max, {}});
    return out;
}

bool World::setTunable(const std::string& key, double value) {
    if (started()) return false;
    for (const Knob& k : kKnobs) {
        if (key != k.key) continue;
        if (!(value >= k.min && value <= k.max)) return false;  // also refuses NaN
        if (k.real) {
            config_.*k.real = value;
        } else {
            if (value != std::floor(value)) return false;  // a count is a whole number
            config_.*k.count = static_cast<int>(value);
        }
        return true;
    }
    return false;
}

// --- IProtocolNode -------------------------------------------------------------------------

HopnetNode::HopnetNode(arena_sim::IHost& host, const core::Config& config)
    : host_(host), config_(config) {}

void HopnetNode::start() {
    // The adapter's DoInitialize.
    intra_.reset(new core::IntraZone(config_, host_.id(), *this, *this, *this, this));
    inter_.reset(new core::InterZone(config_, *intra_, *this, this));
    // The first internal ant at U[0, period), drawn into a named local.
    const double draw = host_.uniform();
    host_.schedule(draw * config_.internalAntPeriod, [this] { internalAntTick(); });
}

void HopnetNode::internalAntTick() {
    sendAnt(intra_->onInternalAntTimer());
    purgeWaiting();
    host_.schedule(config_.internalAntPeriod, [this] { internalAntTick(); });
}

void HopnetNode::originate(const DataPacket& p) {
    // The adapter's RouteInput for this node's own data.
    Header h;
    h.source = host_.id();
    h.destination = p.dst;
    process(inter_->routeData(h, kInvalidAddress), &p, &h, kInvalidAddress);
}

void HopnetNode::receive(int from, const Frame& frame) {
    const std::span<const std::uint8_t> bytes(frame.bytes);
    if (frame.kind == FrameKind::Control) {
        // The adapter's RecvControl: a malformed ant is dropped.
        const auto ant = core::decode(bytes, config_.maxPathLength);
        if (!ant) return;
        process(inter_->onReceive(*ant, from), nullptr, nullptr, kInvalidAddress);
        return;
    }
    const DataPacket& p = frame.data;
    auto h = core::decodeData(bytes, config_.maxPathLength);
    if (!h || h->destination != p.dst) {
        host_.dropped(p, DropReason::NoRoute);  // no valid HOPNET data header on the packet
        return;
    }
    process(inter_->routeData(*h, from), &p, &*h, from);
}

void HopnetNode::overheard(int /*from*/, const Frame& frame) {
    // The adapter's Overhear: only HOPNET's ants; the core decides what an
    // overheard ant means.
    if (frame.kind != FrameKind::Control) return;
    const auto ant = core::decode(std::span<const std::uint8_t>(frame.bytes), config_.maxPathLength);
    if (ant) inter_->overhear(*ant);
}

void HopnetNode::txFailed(int to, const Frame& frame) {
    // The adapter's OnLinkFailure, then OnDataUndelivered: the core re-routes
    // the packet or starts a local repair.
    intra_->onLinkFailure(to);
    if (frame.kind != FrameKind::Data) return;
    auto h = core::decodeData(std::span<const std::uint8_t>(frame.bytes), config_.maxPathLength);
    if (!h) {
        host_.dropped(frame.data, DropReason::NoRoute);
        return;
    }
    process(inter_->onDataSendFailure(*h, to), &frame.data, &*h, kInvalidAddress);
}

void HopnetNode::poweredOff() {
    // What the node held is lost. The core has no reset: its tables age by
    // their own timers while the node is off (the world sends nothing for it).
    for (const Held& h : waiting_) host_.dropped(h.packet, DropReason::NodeOff);
    waiting_.clear();
}

void HopnetNode::inspect(arena_sim::Inspector& out) const {
    out.held(static_cast<int>(waiting_.size()));
    out.counter("internal", sent_[0]);
    out.counter("external", sent_[1]);
    out.counter("backward", sent_[2]);
    out.counter("notification", sent_[3]);
    out.counter("error", sent_[4]);
}

// --- carrying out --------------------------------------------------------------------------

void HopnetNode::sendAnt(const Decision& d) {
    if (!d.message || (d.action != RouteAction::Unicast && d.action != RouteAction::Broadcast))
        return;
    Frame f;
    f.kind = FrameKind::Control;
    core::encode(*d.message, f.bytes);
    f.type = static_cast<int>(d.message->type);
    f.detail = d.message->hops;
    if (host_.up() && f.type >= 0 && f.type < 5) ++sent_[f.type];
    host_.send(d.action == RouteAction::Broadcast ? arena_sim::kBroadcast : d.nextHop,
               std::move(f));
}

void HopnetNode::process(const core::Outcome& o, const DataPacket* p, Header* header, int from) {
    // The adapter's Process: the decisions in order; a call decides once
    // about the packet in hand.
    bool handled = false;
    for (const Decision& d : o.decisions) {
        switch (d.action) {
        case RouteAction::Broadcast:
            sendAnt(d);
            break;
        case RouteAction::Unicast:
            if (d.message) {
                sendAnt(d);
            } else if (p && header && !handled) {
                sendData(*p, *header, d.nextHop);
                handled = true;
            }
            break;
        case RouteAction::Deliver:
            if (p && !handled) {
                host_.deliver(*p, from);
                handled = true;
            }
            break;
        case RouteAction::Queue:
            if (p && header && !handled) {
                hold(*p, *header, from);
                handled = true;
            }
            break;
        case RouteAction::Drop:
            // In an ant's outcome a Drop is the ant's: nothing to carry out.
            if (p && !handled && !d.message) {
                host_.dropped(*p, DropReason::NoRoute);
                handled = true;
            }
            break;
        case RouteAction::DiscardPending:
            discard(d.nextHop);
            break;
        default:
            break;
        }
    }
    if (o.repairFor != kInvalidAddress) {
        const NodeAddress dest = o.repairFor;
        host_.schedule(o.repairWait, [this, dest] {
            process(inter_->onRepairTimeout(dest), nullptr, nullptr, kInvalidAddress);
        });
    }
    if (o.querySource != kInvalidAddress) {
        const NodeAddress source = o.querySource;
        const std::uint32_t seq = o.querySeq;
        host_.schedule(o.queryWait, [this, source, seq] {
            process(inter_->onQueryDelay(source, seq), nullptr, nullptr, kInvalidAddress);
        });
    }
    if (o.routeReady != kInvalidAddress) resume(o.routeReady);
}

void HopnetNode::sendData(DataPacket p, const Header& header, int next) {
    if (--p.ttl <= 0) {
        host_.dropped(p, DropReason::Ttl);
        return;
    }
    Frame f;
    f.kind = FrameKind::Data;
    core::encode(header, f.bytes);  // HOPNET's data header travels with the packet
    f.data = p;
    host_.send(next, std::move(f));
}

void HopnetNode::hold(const DataPacket& p, const Header& header, int from) {
    // Config::repairBufferCapacity packets, each at most repairBufferTimeout:
    // the oldest goes when it is full (the adapter's Hold).
    if (!host_.up()) {
        // The ant the core sent for it drained the battery: the node went off
        // after poweredOff() emptied what it held.
        host_.dropped(p, DropReason::NodeOff);
        return;
    }
    purgeWaiting();
    if (waiting_.size() >= std::max<std::size_t>(config_.repairBufferCapacity, 1)) {
        host_.dropped(waiting_.front().packet, DropReason::QueueTimeout);
        waiting_.pop_front();
    }
    waiting_.push_back({p, header, from, host_.now()});
    host_.queued(p);
}

void HopnetNode::resume(NodeAddress dest) {
    purgeWaiting();
    std::vector<Held> ready;
    for (auto it = waiting_.begin(); it != waiting_.end();) {
        if (it->header.destination == dest) {
            ready.push_back(std::move(*it));
            it = waiting_.erase(it);
        } else {
            ++it;
        }
    }
    for (Held& h : ready) {
        if (!host_.up()) {
            // An earlier send drained the battery. These left waiting_ before
            // poweredOff() ran, so they are lost here, with the node.
            host_.dropped(h.packet, DropReason::NodeOff);
            continue;
        }
        process(inter_->resume(h.header), &h.packet, &h.header, h.from);
    }
}

void HopnetNode::discard(NodeAddress dest) {
    for (auto it = waiting_.begin(); it != waiting_.end();) {
        if (it->header.destination == dest) {
            host_.dropped(it->packet, DropReason::RepairDiscard);
            it = waiting_.erase(it);
        } else {
            ++it;
        }
    }
}

void HopnetNode::purgeWaiting() {
    while (!waiting_.empty() && host_.now() - waiting_.front().since > config_.repairBufferTimeout) {
        host_.dropped(waiting_.front().packet, DropReason::QueueTimeout);
        waiting_.pop_front();
    }
}

}  // namespace hopnet_web
