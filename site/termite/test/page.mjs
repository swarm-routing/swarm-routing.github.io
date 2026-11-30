// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// What Termite's play page must say, for test/protocol-smoke.mjs: the names
// of its control packets, and its X-ray (every Termite packet is its 23-byte
// header in 8 fields, core/termite-packet.h).
export const PAGE = {
  sent: /(hellos|seeds|route requests \(RREQ\)|route replies \(RREP\)) \d/,
  legend: [/hello/, /RREQ/, /RREP/, /seed/],
  legendSize: 5,            // hello, RREQ, RREP, seed and data
  legendSizeWithTrails: 5,  // no route entry yet: the module reports no routes
  routes: () => [],
  xray(x) {
    const bad = [];
    if (x.fields !== 'source destination previousHop nextHop messageId ttl') bad.push(`the X-ray's fields are ${x.fields}`);
    if (x.length !== 23 || x.bytes.length !== 8) bad.push(`the X-ray's byte ranges are ${x.bytes.join('+')}, not 23 bytes in 8 fields`);
    if (!/(hello|route request \(RREQ\)|route reply \(RREP\)|seed)/.test(x.text) || !/decodePacket/.test(x.text)) bad.push('the X-ray does not name the packet or Termite\'s codec');
    return bad;
  },
};
