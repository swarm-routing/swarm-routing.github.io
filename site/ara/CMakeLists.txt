# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: GPL-2.0-only
#
# ARA in the browser simulator (ADR-0002): ARA's own core/, at the commit
# protocols.lock pins, behind the glue in src/node.cpp. One source set, two builds:
#   native:      cmake -S site/ara -B <dir> -DARA_SRC=<ARA checkout> && cmake --build <dir>
#   WebAssembly: emcmake cmake -S site/ara -B <dir> -DARA_SRC=<ARA checkout> && cmake --build <dir>
# Both produce ara-web-trace (the parity runner); the WebAssembly build also
# produces the ES module a page loads (ara.js + ara.wasm).
cmake_minimum_required(VERSION 3.20)
project(ara_web LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# Parity: no floating-point contraction, no fast-math anywhere. A directory
# option, so it reaches ARA's and swarm-core's sources too.
add_compile_options(-ffp-contract=off)

set(ARA_SRC "" CACHE PATH "A checkout of swarm-routing/ARA at the protocols.lock pin")
if(NOT EXISTS "${ARA_SRC}/core/ara-router.h")
  message(FATAL_ERROR "ARA_SRC=${ARA_SRC} is not a checkout of swarm-routing/ARA")
endif()
# The world every protocol plays in: site/sim/ (ADR-0002).
set(SIM ${CMAKE_CURRENT_SOURCE_DIR}/../sim)

# swarm-core, at the release ARA's own swarm-core.lock names; or
# SWARM_CORE_DIR=<swarm-core checkout>/core for a local copy (offline). One
# module for every protocol: site/cmake/swarm-core-from-lock.cmake.
include(${CMAKE_CURRENT_SOURCE_DIR}/../cmake/swarm-core-from-lock.cmake)
swarm_core_from_lock(ARA ${ARA_SRC})

# ARA's core, built by its own CMakeLists.txt (the target ara::core), without
# its tests: they run in ARA's CI.
set(ARA_CORE_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(${ARA_SRC}/core ${CMAKE_CURRENT_BINARY_DIR}/ara-core)

add_library(ara_web STATIC
  ${SIM}/src/world.cpp
  ${SIM}/src/scenarios.cpp
  src/node.cpp)
target_compile_options(ara_web PRIVATE -Wall -Wextra)
target_include_directories(ara_web PUBLIC ${SIM}/include include)
target_link_libraries(ara_web PUBLIC ara::core)

add_executable(ara-web-trace src/trace_main.cpp)
target_link_libraries(ara-web-trace ara_web)

# The glue against the recording host (arena_sim/test_host.h, #443): each node
# goes off at each of its sends. Native only, run by tools/protocol_parity.sh.
if(NOT EMSCRIPTEN)
  add_executable(ara-web-glue-test test/glue_test.cpp)
  target_link_libraries(ara-web-glue-test ara_web)
endif()

if(EMSCRIPTEN)
  target_link_options(ara-web-trace PRIVATE -sENVIRONMENT=node -sALLOW_MEMORY_GROWTH=1
                      -sNODERAWFS=1)
  # The module a page loads: ara.js + ara.wasm, the same embind surface for
  # the world as every protocol's (ADR-0002 item 4).
  add_executable(ara src/bindings.cpp)
  target_link_libraries(ara ara_web)
  target_link_options(ara PRIVATE --bind -sMODULARIZE=1 -sEXPORT_ES6=1
                      -sEXPORT_NAME=createARA -sENVIRONMENT=web,worker,node
                      -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0)
endif()
