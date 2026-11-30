// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * A host for a glue's own tests (#443), for tests only: no page or trace
 * runner includes it.
 *
 * `RecordingHost` is an IHost that records what the glue asks of it (frames
 * sent by kind, deliveries, drops with their reason, packets held) and can be
 * switched off while it sends its n-th frame: the frame goes on the air, then
 * the node is off and its glue's poweredOff() runs, as arena_sim::World does
 * when a transmission empties a battery. What the glue asks after that is
 * counted apart: an off node must deliver nothing, send no data and hold no
 * packet.
 *
 * `Bench` puts a few nodes on a graph (a line by default: each hears its two
 * neighbours), carries their frames one millisecond later, reports a unicast to
 * a node out of reach back to its sender as a failed transmission, lets a test
 * break a link at a given time, and runs timers in time order, by hand. It is not the World: no radio, no mobility, no battery model. It
 * exists so that a test can stop a node at any one of its sends inside a real
 * exchange of the protocol's own core (golden rule 10: nothing here routes).
 */
#ifndef ARENA_SIM_TEST_HOST_H
#define ARENA_SIM_TEST_HOST_H

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "arena_sim/world.h"

namespace arena_sim::test {

class Bench;

/// What the glue did, before and after its node went off.
struct Record {
    int controlSent = 0, dataSent = 0, delivered = 0, queued = 0;
    std::vector<DropReason> drops;
};

class RecordingHost final : public IHost {
public:
    RecordingHost(int id, Bench* bench = nullptr)
        : id_(id), bench_(bench), core_(0x9e3779b97f4a7c15ULL * (id + 1)), timer_(0xc2b2ae3d27d4eb4fULL * (id + 1)) {}

    /// The node this host serves: its poweredOff() runs when the host goes off.
    IProtocolNode* node = nullptr;
    Record before, after;  ///< while on; once off
    bool on = true;
    /// Switch off while sending the n-th frame (1 = the first); 0: never.
    /// With dataOnly, only data frames are counted.
    int offAtSend = 0;
    bool dataOnly = false;
    int sends = 0;      ///< frames counted toward offAtSend
    double offTime = -1;  ///< when it went off
    int heldOff = 0;      ///< the most packets inspect() showed held while off, after any event
    double clock = 0;   ///< time, when there is no bench

    int id() const override { return id_; }
    double now() const override;
    bool up() const override { return on; }
    // Two streams, as World's: a timer's jitter never moves a core draw.
    double uniform() override { return next(core_); }
    int uniformInt(int n) override { return n > 0 ? static_cast<int>(next(core_) * n) % n : 0; }
    double jitter() override { return next(timer_); }
    void schedule(double delay, std::function<void()> fn) override;
    void scheduleAt(double when, std::function<void()> fn) override;
    void send(int to, Frame frame) override;
    void deliver(const DataPacket&, int) override { ++rec().delivered; }
    void dropped(const DataPacket&, DropReason reason) override {
        rec().drops.push_back(reason);
        if (!on) dropTimes.push_back(now());
    }
    std::vector<double> dropTimes;  ///< when each drop after going off came
    void queued(const DataPacket&) override { ++rec().queued; }
    void routeChanged(int, int, bool) override {}
    double energyFraction() const override { return on ? 1.0 : 0.0; }
    bool kinematics(Kinematics&) const override { return false; }

    /// Off now, as a battery that ran out between two calls.
    void switchOff() {
        if (!on) return;
        on = false;
        offTime = now();
        if (node) node->poweredOff();
    }

private:
    Record& rec() { return on ? before : after; }
    static double next(std::uint64_t& state) {  // splitmix64, seeded per host and stream
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        z ^= z >> 31;
        return static_cast<double>(z >> 11) * 0x1.0p-53;
    }

    int id_;
    Bench* bench_;
    std::uint64_t core_, timer_;
};

/// Nodes 0..n-1 on a graph; by default a line, where node i hears i-1 and i+1.
class Bench {
public:
    using Edges = std::vector<std::pair<int, int>>;
    static constexpr double kHop = 0.001;  ///< a frame arrives this long after it is sent
    static constexpr double kMacGiveUp = 0.01;  ///< a unicast out of reach fails this long after

