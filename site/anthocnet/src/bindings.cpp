// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Daniel Henrique Joppi

/**
 * Embind surface of the browser adapter: what the learn site's JavaScript may
 * call. Construction, running, interaction, and *read-only* inspection of the
 * core's state. Nothing here computes a route; it reports what the core holds.
 */
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include "ahn_web/scenarios.h"
#include "ahn_web/sim.h"
#include "ahn_web/xray.h"

using namespace emscripten;
using ahn_web::World;

namespace {

/// Positions as a flat [x, y, z, up, ...] Float64Array copy.
val positions(const World& w) {
    std::vector<double> out;
    out.reserve(w.nodeCount() * 4);
    for (int i = 0; i < w.nodeCount(); ++i) {
        const ahn_web::Vec3 p = w.position(i);
        out.push_back(p.x);
        out.push_back(p.y);
        out.push_back(p.z);
        out.push_back(w.nodeUp(i) ? 1 : 0);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Drain the event log as a flat [t, kind, node, peer, a, b, v, ...] array.
val drainEvents(World& w) {
    std::vector<double> out;
    out.reserve(w.log().size() * 7);
    for (const ahn_web::LogEvent& e : w.log()) {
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
val links(const World& w) {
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
val inspect(const arena_sim::World& w, int n) {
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

/// Node `n`'s pheromone row for `dest`: flat [neighbour, regular, virtual, ...]
/// straight from the core's PheromoneTable (no recomputation).
val pheromone(const World& w, int n, int dest) {
    const auto& t = w.logic(n).table();
    std::vector<double> out;
    for (int nb : t.neighbors()) {
        out.push_back(nb);
        out.push_back(t.getPheromoneRegular(dest, nb));
        out.push_back(t.getPheromoneVirtual(dest, nb));
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// The distribution node `n`'s core samples a *data* next hop for `dest`
/// from (betaData, `prevHop` excluded per A1): flat [neighbour, p, ...].
/// Straight from PheromoneTable::nextHopDistribution -- no recomputation.
val distribution(const World& w, int n, int dest, int prevHop) {
    const auto& logic = w.logic(n);
    std::vector<double> out;
    for (const auto& e :
         logic.table().nextHopDistribution(dest, false, logic.config().betaData, prevHop)) {
        out.push_back(e.first);
        out.push_back(e.second);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Destinations node `n` holds regular pheromone for.
val destinations(const World& w, int n) {
    std::vector<int> out(w.logic(n).table().regularDestinations().begin(),
                         w.logic(n).table().regularDestinations().end());
    return val::global("Int32Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Flow definitions as a flat [src, dst, rate, start, stop, ...] array (the
/// ns-3 export kit, #640, writes them as a --flowsFile).
val flowSpecs(const World& w) {
    std::vector<double> out;
    for (const ahn_web::Flow& f : w.flows()) {
        out.push_back(f.src);
        out.push_back(f.dst);
        out.push_back(f.rate);
        out.push_back(f.start);
        out.push_back(f.stop);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

/// Flow stats as a flat [src, dst, sent, delivered, delaySum, ...] array.
val flowStats(const World& w) {
    std::vector<double> out;
    for (const ahn_web::Flow& f : w.flows()) {
        out.push_back(f.src);
        out.push_back(f.dst);
        out.push_back(f.sent);
        out.push_back(f.delivered);
        out.push_back(f.delaySum);
    }
    return val::global("Float64Array").new_(typed_memory_view(out.size(), out.data()));
}

World* makeWorld(double seed, const std::string& scenario) {
    World* w = new World(static_cast<std::uint64_t>(seed));
    if (!scenario.empty() && !ahn_web::buildScenario(*w, scenario)) {
        delete w;
        return nullptr;
    }
    return w;
}

void setMobility(World& w, int node, int kind, double a, double b, double c, bool threeD) {
    ahn_web::Mobility m;
    m.kind = static_cast<ahn_web::MobilityKind>(kind);
    if (m.kind == ahn_web::MobilityKind::GaussMarkov) {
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
void setRoute(World& w, int node, const val& xyz, double speed) {
    const std::vector<double> v = convertJSArrayToNumberVector<double>(xyz);
    ahn_web::Mobility m;
    m.kind = ahn_web::MobilityKind::Route;
    m.speedMin = speed;
    for (std::size_t i = 0; i + 2 < v.size(); i += 3)
        m.route.push_back(ahn_web::Vec3{v[i], v[i + 1], v[i + 2]});
    w.setMobility(node, m);
}

// #575 orbit binding: a circular orbit around the field's centre, with its
// plane in degrees and its period in seconds (the launch-window level).
void setOrbit(World& w, int node, double radius, double incDeg, double raanDeg, double phaseDeg,
              double periodS) {
    constexpr double kPi = 3.141592653589793;
    ahn_web::Mobility m;
    m.kind = ahn_web::MobilityKind::Orbit;
    m.orbitRadius = radius;
    m.orbitInc = incDeg * kPi / 180;
    m.orbitRaan = raanDeg * kPi / 180;
    m.orbitPhase = phaseDeg * kPi / 180;
    m.orbitRate = periodS > 0 ? 2 * kPi / periodS : 0;
    w.setMobility(node, m);
}

// #575: an attenuation zone from a flat [x0, y0, x1, y1, ...] polygon.
void addAttenuationZone(World& w, const val& xy, double factor, double top) {
    w.addAttenuationZone(convertJSArrayToNumberVector<double>(xy), factor, top > 0 ? top : 30);
}

// #582: a jamming zone from a flat [x0, y0, x1, y1, ...] polygon, active over
// [from, until) and moving at (vx, vy) m/s.
void addJammingZone(World& w, const val& xy, double from, double until, double vx, double vy) {
    w.addJammingZone(convertJSArrayToNumberVector<double>(xy), from, until, vx, vy);
}

/// What a scenario may change (ADR-0002 item 7), as the glue lists it:
/// [{key, value, default, min, max, options?}, ...].
val tunables(const World& w) {
    val arr = val::array();
    for (const arena_sim::Tunable& t : w.tunables()) {
        val o = val::object();
        o.set("key", t.key);
        o.set("value", t.value);
        o.set("default", t.fallback);
        o.set("min", t.min);
        o.set("max", t.max);
        if (!t.options.empty()) {
            val names = val::array();
            for (const std::string& n : t.options) names.call<void>("push", n);
            o.set("options", names);
        }
        arr.call<void>("push", o);
    }
    return arr;
}

// X-ray (#637): the bytes of ant transmission `id` (a copy), or an empty array
// once the ring has dropped it. Read-only.
val antBytes(const World& w, double id) {
    const std::vector<std::uint8_t>& b = w.antBytes(static_cast<std::uint64_t>(id));
    return val::global("Uint8Array").new_(typed_memory_view(b.size(), b.data()));
}

// X-ray: bytes -> the core codec's decoding, as JSON (ahn_web::antJson). The
// module's `decode` (ADR-0002 item 7).
std::string decode(const val& bytes) {
    return ahn_web::antJson(convertJSArrayToNumberVector<std::uint8_t>(bytes));
}

val scenarioList() {
    val arr = val::array();
    for (const std::string& s : ahn_web::scenarioNames()) arr.call<void>("push", s);
    return arr;
}

}  // namespace

EMSCRIPTEN_BINDINGS(anthocnet) {
    function("scenarios", &scenarioList);
    function("decode", &decode);
    // The world's own surface: the same for every protocol's module (ADR-0002 item 4).
    class_<arena_sim::World>("ArenaWorld")
        .function("setArea", &arena_sim::World::setArea)
        .function("setDiskChannel", &arena_sim::World::setDiskChannel)
        .function("setUrbanChannel", &arena_sim::World::setUrbanChannel)
        .function("setIslChannel", &arena_sim::World::setIslChannel)
        .function("addIslLink", &arena_sim::World::addIslLink)
        .function("cutIslLink", &arena_sim::World::cutIslLink)
        .function("addNode", &arena_sim::World::addNode)
        .function("setNodeRange", &arena_sim::World::setNodeRange)
        .function("nodeRange", &arena_sim::World::nodeRange)
        .function("setBattery", &arena_sim::World::setBattery)
        .function("batteryLeft", &arena_sim::World::batteryLeft)
        .function("setGroundStation", &arena_sim::World::setGroundStation)
        .function("setBitrate", &arena_sim::World::setBitrate)
        .function("setMixedChannel", &arena_sim::World::setMixedChannel)
        .function("setSatellite", &arena_sim::World::setSatellite)
        .function("scheduleNodeUp", &arena_sim::World::scheduleNodeUp)
        .function("addFlow", &arena_sim::World::addFlow)
        .function("start", &arena_sim::World::start)
        .function("advanceTo", &arena_sim::World::advanceTo)
        .function("now", &arena_sim::World::now)
        .function("moveNode", &arena_sim::World::moveNode)
        .function("setNodeUp", &arena_sim::World::setNodeUp)
        .function("nodeCount", &arena_sim::World::nodeCount)
        .function("range", &arena_sim::World::range)
        .function("blocksX", &arena_sim::World::urbanBlocksX)
        .function("blocksY", &arena_sim::World::urbanBlocksY)
        .function("streetWidth", &arena_sim::World::streetWidth)
        .function("inspect", &inspect);
    // AntHocNet's world: built by name, plus what reads or sets AntHocNet's
    // core (the pheromone table, Config, the link metric, the X-ray) and the
    // helpers that still take this type.
    class_<World, base<arena_sim::World>>("World")
        .constructor(&makeWorld, allow_raw_pointers())
        .function("setMobility", &setMobility)
        .function("setRoute", &setRoute)
        .function("setOrbit", &setOrbit)
        .function("addAttenuationZone", &addAttenuationZone)
        .function(
            "zones", optional_override([](const World& w) {
                const std::vector<double> z = w.zonesFlat();
                return val::global("Float64Array").new_(typed_memory_view(z.size(), z.data()));
            }))
        .function("addJammingZone", &addJammingZone)
        .function(
            "jamZones", optional_override([](const World& w) {
                const std::vector<double> z = w.jamZonesFlat();
                return val::global("Float64Array").new_(typed_memory_view(z.size(), z.data()));
            }))
        .function("tunables", &tunables)
        .function("setTunable", &World::setTunable)
        .function("pendingCount", &World::pendingCount)
        // As a double: a uint64 would reach JS as a BigInt and poison arithmetic.
        .function("antTransmissions", optional_override([](const World& w) {
                      return static_cast<double>(w.antTransmissions());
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
        .function("pheromone", &pheromone)
        .function("destinations", &destinations)
        .function("distribution", &distribution)
        .function("flowStats", &flowStats)
        .function("flowSpecs", &flowSpecs);
}
