// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only

/**
 * @file
 * The X-ray for Termite: a packet header's wire bytes decoded by Termite's
 * own codec (termite::core::decodePacket) into a small JSON object, the
 * module's `decode` (ADR-0002 item 7). The native build prints the same JSON
 * for the same bytes (termite-web-trace --decode).
 */
#ifndef TERMITE_WEB_XRAY_H
#define TERMITE_WEB_XRAY_H

#include <cstdint>
#include <cstdio>
#include <span>
#include <string>
#include <vector>

#include "termite-packet.h"

namespace termite_web {

/// `type` is the header's type byte: 2 hello, 3 seed, 4 RREQ, 5 RREP (1 is
/// data, whose header the X-ray is never asked for).
inline std::string termiteJson(const std::vector<std::uint8_t>& bytes) {
    const auto h = termite::core::decodePacket(std::span<const std::uint8_t>(bytes));
    if (!h) return "{\"ok\":false}";
    char buf[240];
    std::snprintf(buf, sizeof buf,
                  "{\"ok\":true,\"version\":%d,\"type\":%d,\"source\":%d,\"destination\":%d,"
                  "\"previousHop\":%d,\"nextHop\":%d,\"messageId\":%u,\"ttl\":%d,\"length\":%zu}",
                  static_cast<int>(bytes[0]), static_cast<int>(h->type), h->source,
                  h->destination, h->previousHop, h->nextHop,
                  static_cast<unsigned>(h->messageId), static_cast<int>(h->ttl), bytes.size());
    return buf;
}

}  // namespace termite_web

#endif  // TERMITE_WEB_XRAY_H
