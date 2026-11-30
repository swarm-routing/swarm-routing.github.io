// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

// Termite's glue to the browser simulator (ADR-0002): one class over
// Termite's own core/ (termite::core::Router, at the commit protocols.lock
// pins), implementing arena_sim::IProtocolNode. It translates and carries
// out; it never chooses a next hop, deposits pheromone or decides to drop,
// and it holds no routing state. What it does with a packet follows Termite's
// ns-3 adapter call for call (ns3/model/termite-routing-protocol.cc:
// RouteInput, Carry, Release, Overhear, OnLinkFailure, OnDataUndelivered),
// with the core's defaults.
#ifndef TERMITE_WEB_NODE_H
#define TERMITE_WEB_NODE_H

#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "arena_sim/world.h"
#include "swarm-observer.h"
#include "swarm-ports.h"
#include "termite-config.h"
#include "termite-packet.h"
#include "termite-router.h"

namespace termite_web {

/// One node's Termite: the core's ports over the host, the packets the core
/// holds while a route request runs, and the data plane its decisions ask for.
class TermiteNode final : public arena_sim::IProtocolNode,
                          private swarm::core::IRng,
                          private swarm::core::ITimerScheduler,
                          private termite::core::IRouterOutput,
                          private swarm::core::IRouterObserver {
public:
    TermiteNode(arena_sim::IHost& host, const termite::core::Config& config);

    // IProtocolNode
    void start() override;
    void originate(const arena_sim::DataPacket& p) override;
    void receive(int from, const arena_sim::Frame& frame) override;
    void txFailed(int to, const arena_sim::Frame& frame) override;
    void poweredOff() override;
    /// Termite learns from every frame it hears, addressed to it or not
    /// ([R05] §4.2.2): the world carries unicasts to this node too.
    bool overhears() const override { return true; }
    void overheard(int from, const arena_sim::Frame& frame) override;
    /// The packets held, the control packets sent by type, and every cell of
    /// the core's pheromone table as a route (with no chance: see node.cpp).
    void inspect(arena_sim::Inspector& out) const override;

private:
    using Decision = termite::core::Decision;
    using Header = termite::core::PacketHeader;

    // swarm::core::IRng: this node's core stream.
    double uniform() override { return host_.uniform(); }
    int uniformInt(int n) override { return host_.uniformInt(n); }
    // swarm::core::ITimerScheduler: host events, each with a handle, so a
    // cancelled one never runs.
    void schedule(swarm::core::Time delay, std::function<void()> callback) override;
    swarm::core::TimerHandle scheduleCancellable(swarm::core::Time delay,
                                                 std::function<void()> callback) override;
    void cancel(swarm::core::TimerHandle timer) override;
    // termite::core::IRouterOutput: what route discovery sends and releases.
    void sendControl(const Decision& decision) override;
    void release(swarm::core::NodeAddress destination,
                 const std::vector<Decision>& decisions) override;
    void discard(swarm::core::NodeAddress destination, std::size_t count) override;
    // swarm::core::IRouterObserver: report-only, for the event log.
    void onRouteChanged(swarm::core::NodeAddress dest, swarm::core::NodeAddress nextHop,
                        bool added) override {
        host_.routeChanged(dest, nextHop, added);
    }

    /// Carry out the core's decision for data packet `p`, which arrived on
    /// `arrival` (kInvalidAddress at its source) with header `in`.
    void carry(const Decision& d, const Header& in, const arena_sim::DataPacket& p, int arrival);
    void sendData(arena_sim::DataPacket p, const Header& header, int arrival);

    /// A data packet the core holds (its Queue decision), with the header it
    /// holds it under and the link it arrived on.
    struct Held {
        Header header;
        arena_sim::DataPacket packet;
        int arrival;
    };

    arena_sim::IHost& host_;
    const termite::core::Config& config_;
    std::unique_ptr<termite::core::Router> router_;
    std::deque<Held> held_;  ///< as many as the core holds: bounded by its Config::heldCapacity
    std::set<swarm::core::TimerHandle> live_;  ///< armed timers; bounded by the core's own
    swarm::core::TimerHandle nextTimer_ = 1;
    std::uint64_t sent_[4] = {};  ///< hellos, seeds, RREQs, RREPs (inspection only)
};

/// The world with Termite at every node.
class World final : public arena_sim::World {
public:
    explicit World(std::uint64_t seed);
    /// The protocol Config every node is built with: the core's defaults.
    const termite::core::Config& config() const { return config_; }
    /// Whether inspect() reports routes: the cells of the core's table.
    static bool trails() { return true; }
    /// What a scenario may change (ADR-0002 item 7).
    std::vector<arena_sim::Tunable> tunables() const;
    bool setTunable(const std::string& key, double value);

private:
    termite::core::Config config_;
};

}  // namespace termite_web

#endif  // TERMITE_WEB_NODE_H