    explicit Bench(int n, Edges edges = {}) {
        for (int i = 0; i < n; ++i) hosts_.push_back(std::make_unique<RecordingHost>(i, this));
        if (edges.empty())
            for (int i = 0; i + 1 < n; ++i) edges.emplace_back(i, i + 1);
        for (auto [a, b] : edges) link(a, b, true);
    }
    /// Make or break the link a-b (both ways).
    void link(int a, int b, bool up) {
        if (up) {
            links_.insert({a, b});
            links_.insert({b, a});
        } else {
            links_.erase({a, b});
            links_.erase({b, a});
        }
    }
    RecordingHost& host(int i) { return *hosts_[static_cast<std::size_t>(i)]; }
    int size() const { return static_cast<int>(hosts_.size()); }
    double now() const { return now_; }
    int failedSends = 0;  ///< unicasts reported back to a node that was on as failed (txFailed)
    /// Data frames each link has carried (either way), for a test that breaks the busiest.
    int dataOn(int a, int b) const {
        const auto it = carried_.find({std::min(a, b), std::max(a, b)});
        return it == carried_.end() ? 0 : it->second;
    }

    /// Each node's glue; start() runs for each, in order.
    void attach(std::vector<IProtocolNode*> nodes) {
        nodes_ = std::move(nodes);
        for (std::size_t i = 0; i < nodes_.size(); ++i) hosts_[i]->node = nodes_[i];
        for (IProtocolNode* n : nodes_) n->start();
    }

    void at(double when, std::function<void()> fn) {
        queue_.emplace(std::make_pair(when < now_ ? now_ : when, seq_++), std::move(fn));
    }

    /// Run every event due up to `until`, in time order (ties in the order armed).
    void runUntil(double until) {
        while (!queue_.empty() && queue_.begin()->first.first <= until) {
            auto it = queue_.begin();
            now_ = it->first.first;
            std::function<void()> fn = std::move(it->second);
            queue_.erase(it);
            fn();
            // After each event, what a node that is off still holds, by its own inspect()
            for (std::size_t i = 0; i < nodes_.size(); ++i)
                if (!hosts_[i]->on) hosts_[i]->heldOff = std::max(hosts_[i]->heldOff, heldBy(*nodes_[i]));
        }
        now_ = until;
    }

    /// A frame `from` put on the air: to its neighbours, or back as a failure.
    void carry(int from, int to, const Frame& f) {
        const auto reach = [&](int n) { return links_.count({from, n}) > 0; };
        if (to == kBroadcast) {
            for (int n = 0; n < size(); ++n)
                if (reach(n)) at(now_ + kHop, [this, n, from, f] { arrive(n, from, f); });
            return;
        }
        // A unicast is heard by the sender's other neighbours, whether it reaches its addressee or not (as World).
        for (int n = 0; n < size(); ++n)
            if (reach(n) && n != to) at(now_ + kHop, [this, n, from, f] { overhear(n, from, f); });
        if (reach(to)) {
            if (f.kind == FrameKind::Data) ++carried_[{std::min(from, to), std::max(from, to)}];
            at(now_ + kHop, [this, to, from, f] { arrive(to, from, f); });
        } else {
            at(now_ + kMacGiveUp, [this, from, to, f] {
                RecordingHost& me = host(from);
                if (!me.on) {
                    if (f.kind == FrameKind::Data) me.dropped(f.data, DropReason::NodeOff);
                    return;
                }
                ++failedSends;
                nodes_[static_cast<std::size_t>(from)]->txFailed(to, f);
            });
        }
    }

private:
    static int heldBy(const IProtocolNode& node) {
        struct Held final : Inspector {
            int n = 0;
            void route(int, int, double, double, const char*) override {}
            void hint(int, int, double, const char*) override {}
            void held(int packets) override { n += packets; }
            void counter(const char*, std::uint64_t) override {}
        } in;
        node.inspect(in);
        return in.n;
    }
    void arrive(int n, int from, const Frame& f) {
        RecordingHost& h = host(n);
        if (!h.on) {
            if (f.kind == FrameKind::Data) h.dropped(f.data, DropReason::NodeOff);
            return;
        }
        nodes_[static_cast<std::size_t>(n)]->receive(from, f);
    }
    void overhear(int n, int from, const Frame& f) {
        IProtocolNode* node = nodes_[static_cast<std::size_t>(n)];
        if (host(n).on && node->overhears()) node->overheard(from, f);
    }

