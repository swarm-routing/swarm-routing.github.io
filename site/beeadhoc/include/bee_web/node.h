// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

// BeeAdHoc's glue to the browser simulator (ADR-0002): one class over
// BeeAdHoc's own core/ (beeadhoc::core::Router, at the commit protocols.lock
// pins), implementing arena_sim::IProtocolNode. It translates and carries
// out; it never chooses a route, rates a forager or decides to drop, and it
// holds no routing state. What it does with a data packet follows BeeAdHoc's
// ns-3 adapter call for call (ns3/model/beeadhoc-routing-protocol.cc:
// RouteInput, Resume, OnLinkFailure, RecvControl), with the core's defaults.
#ifndef BEE_WEB_NODE_H
#define BEE_WEB_NODE_H

#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "arena_sim/world.h"
#include "beeadhoc-config.h"
#include "beeadhoc-router.h"
#include "swarm-observer.h"
#include "swarm-ports.h"

namespace bee_web {

/// One node's BeeAdHoc: the core's ports over the host, the packets it holds
/// while a scout is out, and the data plane the core's decisions ask for.
class BeeNode final : public arena_sim::IProtocolNode,
                      private swarm::core::IClock,
                      private swarm::core::IRng,
                      private swarm::core::ITimerScheduler,
                      private swarm::core::IEnergyProvider,
                      private swarm::core::IRouterObserver {
public:
    BeeNode(arena_sim::IHost& host, const beeadhoc::core::Config& config);

    // IProtocolNode
    void start() override;
    void originate(const arena_sim::DataPacket& p) override;
    void receive(int from, const arena_sim::Frame& frame) override;
    void txFailed(int to, const arena_sim::Frame& frame) override;
    void poweredOff() override;
    /// The packets held, the scouts and swarms sent by type, and the foragers
    /// held as routes (per destination and first hop, own and foreign), when
    /// the pinned core can list them without changing them (kTrails).
    void inspect(arena_sim::Inspector& out) const override;
    /// Whether the core this glue was built against has the forager store's
    /// const enumeration (swarm-routing/BeeAdHoc#304): decided by the
    /// compiler from the pinned core's own header.
    static const bool kTrails;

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
    // swarm::core::IEnergyProvider: the node's battery, when it has one.
    swarm::core::EnergySnapshot snapshot() const override;
    // swarm::core::IRouterObserver: report-only, for the event log.
    void onRouteChanged(swarm::core::NodeAddress dest, swarm::core::NodeAddress nextHop,
                        bool added) override {
        host_.routeChanged(dest, nextHop, added);
    }

    void sendControl(int to, std::vector<std::uint8_t> bytes, int type, int detail);
    /// Send `p` as the core decided for this node's own data: on its route,
    /// held for the scout, or lost.
    void output(const arena_sim::DataPacket& p);
    void sendData(arena_sim::DataPacket p, int to, const beeadhoc::core::RouteTrailer& trailer);
    /// The core found foragers for `dest`: send what is held for it.
    void resume(swarm::core::NodeAddress dest);
    /// A search gave up: what is held for `dest` is lost.
    void discard(swarm::core::NodeAddress dest);

    arena_sim::IHost& host_;
    const beeadhoc::core::Config& config_;
    std::unique_ptr<beeadhoc::core::Router> router_;
    std::deque<arena_sim::DataPacket> held_;   ///< waiting for a scout; bounded by kQueueLen
    std::set<swarm::core::TimerHandle> live_;  ///< armed timers; bounded by the core's own
    swarm::core::TimerHandle nextTimer_ = 1;
    std::uint64_t sent_[3] = {};  ///< forward scouts, backward scouts, swarms (inspection only)

    /// The most packets a node holds while its scouts are out; the oldest
    /// goes first (golden rule 7). The ns-3 adapter's deferred queue plays
    /// this part there.
    static constexpr std::size_t kQueueLen = 64;
};

/// The world with BeeAdHoc at every node.
class World final : public arena_sim::World {
public:
    explicit World(std::uint64_t seed);
    /// The protocol Config every node is built with: the core's defaults.
    const beeadhoc::core::Config& config() const { return config_; }
    /// Whether inspect() reports routes (BeeNode::kTrails): the module tells the page.
    static bool trails() { return BeeNode::kTrails; }
    /// What a scenario may change (ADR-0002 item 7).
    std::vector<arena_sim::Tunable> tunables() const;
    bool setTunable(const std::string& key, double value);

private:
    beeadhoc::core::Config config_;
};

}  // namespace bee_web

#endif  // BEE_WEB_NODE_H
