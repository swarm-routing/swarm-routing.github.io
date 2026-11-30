# Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
# SPDX-License-Identifier: GPL-2.0-only
#
# swarm-core for a protocol in the browser simulator, at the release that
# protocol's own swarm-core.lock names (ADR-0002 item 5): the one copy of what
# every site/<name>/CMakeLists.txt needs.
#
#   include(${CMAKE_CURRENT_SOURCE_DIR}/../cmake/swarm-core-from-lock.cmake)
#   swarm_core_from_lock(ARA ${ARA_SRC})
#
# After the call SWARM_CORE_DIR is swarm-core's core/ directory, which the
# protocol's own core/CMakeLists.txt adds:
#   * SWARM_CORE_DIR=<swarm-core checkout>/core, given by the builder, is kept
#     as it is: a local copy, no network (offline);
#   * otherwise <checkout>/swarm-core.lock is read (SWARM_CORE_REPO, _TAG,
#     _ASSET, _SHA256; a missing key stops the configure), the release tarball
#     is fetched by URL and checked against the lock's SHA256, and
#     SWARM_CORE_DIR is set as a plain variable, never in the cache: a build
#     tree reused after the pin moved reads the lock again and fetches what it
#     names now. No version is typed anywhere.
function(swarm_core_from_lock name checkout)
  set(_doc "swarm-core's core/ directory; empty: ${name}'s swarm-core.lock")
  set(SWARM_CORE_DIR "" CACHE PATH "${_doc}")
  # A tree configured by ARA's CMakeLists.txt before #424 holds, in its cache,
  # exactly where FetchContent put the sources: that was fetched, not chosen,
  # so the lock decides again. Any other directory, also one under _deps/, is
  # the builder's choice. (No other protocol's file ever cached it; the guard
  # is harmless for them.)
  if("$CACHE{SWARM_CORE_DIR}" STREQUAL "${CMAKE_BINARY_DIR}/_deps/swarm_core_src-src/core")
    set(SWARM_CORE_DIR "" CACHE PATH "${_doc}" FORCE)
  endif()
  if(NOT "$CACHE{SWARM_CORE_DIR}" STREQUAL "")
    set(SWARM_CORE_DIR "$CACHE{SWARM_CORE_DIR}" PARENT_SCOPE)
    return()
  endif()

  set(_lock ${checkout}/swarm-core.lock)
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
  # Fetched, not built here: the protocol's core/CMakeLists.txt adds it (SWARM_CORE_DIR).
  FetchContent_Declare(swarm_core_src
    URL https://github.com/${_LOCK_SWARM_CORE_REPO}/releases/download/${_LOCK_SWARM_CORE_TAG}/${_LOCK_SWARM_CORE_ASSET}
    URL_HASH SHA256=${_LOCK_SWARM_CORE_SHA256}
    ${_timestamp}
    SOURCE_SUBDIR does-not-exist)
  FetchContent_MakeAvailable(swarm_core_src)
  set(SWARM_CORE_DIR ${swarm_core_src_SOURCE_DIR}/core PARENT_SCOPE)
endfunction()
