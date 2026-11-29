// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// What HOPNET's play page must say, for test/protocol-smoke.mjs: the names of
// its ants, and its X-ray (an ant is 32 bytes and its Path, in 10 fields:
// core/hopnet-ant.h).
export const PAGE = {
  sent: /internal forward ants \d/,
  legend: [/internal forward ant/, /external forward ant/, /backward ant/, /notification ant/, /error ant/],
  legendSize: 6,            // the five ants and data
  legendSizeWithTrails: 6,  // no route entry yet: the module reports no routes
  routes: () => [],
  xray(x) {
    const bad = [];
    if (x.fields !== 'source destination seq hops time target travelled path') bad.push(`the X-ray's fields are ${x.fields}`);
    if (x.length < 32 || (x.length - 32) % 12 !== 0 || x.bytes.length !== 10) bad.push(`the X-ray shows ${x.length} bytes in ${x.bytes.length} ranges (${x.bytes.join('+')}): not 32 bytes and a Path of 12-byte nodes, in 10 fields`);
    if (!/(forward|backward|notification|error) ant/.test(x.text) || !/HOPNET's own codec/.test(x.text)) bad.push('the X-ray does not name the ant or HOPNET\'s codec');
    return bad;
  },
};
