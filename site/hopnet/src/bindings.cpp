// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * HOPNET's part of the module's embind surface (ADR-0002 item 4): its World
 * (the world's own surface is arena_sim/bindings.h, the same for every
 * protocol) and `decode`. Nothing here computes a route.
 */
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <string>

#include "arena_sim/bindings.h"
#include "hopnet_web/node.h"
#include "hopnet_web/xray.h"

using namespace emscripten;

namespace {

// X-ray: bytes -> the core codec's decoding, as JSON (hopnet_web::antJson).
std::string decode(const val& bytes) {
    return hopnet_web::antJson(convertJSArrayToNumberVector<std::uint8_t>(bytes));
}

}  // namespace

EMSCRIPTEN_BINDINGS(hopnet) {
    arena_sim::bind::bindWorld();
    function("decode", &decode);
    // Whether inspect() reports routes (hopnet_web::World::trails).
    constant("trails", hopnet_web::World::trails());
    class_<hopnet_web::World, base<arena_sim::World>>("World")
        .constructor(&arena_sim::bind::makeWorld<hopnet_web::World>, allow_raw_pointers())
        .function("tunables", &arena_sim::bind::tunables<hopnet_web::World>)
        .function("setTunable", &hopnet_web::World::setTunable);
}
