// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

// HOPNET's glue to the browser simulator (ADR-0002): one class over HOPNET's
// own core/ (hopnet::core::IntraZone and InterZone, at the release
// protocols.lock pins), implementing arena_sim::IProtocolNode. It translates
// and carries out; it never chooses a next hop, builds a route or decides to
// drop, and it holds no routing state. What it does with an ant or a packet
// follows HOPNET's ns-3 adapter call for call
// (ns3/model/hopnet-routing-protocol.cc: DoInitialize, InternalAntTick,
// Process, Hold, Resume, Discard, PurgeWaiting, RouteInput, RecvControl,
// Overhear, OnLinkFailure, OnDataUndelivered), with the core's defaults.
#ifndef HOPNET_WEB_NODE_H
#define HOPNET_WEB_NODE_H

#include <cstdint>
#include <deque>
#include <memory>
#include <string>
#include <vector>

#include "arena_sim/world.h"
#include "hopnet-ant.h"
#include "hopnet-config.h"
#include "hopnet-data.h"
#include "hopnet-interzone.h"
#include "hopnet-intrazone.h"
#include "swarm-observer.h"
#include "swarm-ports.h"

namespace hopnet_web {

/// One node's HOPNET: the core's ports over the host, the packets waiting
/// for a route or a repair, and the data plane the core's outcomes ask for.
class HopnetNode final : public arena_sim::IProtocolNode,
                         private swarm::core::IClock,
                         private swarm::core::IRng,
                         private swarm::core::ILinkState,
                         private swarm::core::IRouterObserver {
public:
    HopnetNode(arena_sim::IHost& host, const hopnet::core::Config& config);

    // IProtocolNode
    void start() override;
    void originate(const arena_sim::DataPacket& p) override;
    void receive(int from, const arena_sim::Frame& frame) override;
    void txFailed(int to, const arena_sim::Frame& frame) override;
    void poweredOff() override;
    /// Query detection by overhearing (the core's Config: queryDetection and
    /// queryOverhearing): the world then carries unicast ants to this node too.
    bool overhears() const override { return config_.queryDetection && config_.queryOverhearing; }
    void overheard(int from, const arena_sim::Frame& frame) override;
    /// The packets waiting and the ants sent, by type.
    void inspect(arena_sim::Inspector& out) const override;

private:
    using Decision = hopnet::core::Decision;
    using Header = hopnet::core::DataHeader;

    // swarm::core::IClock, IRng: the host's clock and this node's core stream.
    swarm::core::Time now() const override { return host_.now(); }
    double uniform() override { return host_.uniform(); }
    int uniformInt(int n) override { return host_.uniformInt(n); }
    // swarm::core::ILinkState: the world's radio reports no MAC queue and no
    // service time, so the core takes its Config::defaultHopTime for a hop
    // (IntraZone::edgeTime's own rule for an unknown service time).
    int macQueueLength(swarm::core::NodeAddress /*nextHop*/) const override { return 0; }
    swarm::core::Time macServiceTime(swarm::core::NodeAddress /*nextHop*/) const override {
        return 0.0;
    }
    // swarm::core::IRouterObserver: report-only, for the event log.
    void onRouteChanged(swarm::core::NodeAddress dest, swarm::core::NodeAddress nextHop,
                        bool added) override {
        host_.routeChanged(dest, nextHop, added);
    }

    void internalAntTick();
    void sendAnt(const Decision& d);
    /// Carry out one call's outcome. `p` and `header` are the data packet in
    /// hand (null for an ant's or a timer's outcome); `from` is who handed it
    /// over (kInvalidAddress at its source).
    void process(const hopnet::core::Outcome& o, const arena_sim::DataPacket* p, Header* header,
                 int from);
    void sendData(arena_sim::DataPacket p, const Header& header, int next);
    void hold(const arena_sim::DataPacket& p, const Header& header, int from);
    void resume(swarm::core::NodeAddress dest);
    void discard(swarm::core::NodeAddress dest);
    void purgeWaiting();

    /// A data packet waiting for a route or a local repair.
    struct Held {
        arena_sim::DataPacket packet;
        Header header;
        int from;
        double since;
    };

    arena_sim::IHost& host_;
    const hopnet::core::Config& config_;
    std::unique_ptr<hopnet::core::IntraZone> intra_;
    std::unique_ptr<hopnet::core::InterZone> inter_;
    std::deque<Held> waiting_;    ///< bounded by Config::repairBufferCapacity, the oldest going first
    std::uint64_t sent_[5] = {};  ///< ants sent by wire type (inspection only)
};

/// The world with HOPNET at every node.
class World final : public arena_sim::World {
public:
    explicit World(std::uint64_t seed);
    /// The protocol Config every node is built with: the core's defaults.
    const hopnet::core::Config& config() const { return config_; }
    /// Whether inspect() reports routes: not yet.
    static bool trails() { return false; }
    /// What a scenario may change (ADR-0002 item 7).
    std::vector<arena_sim::Tunable> tunables() const;
    bool setTunable(const std::string& key, double value);

private:
    hopnet::core::Config config_;
};

}  // namespace hopnet_web

#endif  // HOPNET_WEB_NODE_H
