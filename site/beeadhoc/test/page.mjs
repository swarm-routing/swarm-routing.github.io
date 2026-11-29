// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// What BeeAdHoc's play page must say, for test/protocol-smoke.mjs: the names
// of its scouts and swarms, and its X-ray (a scout is 21 bytes and its route,
// in 8 fields; a swarm 11 bytes, its route and its cargo, in 7:
// core/beeadhoc-scout.h, core/beeadhoc-swarm.h).
export const PAGE = {
  sent: /forward scouts \d/,
  legend: [/forward scout/, /backward scout/, /swarm/],
  legendSize: 4,            // the two scouts, the swarm and data
  legendSizeWithTrails: 4,  // no route entry yet: the module reports no routes
  routes: () => [],
  xray(x) {
    const bad = [];
    const swarm = /^source destination foragerType/.test(x.fields);
    const fields = swarm ? 'source destination foragerType hops carried' : 'source destination id ttl info hops';
    if (x.fields !== fields) bad.push(`the X-ray's fields are ${x.fields}`);
    if (x.bytes.length !== (swarm ? 7 : 8)) bad.push(`the X-ray shows ${x.bytes.length} byte ranges (${x.bytes.join('+')}) for a ${swarm ? 'swarm' : 'scout'}`);
    if (!/(forward scout|backward scout|swarm)/.test(x.text) || !/decodeScout/.test(x.text)) bad.push('the X-ray does not name the message or BeeAdHoc\'s codecs');
    return bad;
  },
};
