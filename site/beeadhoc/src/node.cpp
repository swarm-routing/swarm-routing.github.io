// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

// BeeAdHoc's glue to the browser simulator (ADR-0002): see bee_web/node.h.
// Everything here carries out what the core returned or reports what the
// world saw; no route is chosen and no forager is rated in this file.

#include "bee_web/node.h"

#include <algorithm>
#include <cmath>
#include <map>
#include <span>
#include <utility>

#include "beeadhoc-scout.h"
#include "beeadhoc-swarm.h"
#include "beeadhoc-trailer.h"

namespace bee_web {

namespace core = beeadhoc::core;
using arena_sim::DataPacket;
using arena_sim::DropReason;
using arena_sim::Frame;
using arena_sim::FrameKind;
using swarm::core::kInvalidAddress;
using swarm::core::NodeAddress;
using swarm::core::RouteAction;

namespace {

// Every data packet rides the energy foragers, as in BeeAdHoc's ns-3 adapter.
constexpr core::ForagerType kType = core::ForagerType::Energy;

// The longest route a decoder accepts and the most foragers in a swarm: the
// adapter's own bounds (ns3/model/beeadhoc-header.cc), from the core's Config.
std::size_t maxRouteNodes(const core::Config& c) {
    return static_cast<std::size_t>(std::max(c.maxHops, 1)) + 1;
}

}  // namespace

// --- World ---------------------------------------------------------------------------------

World::World(std::uint64_t seed)
    : arena_sim::World(seed, [this](arena_sim::IHost& host) {
          return std::unique_ptr<arena_sim::IProtocolNode>(new BeeNode(host, config_));
      }) {}

// --- tunables (ADR-0002 item 7) ------------------------------------------------------------

namespace {

// The Config fields a scenario may change: the timings and counts of the
// algorithm that are plain numbers. The bounds guard against a value with no
// meaning; they are not a recommended range. The sizes of the bounded
// structures are not here (golden rule 7), nor piggybackOnTcpAcksOnly: the
// world's data is not TCP.
struct Knob {
    const char* key;
    swarm::core::Time core::Config::* time;
    int core::Config::* count;
    double min;
    double max;
};
const Knob kKnobs[] = {
    {"foragerLifetime", &core::Config::foragerLifetime, nullptr, 0.001, 3600},
    {"scoutResendInterval", &core::Config::scoutResendInterval, nullptr, 0.001, 3600},
    {"maxDances", nullptr, &core::Config::maxDances, 1, 1000},
    {"maxHops", nullptr, &core::Config::maxHops, 1, 64},
};

double read(const core::Config& c, const Knob& k) {
    return k.time ? c.*k.time : static_cast<double>(c.*k.count);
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
        if (k.time) {
            config_.*k.time = value;
        } else {
            if (value != std::floor(value)) return false;  // a count is a whole number
            config_.*k.count = static_cast<int>(value);
        }
        return true;
    }
    return false;
}

// --- BeeNode: the core's ports -------------------------------------------------------------

BeeNode::BeeNode(arena_sim::IHost& host, const core::Config& config)
    : host_(host), config_(config) {}

void BeeNode::schedule(swarm::core::Time delay, std::function<void()> callback) {
    (void)scheduleCancellable(delay, std::move(callback));
}

swarm::core::TimerHandle BeeNode::scheduleCancellable(swarm::core::Time delay,
                                                      std::function<void()> callback) {
    const swarm::core::TimerHandle id = nextTimer_++;
    live_.insert(id);
    host_.schedule(delay, [this, id, fn = std::move(callback)] {
        if (live_.erase(id)) fn();
    });
    return id;
}

void BeeNode::cancel(swarm::core::TimerHandle timer) { live_.erase(timer); }

swarm::core::EnergySnapshot BeeNode::snapshot() const {
    const double left = host_.energyFraction();
    if (std::isnan(left)) return {};  // no battery in this world: the source is unknown
    return {swarm::core::PowerSource::Battery, left};
}

// --- IProtocolNode -------------------------------------------------------------------------

void BeeNode::start() {
    router_.reset(new core::Router(
        host_.id(), config_, *this, *this, *this, *this,
        [this](const core::ScoutDecision& d) {
            if (!d.message) {
                // DiscardPending: the search for d.nextHop gave up.
                if (d.action == RouteAction::DiscardPending) discard(d.nextHop);
                return;
            }
            if (d.action != RouteAction::Broadcast && d.action != RouteAction::Unicast) return;
            const bool forward = d.message->mode == core::ScoutMode::Forward;
            if (host_.up()) ++sent_[forward ? 0 : 1];
            sendControl(d.action == RouteAction::Broadcast ? arena_sim::kBroadcast : d.nextHop,
                        core::encodeScout(*d.message), static_cast<int>(d.message->mode),
                        d.message->ttl);
        },
        [this](NodeAddress dest) { resume(dest); }, this));
    router_->setSwarmSink([this](const core::SwarmDecision& d) {
        if (!d.message || d.action != RouteAction::Unicast) return;
        if (host_.up()) ++sent_[2];
        sendControl(d.nextHop, core::encodeSwarm(*d.message), core::Swarm::kKind,
                    static_cast<int>(d.message->foragers.size()));
    });
}

void BeeNode::originate(const DataPacket& p) { output(p); }

void BeeNode::receive(int from, const Frame& frame) {
    if (frame.kind == FrameKind::Control) {
        const std::span<const std::uint8_t> bytes(frame.bytes);
        // The second byte tells a swarm from a scout (the adapter's RecvControl).
        if (bytes.size() >= 2 && bytes[1] == core::Swarm::kKind) {
            if (const auto swarm =
                    core::decodeSwarm(bytes, maxRouteNodes(config_), config_.swarmSize))
                router_->onSwarm(*swarm, from);
            return;
        }
        if (const auto scout = core::decodeScout(bytes, maxRouteNodes(config_)))
            router_->onScout(*scout, from);
        return;
    }
    const DataPacket& p = frame.data;
    auto trailer = core::decodeTrailer(std::span<const std::uint8_t>(frame.bytes),
                                       maxRouteNodes(config_));
    if (!trailer) {
        host_.dropped(p, DropReason::NoRoute);  // no valid route on the packet
        return;
    }
    if (p.dst == host_.id()) {
        router_->deliverData(*trailer, kType);
        host_.deliver(p, from);
        return;
    }
    const NodeAddress next = router_->forwardData(*trailer);
    if (next == kInvalidAddress) {
        host_.dropped(p, DropReason::NoRoute);
        return;
    }
    sendData(p, next, *trailer);
}

void BeeNode::txFailed(int to, const Frame& frame) {
    // The link to `to` failed: its foragers go, and the packet under it is
    // the adapter's to drop (the core's words for onLinkFailure).
    router_->onLinkFailure(to);
    if (frame.kind == FrameKind::Data) host_.dropped(frame.data, DropReason::NoRoute);
}

void BeeNode::poweredOff() {
    // What the node held is lost. The core has no reset, and its timers keep
    // running while the node is off (the world sends nothing for a node that
    // is off): its foragers age out by their own lifetime, and when it comes
    // back its scout ids go on counting, so neighbours do not take its new
    // scouts for ones they have seen.
    for (const DataPacket& p : held_) host_.dropped(p, DropReason::NodeOff);
    held_.clear();
}

namespace {

// The forager store's const enumeration (swarm-routing/BeeAdHoc#304). A core
// pinned before it has none, and then no route is reported: the compiler
// decides from the pinned core's own header.
template <typename S>
concept HasForagerReader = requires(const S& s) {
    s.forEach([](NodeAddress, core::ForagerType, const core::Forager&) {});
};

// The foragers a node holds, as routes: per destination and first hop, how
// many of its own and how many foreign ones start there. The chance shown is
// the share of the foragers the core draws from that start with that hop:
// ForagerStore::take draws one of the own foragers at random, a foreign one
// only when no own is left (its header's words). A figure for the inspector,
// read by no decision; the draw itself stays the core's.
template <typename S>
void reportForagers(const S& store, arena_sim::Inspector& out) {
    if constexpr (HasForagerReader<S>) {
        struct Count {
            int own = 0, foreign = 0;
        };
        // Destination, then first hop: the store's own order, so the report
        // is deterministic. As many entries as foragers held, at most.
        std::map<std::pair<NodeAddress, NodeAddress>, Count> hops;
        std::map<NodeAddress, Count> totals;
        store.forEach([&](NodeAddress dest, core::ForagerType type, const core::Forager& f) {
            if (type != kType || f.route.empty()) return;  // data rides the energy foragers only
            Count& c = hops[{dest, f.route.front()}];
            Count& t = totals[dest];
            ++(f.own ? c.own : c.foreign);
            ++(f.own ? t.own : t.foreign);
        });
        for (const auto& [key, c] : hops) {
            const Count& t = totals[key.first];
            const double chance = t.own > 0 ? static_cast<double>(c.own) / t.own
                                            : static_cast<double>(c.foreign) / t.foreign;
            if (c.own > 0) out.route(key.first, key.second, chance, c.own, "own");
            if (c.foreign > 0) out.route(key.first, key.second, chance, c.foreign, "foreign");
        }
    }
}

}  // namespace

const bool BeeNode::kTrails = HasForagerReader<core::ForagerStore>;

void BeeNode::inspect(arena_sim::Inspector& out) const {
    out.held(static_cast<int>(held_.size()));
    out.counter("scout", sent_[0]);
    out.counter("backscout", sent_[1]);
    out.counter("swarm", sent_[2]);
    if (router_) reportForagers(router_->foragers(), out);
}

// --- carrying out --------------------------------------------------------------------------

void BeeNode::sendControl(int to, std::vector<std::uint8_t> bytes, int type, int detail) {
    Frame f;
    f.kind = FrameKind::Control;
    f.bytes = std::move(bytes);
    f.type = type;
    f.detail = detail;
    host_.send(to, std::move(f));
}

void BeeNode::output(const DataPacket& p) {
    const core::DataDecision d = router_->routeOutput(p.dst, kType);
    if (!host_.up()) {
        // The core sent a scout for it and that drained the battery: the node
        // went off inside the call, after poweredOff() emptied what it held.
        host_.dropped(p, DropReason::NodeOff);
        return;
    }
    if (d.action == RouteAction::Unicast && !d.route.empty()) {
        sendData(p, d.route.front(), d.trailer);
    } else if (d.action == RouteAction::Queue) {
        // Held for the scout. The oldest goes when the queue is full.
        if (held_.size() >= kQueueLen) {
            host_.dropped(held_.front(), DropReason::QueueTimeout);
            held_.pop_front();
        }
        held_.push_back(p);
        host_.queued(p);
    } else {
        host_.dropped(p, DropReason::NoRoute);  // as many searches are out as the core allows
    }
}

void BeeNode::sendData(DataPacket p, int to, const core::RouteTrailer& trailer) {
    if (--p.ttl <= 0) {
        host_.dropped(p, DropReason::Ttl);
        return;
    }
    Frame f;
    f.kind = FrameKind::Data;
    f.bytes = core::encodeTrailer(trailer);  // the source route travels with the packet
    f.data = p;
    host_.send(to, std::move(f));
}

void BeeNode::resume(NodeAddress dest) {
    // The adapter's Resume: every packet held for `dest` asks the core again,
    // in the order it was held; one the core still queues goes back.
    std::deque<DataPacket> mine;
    for (auto it = held_.begin(); it != held_.end();) {
        if (it->dst == dest) {
            mine.push_back(*it);
            it = held_.erase(it);
        } else {
            ++it;
        }
    }
    for (std::size_t i = 0; i < mine.size(); ++i) {
        if (!host_.up()) {
            // An earlier send drained the battery. These left held_ before
            // poweredOff() ran, so they are lost here, with the node.
            for (; i < mine.size(); ++i) host_.dropped(mine[i], DropReason::NodeOff);
            return;
        }
        output(mine[i]);
    }
}

void BeeNode::discard(NodeAddress dest) {
    for (auto it = held_.begin(); it != held_.end();) {
        if (it->dst == dest) {
            host_.dropped(*it, DropReason::NoRoute);
            it = held_.erase(it);
        } else {
            ++it;
        }
    }
}

}  // namespace bee_web
