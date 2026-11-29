// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Copyright (C) 2026 Daniel Henrique Joppi
// SPDX-License-Identifier: GPL-2.0-only

// AntHocNet's glue to the browser simulator (ADR-0002): see ahn_web/sim.h.
// Everything here carries out what the core returned or reports what the
// world saw; no next hop is chosen and no route is scored in this file.

#include "ahn_web/sim.h"

#include <algorithm>

#include "anthocnet/core/ant_message_codec.h"
#include "anthocnet/core/link_metric_registry.h"

namespace ahn_web {

namespace core = anthocnet::core;
using core::AntMessage;
using core::kInvalidAddress;
using core::RouteAction;
using core::RouteDecision;

// --- World ---------------------------------------------------------------------------------

World::World(std::uint64_t seed)
    : arena_sim::World(seed, [this](arena_sim::IHost& host) {
          return std::unique_ptr<arena_sim::IProtocolNode>(new AntNode(host, config_, metric_));
      }) {}

bool World::setLinkMetric(const std::string& name) {
    const core::ILinkMetric* m = core::metrics::find(name);
    if (!m || started()) return false;
    metric_ = m;
    return true;
}

// --- tunables (ADR-0002 item 7) ------------------------------------------------------------

namespace {

// The Config fields a scenario may change: the mission-scoped ones (AntHocNet
// ADR-0019: worlds never change these). A number has its `number` member, a
// switch its `flag`. The bounds are the adapter's guard against a value with
// no meaning (a negative interval, a share outside [0, 1]); they are not a
// recommended range, which the tuning bench keeps for its sliders.
// web/tools/config_fields.py reads the keys of this table.
struct Knob {
    const char* key;
    double core::Config::* number;
    bool core::Config::* flag;
    double min;
    double max;
};
const Knob kKnobs[] = {
    {"betaData", &core::Config::betaData, nullptr, 0, 1000},
    {"betaAnts", &core::Config::betaAnts, nullptr, 0, 1000},
    {"alpha", &core::Config::alpha, nullptr, 0, 1},
    {"helloInterval", &core::Config::helloInterval, nullptr, 0.001, 3600},
    {"proactiveInterval", &core::Config::proactiveInterval, nullptr, 0.001, 3600},
    {"enableProactive", nullptr, &core::Config::enableProactive, 0, 1},
    {"enableMultipath", nullptr, &core::Config::enableMultipath, 0, 1},
    {"enableRepair", nullptr, &core::Config::enableRepair, 0, 1},
    {"shareKinematics", nullptr, &core::Config::shareKinematics, 0, 1},  // ADR-0025
    {"enableLinkLifetime", nullptr, &core::Config::enableLinkLifetime, 0, 1},  // #574
    {"linkLifetimeRange", &core::Config::linkLifetimeRange, nullptr, 1, 1e8},
    {"enableQuietMode", nullptr, &core::Config::enableQuietMode, 0, 1},  // #571
    {"enableAdaptiveEvaporation", nullptr, &core::Config::enableAdaptiveEvaporation, 0, 1},  // #572
    {"hopTimeSec", &core::Config::hopTimeSec, nullptr, 1e-6, 10},  // #205, the long-haul upgrade (#579)
};
const char kLinkMetric[] = "linkMetric";

double read(const core::Config& c, const Knob& k) {
    return k.number ? c.*k.number : (c.*k.flag ? 1.0 : 0.0);
}

// The core's registered metric names, in the registry's order.
std::vector<std::string> metricNames() {
    std::vector<std::string> out;
    const std::string all = core::metrics::registeredNames();  // "a, b, c"
    for (std::size_t at = 0; at < all.size();) {
        const std::size_t end = std::min(all.find(", ", at), all.size());
        out.push_back(all.substr(at, end - at));
        at = end + 2;
    }
    return out;
}

}  // namespace

std::vector<arena_sim::Tunable> World::tunables() const {
    const core::Config defaults;
    std::vector<arena_sim::Tunable> out;
    for (const Knob& k : kKnobs)
        out.push_back({k.key, read(config_, k), read(defaults, k), k.min, k.max, {}});
    arena_sim::Tunable metric{kLinkMetric, 0, 0, 0, 0, metricNames()};
    const core::ILinkMetric* classic = core::metrics::find(core::metrics::kClassic);
    for (std::size_t i = 0; i < metric.options.size(); ++i) {
        const core::ILinkMetric* m = core::metrics::find(metric.options[i]);
        if (m == classic) metric.fallback = static_cast<double>(i);
        if (m == (metric_ ? metric_ : classic)) metric.value = static_cast<double>(i);
    }
    metric.max = metric.options.empty() ? 0 : static_cast<double>(metric.options.size() - 1);
    out.push_back(metric);
    return out;
}

bool World::setTunable(const std::string& key, double value) {
    if (started()) return false;
    if (key == kLinkMetric) {
        const std::vector<std::string> names = metricNames();
        if (!(value >= 0 && value < static_cast<double>(names.size()))) return false;
        const std::size_t i = static_cast<std::size_t>(value);
        return static_cast<double>(i) == value && setLinkMetric(names[i]);
    }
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

// --- AntNode: the core's ports -------------------------------------------------------------

AntNode::AntNode(arena_sim::IHost& host, const core::Config& config, const core::ILinkMetric* metric)
    : host_(host), config_(config), metric_(metric) {}

bool AntNode::self(core::Kinematics& out) const {
    arena_sim::Kinematics k;
    if (!host_.kinematics(k)) return false;
    out = core::Kinematics{k.x, k.y, k.z, k.vx, k.vy, k.vz};
    return true;
}

// --- IProtocolNode -------------------------------------------------------------------------

void AntNode::start() {
    logic_.reset(new core::AntRouterLogic(host_.id(), config_, *this, *this, metric_));
    logic_->setObserver(this);
    logic_->setKinematics(this);
    logic_->setEnergy(this);  // #575; read only by the energy metric
    // #496: desynchronised first firings, as the ns-3 adapter does.
    host_.schedule(jittered(config_.helloInterval, true), [this] { helloTimer(); });
    host_.schedule(jittered(config_.proactiveInterval, true), [this] { proactiveTimer(); });
    host_.schedule(kRetryInterval, [this] { retryTimer(); });
}

void AntNode::originate(const DataPacket& p) {
    logic_->noteDataSession(p.dst);
    routeData(Pending{p, kInvalidAddress, 0, 0, false}, kInvalidAddress);
}

void AntNode::receive(int from, const Frame& frame) {
    if (frame.kind == FrameKind::Control) {
        recvAnt(from, frame.bytes);
        return;
    }
    if (frame.data.dst == host_.id()) {
        host_.deliver(frame.data, from);
        return;
    }
    routeData(Pending{frame.data, kInvalidAddress, frame.tagTime, 0, false}, from);
}

void AntNode::txFailed(int to, const Frame& frame) {
    if (frame.kind == FrameKind::Control) {
        execute(logic_->reportTxFailure(to));
        return;
    }
    execute(logic_->reportTxFailure(to, frame.data.dst));
    // Re-inject at this hop (AntHocNet issue #46), with the previous hop it came from.
    routeData(Pending{frame.data, frame.tagNode, frame.tagTime, 0, false}, frame.tagNode);
}

void AntNode::poweredOff() {
    for (const Pending& p : pending_) host_.dropped(p.pkt, DropReason::NodeOff);
    pending_.clear();
}

// --- the adapter contract ------------------------------------------------------------------

namespace {

// The ant a decision carries: swarm-core's RouteDecision holds it as a
// std::optional<AntMessage> (S3 of swarm-routing/ns3-swarm-core#14). A decision
// with none (a data Unicast) sends a default ant, as the adapter always did
// (AntHocNet #1038 tracks sending the data instead).
const AntMessage& antOf(const RouteDecision& d) {
    static const AntMessage kNoAnt{};
    return d.message ? *d.message : kNoAnt;
}

}  // namespace

void AntNode::execute(const std::vector<RouteDecision>& ds) {
    for (const RouteDecision& d : ds) {
        switch (d.action) {
            case RouteAction::Unicast:
                sendAnt(antOf(d), d.nextHop);
                break;
            case RouteAction::Broadcast:
                sendAnt(antOf(d), arena_sim::kBroadcast);
                break;
            case RouteAction::DiscardPending:
                discardQueue(d.nextHop, DropReason::RepairDiscard);
                break;
            case RouteAction::Deliver:
            case RouteAction::Queue:
            case RouteAction::Drop:
            case RouteAction::None:
                break;
        }
    }
}

namespace {
// The ant types, in the order of AntNode::sent_, with the names inspect() reports.
const struct {
    core::AntType type;
    const char* name;
} kAntTypes[] = {{core::AntType::Hello, "hello"},
                 {core::AntType::Reactive, "reactive"},
                 {core::AntType::Proactive, "proactive"},
                 {core::AntType::Repair, "repair"},
                 {core::AntType::LinkFail, "linkfail"}};
}  // namespace

void AntNode::inspect(arena_sim::Inspector& out) const {
    out.held(pendingCount());
    for (std::size_t i = 0; i < 5; ++i) out.counter(kAntTypes[i].name, sent_[i]);
    if (!logic_) return;
    const auto& table = logic_->table();
    for (NodeAddress dest : table.regularDestinations()) {
        // The distribution the core samples a data next hop from, as it is:
        // nothing is recomputed here.
        const auto chance = table.nextHopDistribution(dest, false, config_.betaData);
        for (NodeAddress nb : table.neighbors()) {
            const double tau = table.getPheromoneRegular(dest, nb);
            if (!(tau > 0)) continue;
            double p = 0;
            for (const auto& e : chance)
                if (e.first == nb) p = e.second;
            out.route(dest, nb, p, tau, "regular");
        }
    }
    for (NodeAddress dest : table.virtualDestinations())
        for (NodeAddress nb : table.neighbors()) {
            const double tau = table.getPheromoneVirtual(dest, nb);
            if (tau > 0) out.hint(dest, nb, tau, "virtual");
        }
}

void AntNode::sendAnt(const AntMessage& m, int to) {
    if (!host_.up()) return;
    for (std::size_t i = 0; i < 5; ++i)
        if (kAntTypes[i].type == m.type) ++sent_[i];
    Frame f;
    f.kind = FrameKind::Control;
    f.bytes = core::codec::serialize(m);
    f.type = static_cast<int>(m.type);
    f.detail = static_cast<int>(m.direction);
    host_.send(to, std::move(f));
}

void AntNode::recvAnt(int from, const std::vector<std::uint8_t>& bytes) {
    AntMessage m;
    if (!core::codec::deserialize(bytes, m)) return;
    const std::vector<RouteDecision> ds = logic_->onReceiveAnt(m, from);
    // As the ns-3 adapter: a Deliver (route to m.src found) or any backward ant
    // through this node can release data held for m.src.
    bool flushed = false;
    for (const RouteDecision& d : ds) {
        if (d.action == RouteAction::Deliver) {
            flushQueue(m.src);
            flushed = true;
            break;
        }
    }
    if (!flushed && m.isBackward()) flushQueue(m.src);
    execute(ds);
}

void AntNode::routeData(Pending p, int prevHop) {
    p.prev = prevHop;
    const NodeAddress next = logic_->nextHopForData(p.pkt.dst, prevHop);
    if (next != kInvalidAddress) {
        everRouted_.insert(p.pkt.dst);
        sendData(p, next);
        return;
    }
    p.reconv = everRouted_.count(p.pkt.dst) > 0;
    enqueue(p);
    execute(logic_->onDataPacket(p.pkt.dst));
}

void AntNode::sendData(Pending p, int next) {
    if (--p.pkt.ttl <= 0) {
        host_.dropped(p.pkt, DropReason::Ttl);
        return;
    }
    Frame f;
    f.kind = FrameKind::Data;
    f.data = p.pkt;
    f.tagTime = p.firstQueued;
    f.tagNode = p.prev;
    host_.send(next, std::move(f));
}

void AntNode::enqueue(Pending p) {
    purge();
    if (p.firstQueued == 0) p.firstQueued = host_.now();
    p.expire = host_.now() + kQueueTimeout;
    if (p.reconv && p.firstQueued + kReconvHoldCap < p.expire)
        p.expire = p.firstQueued + kReconvHoldCap;
    if (pending_.size() >= kQueueLen) {
        const Pending old = pending_.front();
        pending_.pop_front();
        host_.dropped(old.pkt, DropReason::QueueTimeout);
    }
    pending_.push_back(p);
    host_.queued(p.pkt);
    host_.scheduleAt(p.expire, [this] { purge(); });
}

void AntNode::purge() {
    std::deque<Pending> kept;
    for (const Pending& p : pending_) {
        if (p.expire > host_.now()) {
            kept.push_back(p);
        } else {
            host_.dropped(p.pkt, p.reconv ? DropReason::HoldCap : DropReason::QueueTimeout);
        }
    }
    pending_.swap(kept);
}

void AntNode::flushQueue(NodeAddress dst) {
    purge();
    std::vector<Pending> mine;
    std::deque<Pending> kept;
    for (const Pending& p : pending_) (p.pkt.dst == dst ? mine.push_back(p) : kept.push_back(p));
    pending_.swap(kept);
    for (Pending& p : mine) {
        const NodeAddress next = logic_->nextHopForData(dst);
        if (next == kInvalidAddress) {
            enqueue(p);
            continue;
        }
        everRouted_.insert(dst);
        sendData(p, next);
    }
}

void AntNode::discardQueue(NodeAddress dst, DropReason why) {
    std::deque<Pending> kept;
    for (const Pending& p : pending_) {
        if (p.pkt.dst == dst) {
            host_.dropped(p.pkt, why);
        } else {
            kept.push_back(p);
        }
    }
    pending_.swap(kept);
}

// --- timers --------------------------------------------------------------------------------

double AntNode::jittered(double base, bool first) {
    const double lo = 1 - kTimerJitter, hi = 1 + kTimerJitter;
    const double scale = first ? host_.jitter() : lo + (hi - lo) * host_.jitter();
    return base * scale;
}

void AntNode::helloTimer() {
    if (host_.up()) {
        // Liveness tick first (AntHocNet ADR-0008 detector A), then beacon.
        execute(logic_->onMaintenanceTick());
        sendAnt(logic_->createHelloAnt(), arena_sim::kBroadcast);
    }
    host_.schedule(jittered(config_.helloInterval, false), [this] { helloTimer(); });
}

void AntNode::proactiveTimer() {
    if (host_.up()) {
        for (AntMessage& a : logic_->createProactiveAnts()) {
            const NodeAddress next = logic_->selectNextHop(a.dst, /*proactive=*/true);
            sendAnt(a, next == kInvalidAddress ? arena_sim::kBroadcast : next);
        }
    }
    host_.schedule(jittered(config_.proactiveInterval, false), [this] { proactiveTimer(); });
}

void AntNode::retryTimer() {
    if (host_.up()) {
        purge();
        std::vector<NodeAddress> dests;
        for (const Pending& p : pending_) {
            if (std::find(dests.begin(), dests.end(), p.pkt.dst) == dests.end())
                dests.push_back(p.pkt.dst);
        }
        for (NodeAddress d : dests) {
            if (logic_->nextHopForData(d) == kInvalidAddress) {
                sendAnt(logic_->createForwardAnt(core::AntType::Reactive, d), arena_sim::kBroadcast);
            } else {
                flushQueue(d);
            }
        }
    }
    host_.schedule(kRetryInterval, [this] { retryTimer(); });
}

}  // namespace ahn_web