    std::vector<std::unique_ptr<RecordingHost>> hosts_;
    std::vector<IProtocolNode*> nodes_;
    std::set<std::pair<int, int>> links_;
    std::map<std::pair<int, int>, int> carried_;
    std::map<std::pair<double, std::uint64_t>, std::function<void()>> queue_;
    std::uint64_t seq_ = 0;
    double now_ = 0;
};

inline double RecordingHost::now() const { return bench_ ? bench_->now() : clock; }
inline void RecordingHost::schedule(double delay, std::function<void()> fn) {
    if (bench_) bench_->at(now() + delay, std::move(fn));
}
inline void RecordingHost::scheduleAt(double when, std::function<void()> fn) {
    if (bench_) bench_->at(when, std::move(fn));
}
inline void RecordingHost::send(int to, Frame frame) {
    const bool data = frame.kind == FrameKind::Data;
    Record& r = rec();
    ++(data ? r.dataSent : r.controlSent);
    if (!on) return;  // an off node's frame never reaches the air
    if (bench_) bench_->carry(id_, to, frame);
    if (!dataOnly || data) ++sends;
    if (offAtSend > 0 && sends == offAtSend) switchOff();  // this frame emptied the battery
}

/// Where a sweep runs: the graph, its two ends (a flow each way between them)
/// and, at `breakAt` (none when < 0), the one link of `breakable` that has
/// carried the most data frames so far breaks: the one the core's route uses.
struct Shape {
    std::string name;
    int nodes = 4;
    Bench::Edges edges;  ///< empty: a line
    int a = 0, b = 3;
    double breakAt = -1;
    Bench::Edges breakable;
};

/// A line of four; and a diamond (0-1, 0-2, 1-3, 2-3) whose busier link into
/// node 3 breaks at 3.2 s, so that sends fail and the core looks for the other way.
inline std::vector<Shape> shapes() {
    return {Shape{"a line of four", 4, {}, 0, 3, -1, {}},
            Shape{"a diamond whose busier link into node 3 breaks at 3.2 s", 4, {{0, 1}, {0, 2}, {1, 3}, {2, 3}}, 0, 3, 3.2,
                  {{1, 3}, {2, 3}}}};
}

/// The off-node question, asked of one glue at every send of every node.
///
/// `make(host, i)` builds node i's glue on `host`. On `shape`, the two ends
/// send `packets` data packets each way, `gap` seconds apart, for `seconds`.
/// First a run where no node goes off, which must deliver; then, for every
/// node and every k up to the number of frames that node sent in that run, a
/// run where it goes off while sending its k-th. After it is off, its glue must
/// deliver nothing, send no data, queue nothing, and hold no packet (its own
/// inspect(), read after every event of the run); every packet it drops then
/// is dropped as NodeOff, but one: the
/// packet in hand when the call began may keep the NoRoute the core had
/// already decided for it (a source that holds nothing while its discovery
/// starts, as ARA's), dropped at the instant the node went off.
struct SweepResult {
    int runs = 0, failures = 0, deliveredOn = 0, failedSendsOn = 0;
};

template <typename Make>
SweepResult sweep(const char* name, Make make, const Shape& shape, int packets = 6, double gap = 0.5,
                  double seconds = 12.0, int printLimit = 5) {
    const int nodes = shape.nodes;
    using NodePtr = std::unique_ptr<IProtocolNode>;
    int failedOn = 0;
    auto runOnce = [&](int victim, int k, std::vector<Record>& befores, std::vector<Record>& afters, bool& wentOff,
                       int& lateNoRoute, int& heldOff) {
        Bench b(nodes, shape.edges);
        std::vector<NodePtr> owned;
        std::vector<IProtocolNode*> raw;
        for (int i = 0; i < nodes; ++i) {
            owned.push_back(make(b.host(i), i));
            raw.push_back(owned.back().get());
        }
        if (victim >= 0) b.host(victim).offAtSend = k;
        b.attach(raw);
        for (int s = 0; s < packets; ++s) {
            const double t = 1.0 + s * gap;
            for (auto [src, dst, flow] : {std::tuple{shape.a, shape.b, 0}, std::tuple{shape.b, shape.a, 1}}) {
                b.at(t, [&b, &raw, src, dst, flow, s, t] {
                    if (!b.host(src).on) return;
                    DataPacket p;
                    p.flow = flow;
                    p.seq = s;
                    p.src = src;
                    p.dst = dst;
                    p.created = t;
                    p.ttl = 16;
                    raw[static_cast<std::size_t>(src)]->originate(p);
                });
            }
        }
        if (shape.breakAt >= 0)
            b.at(shape.breakAt, [&b, &shape] {
                auto busiest = shape.breakable.front();
                for (auto e : shape.breakable)
                    if (b.dataOn(e.first, e.second) > b.dataOn(busiest.first, busiest.second)) busiest = e;
                b.link(busiest.first, busiest.second, false);
            });
        b.runUntil(seconds);
        befores.clear();
        afters.clear();
        for (int i = 0; i < nodes; ++i) {
            befores.push_back(b.host(i).before);
            afters.push_back(b.host(i).after);
        }
        wentOff = victim >= 0 && !b.host(victim).on;
        heldOff = victim >= 0 ? b.host(victim).heldOff : 0;
        if (victim < 0) failedOn = b.failedSends;
        lateNoRoute = 0;  // NoRoute drops after going off, other than at that instant
        if (victim >= 0) {
            const RecordingHost& v = b.host(victim);
            for (std::size_t i = 0; i < v.after.drops.size(); ++i)
                if (v.after.drops[i] == DropReason::NoRoute && v.dropTimes[i] != v.offTime) ++lateNoRoute;
        }
    };

    SweepResult res;
    std::vector<Record> befores, afters;
    bool wentOff = false;
    int lateNoRoute = 0, heldOff = 0;
    runOnce(-1, 0, befores, afters, wentOff, lateNoRoute, heldOff);
    res.failedSendsOn = failedOn;
    std::vector<int> sendsOf;
    for (int i = 0; i < nodes; ++i) {
        res.deliveredOn += befores[static_cast<std::size_t>(i)].delivered;
        sendsOf.push_back(befores[static_cast<std::size_t>(i)].controlSent + befores[static_cast<std::size_t>(i)].dataSent);
    }
    int printed = 0;
    for (int victim = 0; victim < nodes; ++victim) {
        for (int k = 1; k <= sendsOf[static_cast<std::size_t>(victim)]; ++k) {
            runOnce(victim, k, befores, afters, wentOff, lateNoRoute, heldOff);
            ++res.runs;
            const Record& a = afters[static_cast<std::size_t>(victim)];
            bool ok = wentOff && a.delivered == 0 && a.dataSent == 0 && a.queued == 0 && heldOff == 0;
            int noRoute = 0;
            for (DropReason r : a.drops) {
                if (r == DropReason::NoRoute) ++noRoute;
                else ok = ok && r == DropReason::NodeOff;
            }
            ok = ok && noRoute <= 1 && lateNoRoute == 0;
            if (!ok) {
                ++res.failures;
                if (printed++ < printLimit) {
                    std::printf("     %s, %s: node %d off at its send %d: after, %d delivered, %d data sent, %d queued, %d held, dropped [",
                                name, shape.name.c_str(), victim, k, a.delivered, a.dataSent, a.queued, heldOff);
                    for (DropReason r : a.drops) std::printf(" %d", static_cast<int>(r));
                    std::printf(" ]%s\n", wentOff ? "" : " (never went off)");
                }
            }
        }
    }
    return res;
}

/// Prints a sweep's verdict as checks; returns the number that failed.
inline int report(const char* name, const Shape& shape, const SweepResult& r) {
    int failed = 0;
    auto check = [&](bool ok, const char* what) {
        if (!ok) ++failed;
        std::printf("%s %s\n", ok ? "ok  " : "FAIL", what);
    };
    char line[300];
    std::snprintf(line, sizeof line, "%s on %s, no node off: it delivers (%d packets; %d sends failed)", name,
                  shape.name.c_str(), r.deliveredOn, r.failedSendsOn);
    check(r.deliveredOn > 0 && (shape.breakAt < 0 || r.failedSendsOn > 0), line);
    std::snprintf(line, sizeof line,
                  "%s on %s, each node off at each of its sends (%d runs): an off node delivers nothing, sends no data, holds no packet (%d failed)",
                  name, shape.name.c_str(), r.runs, r.failures);
    check(r.runs > 0 && r.failures == 0, line);
    return failed;
}

/// Every shape, swept and reported: the whole of a glue's test.
template <typename Make>
int sweepAll(const char* name, Make make) {
    int failed = 0;
    for (const Shape& s : shapes()) failed += report(name, s, sweep(name, make, s));
    return failed;
}

}  // namespace arena_sim::test

#endif  // ARENA_SIM_TEST_HOST_H
