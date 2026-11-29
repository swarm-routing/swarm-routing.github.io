// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * @file
 * The ant X-ray for ARA: an ant's wire bytes decoded by ARA's own codec
 * (ara::core::decodeAnt) into a small JSON object, the module's `decode`
 * (ADR-0002 item 7). The native build prints the same JSON for the same
 * bytes (ara-web-trace --decode).
 */
#ifndef ARA_WEB_XRAY_H
#define ARA_WEB_XRAY_H

#include <cstdint>
#include <cstdio>
#include <span>
#include <string>
#include <vector>

#include "ara-ant.h"

namespace ara_web {

inline std::string antJson(const std::vector<std::uint8_t>& bytes) {
    const auto ant = ara::core::decodeAnt(std::span<const std::uint8_t>(bytes));
    if (!ant) return "{\"ok\":false}";
    char buf[200];
    std::snprintf(buf, sizeof buf,
                  "{\"ok\":true,\"version\":%d,\"type\":%d,\"source\":%d,\"destination\":%d,"
                  "\"sequence\":%u,\"hops\":%d,\"ttl\":%d,\"length\":%zu}",
                  static_cast<int>(bytes[0]), static_cast<int>(ant->type), ant->source,
                  ant->destination, static_cast<unsigned>(ant->sequence),
                  static_cast<int>(ant->hops), static_cast<int>(ant->ttl), bytes.size());
    return buf;
}

}  // namespace ara_web

#endif  // ARA_WEB_XRAY_H
