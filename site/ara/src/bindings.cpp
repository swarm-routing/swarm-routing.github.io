// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * ARA's part of the module's embind surface (ADR-0002 item 4): its World (the
 * world's own surface is arena_sim/bindings.h, the same for every protocol)
 * and `decode`. Nothing here computes a route.
 */
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <string>

#include "ara_web/node.h"
#include "ara_web/xray.h"
#include "arena_sim/bindings.h"

using namespace emscripten;

namespace {

// X-ray: bytes -> the core codec's decoding, as JSON (ara_web::antJson).
std::string decode(const val& bytes) {
    return ara_web::antJson(convertJSArrayToNumberVector<std::uint8_t>(bytes));
}

}  // namespace

EMSCRIPTEN_BINDINGS(ara) {
    arena_sim::bind::bindWorld();
    function("decode", &decode);
    // Whether inspect() reports routes: true once the pinned core has const readers (ARA#346).
    constant("trails", ara_web::World::trails());
    class_<ara_web::World, base<arena_sim::World>>("World")
        .constructor(&arena_sim::bind::makeWorld<ara_web::World>, allow_raw_pointers())
        .function("tunables", &arena_sim::bind::tunables<ara_web::World>)
        .function("setTunable", &ara_web::World::setTunable);
}
