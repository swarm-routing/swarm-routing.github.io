// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * BeeAdHoc's part of the module's embind surface (ADR-0002 item 4): its World
 * (the world's own surface is arena_sim/bindings.h, the same for every
 * protocol) and `decode`. Nothing here computes a route.
 */
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <string>

#include "arena_sim/bindings.h"
#include "bee_web/node.h"
#include "bee_web/xray.h"

using namespace emscripten;

namespace {

// X-ray: bytes -> the core codecs' decoding, as JSON (bee_web::beeJson).
std::string decode(const val& bytes) {
    return bee_web::beeJson(convertJSArrayToNumberVector<std::uint8_t>(bytes));
}

}  // namespace

EMSCRIPTEN_BINDINGS(beeadhoc) {
    arena_sim::bind::bindWorld();
    function("decode", &decode);
    // Whether inspect() reports routes: true once the pinned core can list its foragers (BeeAdHoc#304).
    constant("trails", bee_web::World::trails());
    class_<bee_web::World, base<arena_sim::World>>("World")
        .constructor(&arena_sim::bind::makeWorld<bee_web::World>, allow_raw_pointers())
        .function("tunables", &arena_sim::bind::tunables<bee_web::World>)
        .function("setTunable", &bee_web::World::setTunable);
}
