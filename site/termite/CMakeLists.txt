# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: GPL-2.0-only
#
# Termite in the browser simulator (ADR-0002): Termite's own core/, at the commit
# protocols.lock pins, behind the glue in src/node.cpp. One source set, two builds:
#   native:      cmake -S site/termite -B <dir> -DTERMITE_SRC=<Termite checkout> && cmake --build <dir>
#   WebAssembly: emcmake cmake -S site/termite -B <dir> -DTERMITE_SRC=<Termite checkout> && cmake --build <dir>
# Both produce termite-web-trace (the parity runner); the WebAssembly build also
# produces the module a page loads (termite.js + termite.wasm).
cmake_minimum_required(VERSION 3.20)
project(termite_web LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# Parity: no floating-point contraction, no fast-math anywhere. A directory
# option, so it reaches Termite's and swarm-core's sources too.
add_compile_options(-ffp-contract=off)

set(TERMITE_SRC "" CACHE PATH "A checkout of swarm-routing/Termite at the protocols.lock pin")
if(NOT EXISTS "${TERMITE_SRC}/core/termite-router.h")
  message(FATAL_ERROR "TERMITE_SRC=${TERMITE_SRC} is not a checkout of swarm-routing/Termite")
endif()
# The world every protocol plays in. It lives beside AntHocNet's adapter
# until it moves to site/sim/ (ADR-0002, the step after AntHocNet's CI
# fetches that directory).
set(SIM ${CMAKE_CURRENT_SOURCE_DIR}/../anthocnet)

# swarm-core, at the release Termite's own swarm-core.lock names; or
# SWARM_CORE_DIR=<swarm-core checkout>/core for a local copy (offline). One
# module for every protocol: site/cmake/swarm-core-from-lock.cmake.
include(${CMAKE_CURRENT_SOURCE_DIR}/../cmake/swarm-core-from-lock.cmake)
swarm_core_from_lock(Termite ${TERMITE_SRC})

# Termite's core, built by its own CMakeLists.txt (the target termite::core),
# without its tests: they run in Termite's CI.
set(TERMITE_CORE_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(${TERMITE_SRC}/core ${CMAKE_CURRENT_BINARY_DIR}/termite-core)

add_library(termite_web STATIC
  ${SIM}/src/world.cpp
  ${SIM}/src/scenarios.cpp
  src/node.cpp)
target_compile_options(termite_web PRIVATE -Wall -Wextra)
target_include_directories(termite_web PUBLIC ${SIM}/include include)
target_link_libraries(termite_web PUBLIC termite::core)

add_executable(termite-web-trace src/trace_main.cpp)
target_link_libraries(termite-web-trace termite_web)

# The glue against a host made in the test (a battery that ends inside one
# call of the core): native only, run by tools/protocol_parity.sh.
if(NOT EMSCRIPTEN)
  add_executable(termite-web-glue-test test/glue_test.cpp)
  target_link_libraries(termite-web-glue-test termite_web)
endif()

if(EMSCRIPTEN)
  target_link_options(termite-web-trace PRIVATE -sENVIRONMENT=node -sALLOW_MEMORY_GROWTH=1
                      -sNODERAWFS=1)
  # The module a page loads: termite.js + termite.wasm, the same embind
  # surface for the world as every protocol's (ADR-0002 item 4).
  add_executable(termite src/bindings.cpp)
  target_link_libraries(termite termite_web)
  target_link_options(termite PRIVATE --bind -sMODULARIZE=1 -sEXPORT_ES6=1
                      -sEXPORT_NAME=createTermite -sENVIRONMENT=web,worker,node
                      -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0)
endif()
