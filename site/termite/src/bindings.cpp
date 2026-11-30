// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * Termite's part of the module's embind surface (ADR-0002 item 4): its World
 * (the world's own surface is arena_sim/bindings.h, the same for every
 * protocol) and `decode`. Nothing here computes a route.
 */
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <string>

#include "arena_sim/bindings.h"
#include "termite_web/node.h"
#include "termite_web/xray.h"

using namespace emscripten;

namespace {

// X-ray: bytes -> the core codec's decoding, as JSON (termite_web::termiteJson).
std::string decode(const val& bytes) {
    return termite_web::termiteJson(convertJSArrayToNumberVector<std::uint8_t>(bytes));
}

}  // namespace

EMSCRIPTEN_BINDINGS(termite) {
    arena_sim::bind::bindWorld();
    function("decode", &decode);
    // Whether inspect() reports routes: not yet (termite_web::World::trails).
    constant("trails", termite_web::World::trails());
    class_<termite_web::World, base<arena_sim::World>>("World")
        .constructor(&arena_sim::bind::makeWorld<termite_web::World>, allow_raw_pointers())
        .function("tunables", &arena_sim::bind::tunables<termite_web::World>)
        .function("setTunable", &termite_web::World::setTunable);
}
