// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Copyright (C) 2026 Daniel Henrique Joppi
// SPDX-License-Identifier: GPL-2.0-only

/**
 * AntHocNet in the browser simulator (#544, AntHocNet ADR-0021; this site's
 * ADR-0002): the glue between the neutral world (arena_sim/world.h) and
 * AntHocNet's own core. AntNode is an adapter for the shared core, next to
 * the ns-3 one: it owns what an adapter owns -- the core's ports, the hello,
 * proactive and retry timers, the pending-packet queue -- and carries out
 * the RouteDecisions the core returns. It never decides a route.
 *
 * World is the neutral world built with AntNode at every node, plus the
 * protocol Config and link metric those nodes share.
 */
#ifndef AHN_WEB_SIM_H
#define AHN_WEB_SIM_H

#include <cstdint>
#include <deque>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "anthocnet/core/ant_router_logic.h"
#include "anthocnet/core/config.h"
#include "anthocnet/core/ports.h"
#include "arena_sim/world.h"

namespace ahn_web {

using anthocnet::core::NodeAddress;

// The world's names, as this adapter's callers have always spelled them.
using arena_sim::ChannelKind;
using arena_sim::DataPacket;
using arena_sim::detCos;
using arena_sim::detSin;
using arena_sim::DropReason;
using arena_sim::Ev;
using arena_sim::Flow;
using arena_sim::Frame;
using arena_sim::FrameKind;
using arena_sim::Leg;
using arena_sim::LogEvent;
using arena_sim::Mobility;
using arena_sim::MobilityKind;
using arena_sim::orbitPosition;
using arena_sim::SplitMix64;
using arena_sim::Vec3;

/// One AntHocNet node: the core logic and the adapter state around it.
class AntNode final : public arena_sim::IProtocolNode,
                      public anthocnet::core::IClock,
                      public anthocnet::core::IRng,
                      public anthocnet::core::IRouterObserver,
                      public anthocnet::core::IEnergy,
                      public anthocnet::core::IKinematics {
public:
    /// `config` and `metric` are the world's, shared by every node; `metric`
    /// may be nullptr (the classic metric).
    AntNode(arena_sim::IHost& host, const anthocnet::core::Config& config,
            const anthocnet::core::ILinkMetric* metric);

    // IProtocolNode
    void start() override;
    void originate(const DataPacket& p) override;
    void receive(int from, const Frame& frame) override;
    void txFailed(int to, const Frame& frame) override;
    void poweredOff() override;

    /// IClock: the world's simulated time.
    anthocnet::core::Time now() const override { return host_.now(); }
    /// IRng: this node's own stream (independent of every other node's).
    double uniform() override { return host_.uniform(); }
    /// IRng: uniform integer in [0, n).
    int uniformInt(int n) override { return host_.uniformInt(n); }
    /// IKinematics (AntHocNet ADR-0025): position and the current leg's
    /// velocity. Read by the core only when Config::shareKinematics is on.
    bool self(anthocnet::core::Kinematics& out) const override;
    /// IEnergy (#575, #145): the battery's residual fraction, NaN without a
    /// battery. Read only by the energy metric.
    double residualEnergyFraction() const override { return host_.energyFraction(); }
    /// IRouterObserver: report-only -- route changes feed the event log.
    void onRouteChanged(NodeAddress dest, NodeAddress nb, bool added) override {
        host_.routeChanged(dest, nb, added);
    }

    /// The core state machine, read-only (inspection; valid after start()).
    const anthocnet::core::AntRouterLogic& logic() const { return *logic_; }
    /// Data packets held waiting for a route.
    int pendingCount() const { return static_cast<int>(pending_.size()); }
    /// IProtocolNode: the pheromone table as routes (regular, with the
    /// core's own data distribution as the weight) and hints (virtual), the
    /// pending queue's length and the ants sent by type. Read-only.
    void inspect(arena_sim::Inspector& out) const override;

private:
    /// A data packet held in the pending queue, or between two of this
    /// node's steps.
    struct Pending {
        DataPacket pkt;
        NodeAddress prev;    ///< previous hop (A1 loop exclusion; re-injection)
        double firstQueued;  ///< when any node first queued it; 0 = never (travels as Frame::tagTime)
        double expire;
        bool reconv;  ///< held while a known route re-forms (#21 HOLD_RECONV)
    };

    double jittered(double base, bool first);
    void helloTimer();
    void proactiveTimer();
    void retryTimer();

    // the adapter contract
    void execute(const std::vector<anthocnet::core::RouteDecision>& ds);
    void sendAnt(const anthocnet::core::AntMessage& m, int to);
    void recvAnt(int from, const std::vector<std::uint8_t>& bytes);
    void routeData(Pending p, int prevHop);
    void sendData(Pending p, int next);
    void enqueue(Pending p);
    void flushQueue(NodeAddress dst);
    void discardQueue(NodeAddress dst, DropReason why);
    void purge();

    arena_sim::IHost& host_;
    const anthocnet::core::Config& config_;
    const anthocnet::core::ILinkMetric* metric_;
    std::unique_ptr<anthocnet::core::AntRouterLogic> logic_;
    std::deque<Pending> pending_;  ///< bounded by kQueueLen
    std::set<NodeAddress> everRouted_;
    std::uint64_t sent_[5] = {};  ///< ants handed to the radio, by type (inspection only)

    // adapter constants: the ns-3 attribute defaults (anthocnet-routing-protocol.cc)
    static constexpr double kTimerJitter = 0.05;    // TimerJitter
    static constexpr double kQueueTimeout = 3.0;    // QueueTimeout
    static constexpr double kReconvHoldCap = 0.2;   // ReconvHoldCap
    static constexpr double kRetryInterval = 0.25;  // ReactiveRetryInterval
    static constexpr std::size_t kQueueLen = 64;    // RequestQueue maxLen
};

/// The world with AntHocNet at every node.
class World final : public arena_sim::World {
public:
    /// An empty world; `seed` derives every random stream in it.
    explicit World(std::uint64_t seed);

    /// #579: the link metric every node is built with, by registry name
    /// ("classic", "sinr", "energy"); false if unknown. Before start() only:
    /// an upgrade, like a mission knob, never a world's default.
    bool setLinkMetric(const std::string& name);
    /// What a scenario may change (ADR-0002 item 7): the Config fields the
    /// core documents as safe to change (AntHocNet ADR-0019), each with its
    /// value now, the core's default and the bounds a written value must
    /// keep, then `linkMetric`, enumerated by the core's registry.
    std::vector<arena_sim::Tunable> tunables() const;
    /// Write one of them, before start() only. False, and nothing changes,
    /// for an unknown key, a value outside its bounds (a switch takes 0 or
    /// 1, an enumerated one a whole index) or a started world.
    bool setTunable(const std::string& key, double value);
    /// The protocol Config every node is built with -- the core defaults.
    /// Worlds never change it (AntHocNet ADR-0019); a mission's labelled knob may.
    anthocnet::core::Config& config() { return config_; }
    /// Node `i`'s core state machine, read-only (valid after start()).
    const anthocnet::core::AntRouterLogic& logic(int i) const { return ant(i).logic(); }
    /// Data packets `node` holds waiting for a route (0 before start()).
    int pendingCount(int node) const { return protocol(node) ? ant(node).pendingCount() : 0; }

private:
    const AntNode& ant(int i) const { return static_cast<const AntNode&>(*protocol(i)); }

    anthocnet::core::Config config_;
    const anthocnet::core::ILinkMetric* metric_ = nullptr;  ///< #579; nullptr = classic
};

}  // namespace ahn_web

#endif  // AHN_WEB_SIM_H
