// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// What ARA's play page must say, for test/protocol-smoke.mjs: the names of
// its ants, and its X-ray (ARA's ant is 16 bytes in 7 fields, core/ara-ant.h).
export const PAGE = {
  sent: /forward ants \(FANT\) \d/,
  legend: [/FANT/, /BANT/],
  legendSize: 3,            // the two ants and data
  legendSizeWithTrails: 5,  // and the pheromone and the strongest trail (swarm-routing/ARA#346)
  /** The routes table of a flow's source: one hop is the one data takes. */
  routes(rows) {
    const taken = rows.filter((r) => /100\s*%/.test(r)).length;
    return !rows.length || taken !== 1 ? [`the routes table has ${rows.length} rows, ${taken} of them the hop data takes: ${rows.join(' / ')}`] : [];
  },
  xray(x) {
    const bad = [];
    if (x.fields !== 'source destination sequence hops ttl') bad.push(`the X-ray's fields are ${x.fields}`);
    if (x.length !== 16 || x.bytes.length !== 7) bad.push(`the X-ray's byte ranges are ${x.bytes.join('+')}, not 16 bytes in 7 fields`);
    if (!/(forward|backward) ant \((FANT|BANT)\)/.test(x.text) || !/decodeAnt/.test(x.text)) bad.push('the X-ray does not name the ant or ARA\'s codec');
    return bad;
  },
};
