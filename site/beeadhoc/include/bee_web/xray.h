// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * @file
 * The X-ray for BeeAdHoc: a scout's or a swarm's wire bytes decoded by
 * BeeAdHoc's own codecs (beeadhoc::core::decodeScout, decodeSwarm) into a
 * small JSON object, the module's `decode` (ADR-0002 item 7). The native
 * build prints the same JSON for the same bytes (beeadhoc-web-trace
 * --decode).
 */
#ifndef BEE_WEB_XRAY_H
#define BEE_WEB_XRAY_H

#include <cstdint>
#include <cstdio>
#include <limits>
#include <span>
#include <string>
#include <vector>

#include "beeadhoc-scout.h"
#include "beeadhoc-swarm.h"

namespace bee_web {

/// The longest route the X-ray reads: the largest maxHops a scenario may set
/// (World::setTunable), plus the node the route starts at.
inline constexpr std::size_t kXrayRouteNodes = 64 + 1;

/// `kind` is the byte after the version: a scout's mode (1 forward, 2
/// backward) or the swarm's kind (3). `hops` is the links of the route the
/// message carries; `carried` the foragers in a swarm.
inline std::string beeJson(const std::vector<std::uint8_t>& bytes) {
    namespace core = beeadhoc::core;
    const std::span<const std::uint8_t> in(bytes);
    char buf[240];
    if (bytes.size() > 1 && bytes[1] == core::kSwarmKind) {
        const auto s = core::decodeSwarm(in, kXrayRouteNodes,
                                         std::numeric_limits<std::uint16_t>::max());
        if (!s) return "{\"ok\":false}";
        std::snprintf(buf, sizeof buf,
                      "{\"ok\":true,\"version\":%d,\"kind\":%d,\"source\":%d,\"destination\":%d,"
                      "\"foragerType\":%d,\"hops\":%zu,\"carried\":%zu,\"length\":%zu}",
                      static_cast<int>(bytes[0]), static_cast<int>(core::kSwarmKind), s->source,
                      s->destination, static_cast<int>(s->type),
                      s->route.empty() ? std::size_t{0} : s->route.size() - 1, s->foragers.size(),
                      bytes.size());
        return buf;
    }
    const auto s = core::decodeScout(in, kXrayRouteNodes);
    if (!s) return "{\"ok\":false}";
    std::snprintf(buf, sizeof buf,
                  "{\"ok\":true,\"version\":%d,\"kind\":%d,\"source\":%d,\"destination\":%d,"
                  "\"id\":%u,\"ttl\":%d,\"info\":%u,\"hops\":%zu,\"length\":%zu}",
                  static_cast<int>(bytes[0]), static_cast<int>(s->mode), s->source, s->destination,
                  static_cast<unsigned>(s->id), static_cast<int>(s->ttl),
                  static_cast<unsigned>(s->info),
                  s->route.empty() ? std::size_t{0} : s->route.size() - 1, bytes.size());
    return buf;
}

}  // namespace bee_web

#endif  // BEE_WEB_XRAY_H
