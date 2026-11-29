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
# The world every protocol plays in. It lives beside AntHocNet's adapter
# until it moves to site/sim/ (ADR-0002, the step after AntHocNet's CI
# fetches that directory).
set(SIM ${CMAKE_CURRENT_SOURCE_DIR}/../anthocnet)

# swarm-core, at the release ARA's own swarm-core.lock names: the tarball by
# URL, checked against the lock's SHA256. No version is typed here (ADR-0002
# item 5). SWARM_CORE_DIR=<swarm-core checkout>/core builds against a local
# copy (offline).
set(SWARM_CORE_DIR "" CACHE PATH "swarm-core's core/ directory; empty: ARA's swarm-core.lock")
# A tree configured before the fetched directory left the cache holds exactly
# where FetchContent put it: that was fetched, not chosen, so the lock decides
# again. Any other directory, also one under _deps/, is the builder's choice.
if(SWARM_CORE_DIR STREQUAL "${CMAKE_BINARY_DIR}/_deps/swarm_core_src-src/core")
  set(SWARM_CORE_DIR "" CACHE PATH "swarm-core's core/ directory; empty: ARA's swarm-core.lock" FORCE)
endif()
if(NOT SWARM_CORE_DIR)
  set(_lock ${ARA_SRC}/swarm-core.lock)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${_lock})
  file(STRINGS ${_lock} _lock_lines REGEX "^SWARM_CORE_[A-Z0-9_]+=")
  foreach(_kv IN LISTS _lock_lines)
    string(REGEX MATCH "^([A-Z0-9_]+)=(.*)$" _m "${_kv}")
    set(_LOCK_${CMAKE_MATCH_1} "${CMAKE_MATCH_2}")
  endforeach()
  foreach(_key REPO TAG ASSET SHA256)
    if(NOT _LOCK_SWARM_CORE_${_key})
      message(FATAL_ERROR "${_lock}: no SWARM_CORE_${_key}")
    endif()
  endforeach()
  set(_timestamp)
  if(CMAKE_VERSION VERSION_GREATER_EQUAL 3.24)
    set(_timestamp DOWNLOAD_EXTRACT_TIMESTAMP FALSE)
  endif()
  include(FetchContent)
  # Fetched, not built here: ARA's core/CMakeLists.txt adds it (SWARM_CORE_DIR).
  FetchContent_Declare(swarm_core_src
    URL https://github.com/${_LOCK_SWARM_CORE_REPO}/releases/download/${_LOCK_SWARM_CORE_TAG}/${_LOCK_SWARM_CORE_ASSET}
    URL_HASH SHA256=${_LOCK_SWARM_CORE_SHA256}
    ${_timestamp}
    SOURCE_SUBDIR does-not-exist)
  FetchContent_MakeAvailable(swarm_core_src)
  # A plain variable, never the cache: a build tree reused after the pin moved
  # reads the lock again and fetches what it names now.
  set(SWARM_CORE_DIR ${swarm_core_src_SOURCE_DIR}/core)
endif()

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
