// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Copyright (C) 2026 Daniel Henrique Joppi
// SPDX-License-Identifier: GPL-2.0-only

/**
 * The world's embind surface: what a page's JavaScript may call on any
 * protocol's module (ADR-0002 item 4). Construction, running, interaction and
 * read-only inspection of the world; nothing here computes a route. Each
 * protocol's bindings.cpp calls bindWorld() and then registers its own World
 * (built by scenario name, with its tunables) and its `decode`.
 */
#ifndef ARENA_SIM_BINDINGS_H
#define ARENA_SIM_BINDINGS_H

#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <cstdint>
#include <string>
#include <vector>

#include "arena_sim/scenarios.h"
#include "arena_sim/world.h"

namespace arena_sim {
namespace bind {

using emscripten::convertJSArrayToNumberVector;
using emscripten::typed_memory_view;
using emscripten::val;

/// Positions as a flat [x, y, z, up, ...] Float64Array copy.
inline val positions(const arena_sim::World& w) {
    std::vector<double> out;
    out.reserve(w.nodeCount() * 4);
    for (int i = 0; i < w.nodeCount(); ++i) {
        const arena_sim::Vec3 p = w.position(i);
        out.push_back(p.x);
        out.push_back(p.y);
        out.push_back(p.z);
        out.push_back(w.nodeUp(i) ? 1 : 0);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Drain the event log as a flat [t, kind, node, peer, a, b, v, ...] array.
inline val drainEvents(arena_sim::World& w) {
    std::vector<double> out;
    out.reserve(w.log().size() * 7);
    for (const arena_sim::LogEvent& e : w.log()) {
        out.push_back(e.t);
        out.push_back(static_cast<double>(e.kind));
        out.push_back(e.node);
        out.push_back(e.peer);
        out.push_back(e.a);
        out.push_back(e.b);
        out.push_back(e.v);
    }
    w.clearLog();
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Current radio links as a flat [a, b, ...] Int32Array (a < b).
inline val links(const arena_sim::World& w) {
    std::vector<int> out;
    for (int a = 0; a < w.nodeCount(); ++a)
        for (int b = a + 1; b < w.nodeCount(); ++b)
            if (w.linkUp(a, b)) {
                out.push_back(a);
                out.push_back(b);
            }
    return val::global("Int32Array").new_(typed_memory_view(out.size(), out.data()));
}

/// What node `n`'s protocol holds, in neutral terms (ADR-0002 item 7), as
/// its glue reports it through arena_sim::Inspector:
///   held      data packets waiting for a route
///   routes    flat [destination, nextHop, weight, value, label, ...]; weight
///             is the chance of that next hop for data, or -1 for a hint (an
///             entry data does not follow); label indexes `labels`
///   labels    the protocol's names for its kinds of entry
///   counters  control frames sent so far, by the protocol's type name
/// Before start() a node has no protocol yet: everything is empty.
inline val inspect(const arena_sim::World& w, int n) {
    struct Collect final : arena_sim::Inspector {
        std::vector<double> rows;
        std::vector<std::string> labels;
        int queued = 0;
        val counters = val::object();
        double label(const char* name) {
            for (std::size_t i = 0; i < labels.size(); ++i)
                if (labels[i] == name) return static_cast<double>(i);
            labels.emplace_back(name);
            return static_cast<double>(labels.size() - 1);
        }
        void route(int dest, int nextHop, double weight, double value, const char* l) override {
            rows.insert(rows.end(), {static_cast<double>(dest), static_cast<double>(nextHop),
                                     weight, value, label(l)});
        }
        void hint(int dest, int nextHop, double value, const char* l) override {
            route(dest, nextHop, -1, value, l);
        }
        void held(int packets) override { queued = packets; }
        void counter(const char* type, std::uint64_t sent) override {
            counters.set(std::string(type), static_cast<double>(sent));
        }
    } c;
    if (n >= 0 && n < w.nodeCount() && w.protocol(n)) w.protocol(n)->inspect(c);
    val out = val::object();
    out.set("held", c.queued);
    out.set("routes", val::global("Float64Array").new_(typed_memory_view(c.rows.size(), c.rows.data())));
    val names = val::array();
    for (const std::string& l : c.labels) names.call<void>("push", l);
    out.set("labels", names);
    out.set("counters", c.counters);
    return out;
}

/// Flow definitions as a flat [src, dst, rate, start, stop, ...] array (the
/// ns-3 export kit, #640, writes them as a --flowsFile).
inline val flowSpecs(const arena_sim::World& w) {
    std::vector<double> out;
    for (const arena_sim::Flow& f : w.flows()) {
        out.push_back(f.src);
        out.push_back(f.dst);
        out.push_back(f.rate);
        out.push_back(f.start);
        out.push_back(f.stop);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Flow stats as a flat [src, dst, sent, delivered, delaySum, ...] array.
inline val flowStats(const arena_sim::World& w) {
    std::vector<double> out;
    for (const arena_sim::Flow& f : w.flows()) {
        out.push_back(f.src);
        out.push_back(f.dst);
        out.push_back(f.sent);
        out.push_back(f.delivered);
        out.push_back(f.delaySum);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

inline void setMobility(arena_sim::World& w, int node, int kind, double a, double b, double c, bool threeD) {
    arena_sim::Mobility m;
    m.kind = static_cast<arena_sim::MobilityKind>(kind);
    if (m.kind == arena_sim::MobilityKind::GaussMarkov) {
        m.gmMeanSpeed = a;
        m.gmAlpha = b;
        m.threeD = threeD;
    } else {
        m.speedMin = a;
        m.speedMax = b;
        m.pause = c;
    }
    w.setMobility(node, m);
}

// #575: a fixed route (a bus line) through flat [x0, y0, z0, x1, ...] waypoints,
// driven at `speed` m/s, looping.
inline void setRoute(arena_sim::World& w, int node, const val& xyz, double speed) {
    const std::vector<double> v = convertJSArrayToNumberVector<double>(xyz);
    arena_sim::Mobility m;
    m.kind = arena_sim::MobilityKind::Route;
    m.speedMin = speed;
    for (std::size_t i = 0; i + 2 < v.size(); i += 3)
        m.route.push_back(arena_sim::Vec3{v[i], v[i + 1], v[i + 2]});
    w.setMobility(node, m);
}

// #575 orbit binding: a circular orbit around the field's centre, with its
// plane in degrees and its period in seconds (the launch-window level).
inline void setOrbit(arena_sim::World& w, int node, double radius, double incDeg, double raanDeg, double phaseDeg,
              double periodS) {
    constexpr double kPi = 3.141592653589793;
    arena_sim::Mobility m;
    m.kind = arena_sim::MobilityKind::Orbit;
    m.orbitRadius = radius;
    m.orbitInc = incDeg * kPi / 180;
    m.orbitRaan = raanDeg * kPi / 180;
    m.orbitPhase = phaseDeg * kPi / 180;
    m.orbitRate = periodS > 0 ? 2 * kPi / periodS : 0;
    w.setMobility(node, m);
}

// #575: an attenuation zone from a flat [x0, y0, x1, y1, ...] polygon.
inline void addAttenuationZone(arena_sim::World& w, const val& xy, double factor, double top) {
    w.addAttenuationZone(convertJSArrayToNumberVector<double>(xy), factor, top > 0 ? top : 30);
}

// #582: a jamming zone from a flat [x0, y0, x1, y1, ...] polygon, active over
// [from, until) and moving at (vx, vy) m/s.
inline void addJammingZone(arena_sim::World& w, const val& xy, double from, double until, double vx, double vy) {
    w.addJammingZone(convertJSArrayToNumberVector<double>(xy), from, until, vx, vy);
}

// X-ray (#637): the bytes of ant transmission `id` (a copy), or an empty array
// once the ring has dropped it. Read-only.
inline val antBytes(const arena_sim::World& w, double id) {
    const std::vector<std::uint8_t>& b = w.antBytes(static_cast<std::uint64_t>(id));
    return val::global("Uint8Array").new_(typed_memory_view(b.size(), b.data()));
}

inline val scenarioList() {
    val arr = val::array();
    for (const std::string& s : arena_sim::scenarioNames()) arr.call<void>("push", s);
    return arr;
}

/// A protocol's world built from `seed` and a built-in scenario's name ("":
/// an empty world); null for an unknown name. Its constructor in JavaScript.
template <typename W>
W* makeWorld(double seed, const std::string& scenario) {
    W* w = new W(static_cast<std::uint64_t>(seed));
    if (!scenario.empty() && !buildScenario(*w, scenario)) {
        delete w;
        return nullptr;
    }
    return w;
}

/// What a scenario may change (ADR-0002 item 7), as the protocol's glue
/// lists it: [{key, value, default, min, max, options?}, ...].
template <typename W>
val tunables(const W& w) {
    val arr = val::array();
    for (const Tunable& t : w.tunables()) {
        val o = val::object();
        o.set("key", t.key);
        o.set("value", t.value);
        o.set("default", t.fallback);
        o.set("min", t.min);
        o.set("max", t.max);
        if (!t.kind.empty()) o.set("kind", t.kind);
        if (!t.options.empty()) {
            val names = val::array();
            for (const std::string& n : t.options) names.call<void>("push", n);
            o.set("options", names);
        }
        arr.call<void>("push", o);
    }
    return arr;
}

/// Register `scenarios()` and the world's own class, ArenaWorld: the base of
/// every protocol's World, so its methods are the same in every module.
inline void bindWorld() {
    using emscripten::class_;
    using emscripten::optional_override;
    emscripten::function("scenarios", &scenarioList);
    class_<World>("ArenaWorld")
        .function("setArea", &World::setArea)
        .function("setDiskChannel", &World::setDiskChannel)
        .function("setUrbanChannel", &World::setUrbanChannel)
        .function("setIslChannel", &World::setIslChannel)
        .function("addIslLink", &World::addIslLink)
        .function("cutIslLink", &World::cutIslLink)
        .function("addNode", &World::addNode)
        .function("setNodeRange", &World::setNodeRange)
        .function("nodeRange", &World::nodeRange)
        .function("setBattery", &World::setBattery)
        .function("batteryLeft", &World::batteryLeft)
        .function("setGroundStation", &World::setGroundStation)
        .function("setBitrate", &World::setBitrate)
        .function("setMixedChannel", &World::setMixedChannel)
        .function("setSatellite", &World::setSatellite)
        .function("scheduleNodeUp", &World::scheduleNodeUp)
        .function("addFlow", &World::addFlow)
        .function("start", &World::start)
        .function("advanceTo", &World::advanceTo)
        .function("now", &World::now)
        .function("moveNode", &World::moveNode)
        .function("setNodeUp", &World::setNodeUp)
        .function("nodeCount", &World::nodeCount)
        .function("range", &World::range)
        .function("blocksX", &World::urbanBlocksX)
        .function("blocksY", &World::urbanBlocksY)
        .function("streetWidth", &World::streetWidth)
        .function("inspect", &inspect)
        .function("setMobility", &setMobility)
        .function("setRoute", &setRoute)
        .function("setOrbit", &setOrbit)
        .function("addAttenuationZone", &addAttenuationZone)
        .function("zones", optional_override([](const World& w) {
                      const std::vector<double> z = w.zonesFlat();
                      return val::global("Float64Array").new_(typed_memory_view(z.size(), z.data()));
                  }))
        .function("addJammingZone", &addJammingZone)
        .function("jamZones", optional_override([](const World& w) {
                      const std::vector<double> z = w.jamZonesFlat();
                      return val::global("Float64Array").new_(typed_memory_view(z.size(), z.data()));
                  }))
        // As a double: a uint64 would reach JS as a BigInt and poison arithmetic.
        .function("antTransmissions", optional_override([](const World& w) {
                      return static_cast<double>(w.antTransmissions());
                  }))
        // [type, count, type, count, ...], types ascending
        .function("antTransmissionsByType", optional_override([](const World& w) {
                      std::vector<double> z;
                      for (const auto& [type, n] : w.antTransmissionsByType()) {
                          z.push_back(type);
                          z.push_back(static_cast<double>(n));
                      }
                      return val::global("Float64Array").new_(typed_memory_view(z.size(), z.data()));
                  }))
        .function("antBytes", &antBytes)
        .function("channel",
                  optional_override([](const World& w) { return static_cast<int>(w.channel()); }))
        .function("areaX", optional_override([](const World& w) { return w.area().x; }))
        .function("areaY", optional_override([](const World& w) { return w.area().y; }))
        .function("areaZ", optional_override([](const World& w) { return w.area().z; }))
        .function("positions", &positions)
        .function("links", &links)
        .function("drainEvents", &drainEvents)
        .function("flowStats", &flowStats)
        .function("flowSpecs", &flowSpecs);
}

}  // namespace bind
}  // namespace arena_sim

#endif  // ARENA_SIM_BINDINGS_H
