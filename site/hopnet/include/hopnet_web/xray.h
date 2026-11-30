// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * @file
 * The ant X-ray for HOPNET: an ant's wire bytes decoded by HOPNET's own codec
 * (hopnet::core::decode) into a small JSON object, the module's `decode`
 * (ADR-0002 item 7). The native build prints the same JSON for the same
 * bytes (hopnet-web-trace --decode).
 */
#ifndef HOPNET_WEB_XRAY_H
#define HOPNET_WEB_XRAY_H

#include <cstdint>
#include <cstdio>
#include <span>
#include <string>
#include <vector>

#include "hopnet-ant.h"
#include "hopnet-config.h"

namespace hopnet_web {

/// `type` is the ant's wire type (0 internal forward, 1 external forward,
/// 2 backward, 3 notification, 4 error). `time` is printed in whole
/// microseconds, so the two builds print the same digits; `path` is how many
/// nodes the ant's Path lists. A Path as long as the core's default
/// maxPathLength is read.
inline std::string antJson(const std::vector<std::uint8_t>& bytes) {
    const auto ant = hopnet::core::decode(std::span<const std::uint8_t>(bytes),
                                          hopnet::core::Config{}.maxPathLength);
    if (!ant) return "{\"ok\":false}";
    // The core's reader takes any double for the time. One that does not fit
    // whole microseconds in a long long (or is no number) is not shown: the
    // conversion below would be undefined for it. The bounds are -2^63 and
    // 2^63, both exact as doubles.
    const double us = ant->time * 1e6;
    if (!(us >= -9223372036854775808.0 && us < 9223372036854775808.0)) return "{\"ok\":false}";
    char buf[280];
    std::snprintf(buf, sizeof buf,
                  "{\"ok\":true,\"version\":%d,\"type\":%d,\"source\":%d,\"destination\":%d,"
                  "\"seq\":%u,\"hops\":%u,\"timeUs\":%lld,\"target\":%d,\"travelled\":%u,"
                  "\"path\":%zu,\"length\":%zu}",
                  static_cast<int>(bytes[0]), static_cast<int>(ant->type), ant->source,
                  ant->destination, static_cast<unsigned>(ant->seq),
                  static_cast<unsigned>(ant->hops), static_cast<long long>(us),
                  ant->target, static_cast<unsigned>(ant->travelled), ant->path.size(),
                  bytes.size());
    return buf;
}

}  // namespace hopnet_web

#endif  // HOPNET_WEB_XRAY_H
