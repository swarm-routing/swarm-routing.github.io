// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

// ARA's glue to the browser simulator (ADR-0002): see ara_web/node.h.
// Everything here carries out what the core returned or reports what the
// world saw; no next hop is chosen and no route is scored in this file.

#include "ara_web/node.h"

#include <concepts>
#include <span>
#include <utility>

#include "ara-ant.h"

namespace ara_web {

namespace core = ara::core;
using arena_sim::DataPacket;
using arena_sim::DropReason;
using arena_sim::Frame;
using arena_sim::FrameKind;
using swarm::core::kInvalidAddress;
using swarm::core::NodeAddress;
using swarm::core::RouteAction;

namespace {

// Fidelity "Data packet 'sequence number' used for duplicate detection": the
// key (source, destination, IP protocol, IP identification). A flow stands
// for the protocol and a packet's number in it for the identification, both
// truncated as the IP fields are.
core::DataKey keyOf(const DataPacket& p) {
    return core::DataKey{p.src, p.dst, static_cast<std::uint8_t>(p.flow),
                         static_cast<std::uint16_t>(p.seq)};
}

DataFlag flagOf(const Frame& f) {
    if (f.bytes.size() != 1 || f.bytes[0] > static_cast<std::uint8_t>(DataFlag::Backtrack))
        return DataFlag::None;
    return static_cast<DataFlag>(f.bytes[0]);
}

}  // namespace

// --- World ---------------------------------------------------------------------------------

World::World(std::uint64_t seed)
    : arena_sim::World(seed, [this](arena_sim::IHost& host) {
          return std::unique_ptr<arena_sim::IProtocolNode>(new AraNode(host, config_));
      }) {}

// --- tunables (ADR-0002 item 7) ------------------------------------------------------------

namespace {

// The Config fields a scenario may change: the paper's parameters and the one
// switch that needs nothing of the glue. Buffering during discovery and data
// carried in a FANT are not here: both need the adapter to hold packets, which
// this glue does not do. The bounds guard against a value with no meaning;
// they are not a recommended range.
struct Knob {
    const char* key;
    double core::Config::* number;
    bool core::Config::* flag;
    double min;
    double max;
};
const Knob kKnobs[] = {
    {"evaporationRate", &core::Config::evaporationRate, nullptr, 0, 1},
    {"evaporationPeriod", &core::Config::evaporationPeriod, nullptr, 0.001, 3600},
    {"deposit", &core::Config::deposit, nullptr, 0, 1000},
    {"discoveryTimeout", &core::Config::discoveryTimeout, nullptr, 0.001, 3600},
    {"statisticalPathSelection", nullptr, &core::Config::statisticalPathSelection, 0, 1},
};

double read(const core::Config& c, const Knob& k) {
    return k.number ? c.*k.number : (c.*k.flag ? 1.0 : 0.0);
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
        if (k.number) {
            config_.*k.number = value;
        } else {
            if (value != 0 && value != 1) return false;
            config_.*k.flag = value != 0;
        }
        return true;
    }
    return false;
}

// --- AraNode: the core's ports -------------------------------------------------------------

AraNode::AraNode(arena_sim::IHost& host, const core::Config& config)
    : host_(host), config_(config) {}

void AraNode::schedule(swarm::core::Time delay, std::function<void()> callback) {
    (void)scheduleCancellable(delay, std::move(callback));
}

swarm::core::TimerHandle AraNode::scheduleCancellable(swarm::core::Time delay,
                                                      std::function<void()> callback) {
    const swarm::core::TimerHandle id = nextTimer_++;
    live_.insert(id);
    host_.schedule(delay, [this, id, fn = std::move(callback)] {
        if (live_.erase(id)) fn();
    });
    return id;
}

void AraNode::cancel(swarm::core::TimerHandle timer) { live_.erase(timer); }

// --- IProtocolNode -------------------------------------------------------------------------

void AraNode::start() {
    router_.reset(new core::Router(host_.id(), config_, *this, *this, *this,
                                   [this](const core::AntDecision& d) { sendAnt(d); }));
    router_->setObserver(this);
    // ARA is reactive: nothing is armed until a packet needs a route.
}

void AraNode::originate(const DataPacket& p) {
    // The source's own sighting: a packet that loops back to it is a duplicate.
    (void)router_->admitData(keyOf(p), kInvalidAddress);
    forward(p, router_->onLocalData(p.dst), -1);
}

void AraNode::receive(int from, const Frame& frame) {
    if (frame.kind == FrameKind::Control) {
        const auto ant = core::decodeAnt(std::span<const std::uint8_t>(frame.bytes));
        if (ant) router_->onAnt(*ant, from);
        return;
    }
    const DataPacket& p = frame.data;
    switch (flagOf(frame)) {
        case DataFlag::DuplicateError:
            // [G02] 3.2: `from` saw this packet before; that link goes, and
            // the packet ends here.
            router_->onDuplicateError(p.dst, from);
            host_.dropped(p, DropReason::Duplicate);
            return;
        case DataFlag::Backtrack:
            // [G02] 3.3: `from` had no other trail and sent the packet back.
            carryOut(router_->onRouteFailure(keyOf(p), from), p, frame.tagNode);
            return;
        case DataFlag::None:
            break;
    }
    if (!router_->admitData(keyOf(p), from)) {
        // [G02] 3.2: a loop. Back to the sender with DUPLICATE_ERROR.
        sendData(p, from, DataFlag::DuplicateError, from);
        return;
    }
    // [G02] 3.2: the next hop strengthens the trail toward the source.
    router_->onDataReceived(p.src, from);
    if (p.dst == host_.id()) {
        (void)router_->onTransitData(p.dst);  // the core reports its Deliver
        host_.deliver(p, from);
        return;
    }
    forward(p, router_->onTransitData(p.dst, from), from);
}

void AraNode::txFailed(int to, const Frame& frame) {
    if (frame.kind == FrameKind::Control) return;  // an ant is not retried
    // [G02] 3.3: the MAC gave up on `to`. The frame's tag holds the hop the
    // packet came from, for a key the core's history has evicted meanwhile.
    carryOut(router_->onRouteFailure(keyOf(frame.data), to,
                                     frame.tagNode < 0 ? kInvalidAddress : frame.tagNode),
             frame.data, frame.tagNode);
}

void AraNode::poweredOff() {
    // A restarted node keeps none of its earlier trails or histories (the
    // adapter's DoNodeCrash), and none of its timers runs.
    live_.clear();
    if (router_) router_->reset();
}

namespace {

// The core's const readers (swarm-routing/ARA#346): there or not, by the
// pinned core's own header.
template <typename R>
concept HasTrailReaders = requires(const R& r, NodeAddress dest) {
    r.forEachTrail([](NodeAddress, NodeAddress, double) {});
    { r.peekNextHop(dest) } -> std::convertible_to<NodeAddress>;
};

// Every trail as a route: the pheromone as the core reads it now, and the
// chance data takes that hop. The core says which hop that is
// (peekNextHop: the strongest trail, the chance 1). With
// statisticalPathSelection the core draws a hop with probability
// phi(d, j) / sum_k phi(d, k) (its Config's own words), which is what is
// shown: a figure for the inspector, read by no decision.
template <typename R>
void reportTrails(const R& router, bool statistical, arena_sim::Inspector& out) {
    if constexpr (HasTrailReaders<R>) {
        struct Trail {
            NodeAddress dest, over;
            double value;
        };
        std::vector<Trail> trails;
        router.forEachTrail([&trails](NodeAddress dest, NodeAddress over, double value) {
            trails.push_back({dest, over, value});
        });
        for (std::size_t i = 0; i < trails.size();) {
            std::size_t end = i;
            double sum = 0;
            for (; end < trails.size() && trails[end].dest == trails[i].dest; ++end)
                sum += trails[end].value;
            const NodeAddress best = router.peekNextHop(trails[i].dest);
            for (; i < end; ++i) {
                const Trail& t = trails[i];
                const double chance =
                    statistical ? (sum > 0 ? t.value / sum : 0.0) : (t.over == best ? 1.0 : 0.0);
                out.route(t.dest, t.over, chance, t.value, "trail");
            }
        }
    } else {
        (void)router;
        (void)statistical;
        (void)out;
    }
}

}  // namespace

const bool AraNode::kTrails = HasTrailReaders<core::Router>;

void AraNode::inspect(arena_sim::Inspector& out) const {
    out.held(0);  // no buffering: a packet with no trail is dropped
    out.counter("fant", sent_[0]);
    out.counter("bant", sent_[1]);
    if (router_) reportTrails(*router_, config_.statisticalPathSelection, out);
}

// --- carrying out --------------------------------------------------------------------------

void AraNode::sendAnt(const core::AntDecision& d) {
    if (!d.message) return;  // DiscardPending: nothing is held here
    if (d.action != RouteAction::Broadcast && d.action != RouteAction::Unicast) return;
    Frame f;
    f.kind = FrameKind::Control;
    core::encodeAnt(*d.message, f.bytes);
    f.type = static_cast<int>(d.message->type);
    f.detail = d.message->hops;
    if (host_.up()) ++sent_[d.message->type == core::AntType::Forward ? 0 : 1];
    host_.send(d.action == RouteAction::Broadcast ? arena_sim::kBroadcast : d.nextHop,
               std::move(f));
}

void AraNode::sendData(DataPacket p, int to, DataFlag flag, int cameFrom) {
    if (--p.ttl <= 0) {
        host_.dropped(p, DropReason::Ttl);
        return;
    }
    Frame f;
    f.kind = FrameKind::Data;
    f.bytes.push_back(static_cast<std::uint8_t>(flag));
    f.data = p;
    f.tagNode = cameFrom;
    host_.send(to, std::move(f));
}

void AraNode::forward(const DataPacket& p, const core::AntDecision& d, int cameFrom) {
    if (d.action != RouteAction::Unicast) {
        // No trail and nothing held: at the source the core has started a
        // discovery, or counted the packet as demand for its retry.
        host_.dropped(p, DropReason::NoRoute);
        return;
    }
    router_->onDataSent(p.dst, d.nextHop);
    sendData(p, d.nextHop, DataFlag::None, cameFrom);
}

void AraNode::carryOut(const core::FailureDecision& d, const DataPacket& p, int cameFrom) {
    if (d.decision.action != RouteAction::Unicast) {
        host_.dropped(p, DropReason::NoRoute);
        return;
    }
    if (!d.backtrack) router_->onDataSent(p.dst, d.decision.nextHop);
    sendData(p, d.decision.nextHop, d.backtrack ? DataFlag::Backtrack : DataFlag::None, cameFrom);
}

}  // namespace ara_web
