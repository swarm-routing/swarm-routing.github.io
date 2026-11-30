# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: GPL-2.0-only
#
# BeeAdHoc in the browser simulator (ADR-0002): BeeAdHoc's own core/, at the commit
# protocols.lock pins, behind the glue in src/node.cpp. One source set, two builds:
#   native:      cmake -S site/beeadhoc -B <dir> -DBEEADHOC_SRC=<BeeAdHoc checkout> && cmake --build <dir>
#   WebAssembly: emcmake cmake -S site/beeadhoc -B <dir> -DBEEADHOC_SRC=<BeeAdHoc checkout> && cmake --build <dir>
# Both produce beeadhoc-web-trace (the parity runner); the WebAssembly build also
# produces the module a page loads (beeadhoc.js + beeadhoc.wasm).
cmake_minimum_required(VERSION 3.20)
project(bee_web LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# Parity: no floating-point contraction, no fast-math anywhere. A directory
# option, so it reaches BeeAdHoc's and swarm-core's sources too.
add_compile_options(-ffp-contract=off)

set(BEEADHOC_SRC "" CACHE PATH "A checkout of swarm-routing/BeeAdHoc at the protocols.lock pin")
if(NOT EXISTS "${BEEADHOC_SRC}/core/beeadhoc-router.h")
  message(FATAL_ERROR "BEEADHOC_SRC=${BEEADHOC_SRC} is not a checkout of swarm-routing/BeeAdHoc")
endif()
# The world every protocol plays in: site/sim/ (ADR-0002).
set(SIM ${CMAKE_CURRENT_SOURCE_DIR}/../sim)

# swarm-core, at the release BeeAdHoc's own swarm-core.lock names; or
# SWARM_CORE_DIR=<swarm-core checkout>/core for a local copy (offline). One
# module for every protocol: site/cmake/swarm-core-from-lock.cmake.
include(${CMAKE_CURRENT_SOURCE_DIR}/../cmake/swarm-core-from-lock.cmake)
swarm_core_from_lock(BeeAdHoc ${BEEADHOC_SRC})

# BeeAdHoc's core, built by its own CMakeLists.txt (the target beeadhoc::core),
# without its tests: they run in BeeAdHoc's CI.
set(BEEADHOC_CORE_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(${BEEADHOC_SRC}/core ${CMAKE_CURRENT_BINARY_DIR}/beeadhoc-core)

add_library(bee_web STATIC
  ${SIM}/src/world.cpp
  ${SIM}/src/scenarios.cpp
  src/node.cpp)
target_compile_options(bee_web PRIVATE -Wall -Wextra)
target_include_directories(bee_web PUBLIC ${SIM}/include include)
target_link_libraries(bee_web PUBLIC beeadhoc::core)

add_executable(beeadhoc-web-trace src/trace_main.cpp)
target_link_libraries(beeadhoc-web-trace bee_web)

# The glue against the recording host (arena_sim/test_host.h, #443): each node
# goes off at each of its sends. Native only, run by tools/protocol_parity.sh.
if(NOT EMSCRIPTEN)
  add_executable(beeadhoc-web-glue-test test/glue_test.cpp)
  target_link_libraries(beeadhoc-web-glue-test bee_web)
endif()

if(EMSCRIPTEN)
  target_link_options(beeadhoc-web-trace PRIVATE -sENVIRONMENT=node -sALLOW_MEMORY_GROWTH=1
                      -sNODERAWFS=1)
  # The module a page loads: beeadhoc.js + beeadhoc.wasm, the same embind
  # surface for the world as every protocol's (ADR-0002 item 4).
  add_executable(beeadhoc src/bindings.cpp)
  target_link_libraries(beeadhoc bee_web)
  target_link_options(beeadhoc PRIVATE --bind -sMODULARIZE=1 -sEXPORT_ES6=1
                      -sEXPORT_NAME=createBeeAdHoc -sENVIRONMENT=web,worker,node
                      -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0)
endif()
