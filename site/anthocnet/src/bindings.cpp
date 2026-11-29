// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Daniel Henrique Joppi

/**
 * AntHocNet's part of the module's embind surface: its World (the world's own
 * surface is arena_sim/bindings.h, the same for every protocol), its readers
 * of the core's state for AntHocNet's own modes, and `decode`. Nothing here
 * computes a route; it reports what the core holds.
 */
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include "ahn_web/sim.h"
#include "ahn_web/xray.h"
#include "arena_sim/bindings.h"

using namespace emscripten;
using ahn_web::World;

namespace {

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

// X-ray: bytes -> the core codec's decoding, as JSON (ahn_web::antJson). The
// module's `decode` (ADR-0002 item 7).
std::string decode(const val& bytes) {
    return ahn_web::antJson(convertJSArrayToNumberVector<std::uint8_t>(bytes));
}

}  // namespace

EMSCRIPTEN_BINDINGS(anthocnet) {
    arena_sim::bind::bindWorld();
    function("decode", &decode);
    constant("trails", true);  // inspect() reports routes (ADR-0002 item 7)
    // AntHocNet's world: built by name, with its tunables, plus AntHocNet's
    // own readers of its core (the pheromone table, the pending queue) for
    // the modes that are AntHocNet's (ADR-0002 item 8).
    class_<World, base<arena_sim::World>>("World")
        .constructor(&arena_sim::bind::makeWorld<World>, allow_raw_pointers())
        .function("tunables", &arena_sim::bind::tunables<World>)
        .function("setTunable", &World::setTunable)
        .function("pendingCount", &World::pendingCount)
        .function("pheromone", &pheromone)
        .function("destinations", &destinations)
        .function("distribution", &distribution);
}
