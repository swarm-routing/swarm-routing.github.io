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

void AntNode::sendAnt(const AntMessage& m, int to) {
    if (!host_.up()) return;
    Frame f;
    f.kind = FrameKind::Control;
    f.bytes = core::codec::serialize(m);
    f.logA = static_cast<int>(m.type);
    f.logB = static_cast<int>(m.direction);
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
