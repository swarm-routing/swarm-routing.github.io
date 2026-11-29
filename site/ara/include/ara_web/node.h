// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

// ARA's glue to the browser simulator (ADR-0002): one class over ARA's own
// core/ (ara::core::Router, at the commit protocols.lock pins), implementing
// arena_sim::IProtocolNode. It translates and carries out; it never chooses a
// next hop, scores a route or decides to drop, and it holds no routing state.
// What it does with a data packet follows ARA's ns-3 adapter call for call
// (ns3/model/ara-routing-protocol.cc: OnDataReceived, SelectNextHop,
// OnDataForwarded, OnDataUndelivered, CarryOut), with the core's defaults:
// no buffering during discovery, no data carried in a FANT.
#ifndef ARA_WEB_NODE_H
#define ARA_WEB_NODE_H

#include <cstdint>
#include <functional>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "ara-config.h"
#include "ara-router.h"
#include "arena_sim/world.h"
#include "swarm-observer.h"
#include "swarm-ports.h"

namespace ara_web {

/// The one byte a data frame carries in front of its payload: ARA's
/// DUPLICATE_ERROR and backtrack marks ([G02] 3.2, 3.3). The ns-3 adapter
/// keeps them in a packet tag; here they are on the air, so the trace sees them.
enum class DataFlag : std::uint8_t { None = 0, DuplicateError = 1, Backtrack = 2 };

/// One node's ARA: the core's ports over the host, and the data plane the
/// core's decisions ask for.
class AraNode final : public arena_sim::IProtocolNode,
                      private swarm::core::IClock,
                      private swarm::core::IRng,
                      private swarm::core::ITimerScheduler,
                      private swarm::core::IRouterObserver {
public:
    AraNode(arena_sim::IHost& host, const ara::core::Config& config);

    // IProtocolNode
    void start() override;
    void originate(const arena_sim::DataPacket& p) override;
    void receive(int from, const arena_sim::Frame& frame) override;
    void txFailed(int to, const arena_sim::Frame& frame) override;
    void poweredOff() override;
    /// The ants sent, by type. No routes yet: ARA's readers (pheromone(),
    /// nextHop()) age the table they read, and inspection must not change
    /// the node; they follow when the core has a const reader.
    void inspect(arena_sim::Inspector& out) const override;

private:
    // swarm::core::IClock, IRng: the host's clock and this node's core stream.
    swarm::core::Time now() const override { return host_.now(); }
    double uniform() override { return host_.uniform(); }
    int uniformInt(int n) override { return host_.uniformInt(n); }
    // swarm::core::ITimerScheduler: host events, each with a handle, so a
    // cancelled one (and every one of a node that was switched off) never runs.
    void schedule(swarm::core::Time delay, std::function<void()> callback) override;
    swarm::core::TimerHandle scheduleCancellable(swarm::core::Time delay,
                                                 std::function<void()> callback) override;
    void cancel(swarm::core::TimerHandle timer) override;
    // swarm::core::IRouterObserver: report-only, for the event log.
    void onRouteChanged(swarm::core::NodeAddress dest, swarm::core::NodeAddress nextHop,
                        bool added) override {
        host_.routeChanged(dest, nextHop, added);
    }

    void sendAnt(const ara::core::AntDecision& d);
    void sendData(arena_sim::DataPacket p, int to, DataFlag flag, int cameFrom);
    /// Send `p` on as the core decided, or report it lost.
    void forward(const arena_sim::DataPacket& p, const ara::core::AntDecision& d, int cameFrom);
    void carryOut(const ara::core::FailureDecision& d, const arena_sim::DataPacket& p,
                  int cameFrom);

    arena_sim::IHost& host_;
    const ara::core::Config& config_;
    std::unique_ptr<ara::core::Router> router_;
    std::set<swarm::core::TimerHandle> live_;  ///< armed timers; bounded by the core's own
    swarm::core::TimerHandle nextTimer_ = 1;
    std::uint64_t sent_[2] = {};  ///< FANTs and BANTs handed to the radio (inspection only)
};

/// The world with ARA at every node.
class World final : public arena_sim::World {
public:
    explicit World(std::uint64_t seed);
    /// The protocol Config every node is built with: the core's defaults.
    const ara::core::Config& config() const { return config_; }
    /// What a scenario may change (ADR-0002 item 7).
    std::vector<arena_sim::Tunable> tunables() const;
    bool setTunable(const std::string& key, double value);

private:
    ara::core::Config config_;
};

}  // namespace ara_web

#endif  // ARA_WEB_NODE_H
