// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// What the pages need to know about the protocol this module runs, beyond
// what its inspect() reports (ADR-0002 item 7): the words and the API members
// behind its names. Nothing here says what a packet does; a second protocol
// brings its own copy of this file with its module.
export const PROTOCOL = {
  id: 'anthocnet',
  // The kinds of entry inspect() reports, in the order the inspector shows
  // them: the i18n key of each one's column and the core member it reads.
  labels: [
    { key: 'regular', word: 'app.insp.reg', api: ['PheromoneTable', 'getPheromoneRegular'] },
    { key: 'virtual', word: 'app.insp.vir', api: ['PheromoneTable', 'getPheromoneVirtual'] },
  ],
  // The core member behind a route's weight (the chance of a next hop).
  chance: ['PheromoneTable', 'nextHopDistribution'],
  // The i18n key of a control type's word, by the name counters use.
  type: (name) => `xray.type.${name}`,
};

/** Node `n`'s entries as inspect() reports them, one object per entry:
 *  { dest, to, weight, value, label }. `weight` is the chance data takes that
 *  next hop, or -1 for a hint (an entry data does not follow). */
export function entries(info) {
  const r = info.routes, out = [];
  for (let k = 0; k < r.length; k += 5) out.push({ dest: r[k], to: r[k + 1], weight: r[k + 2], value: r[k + 3], label: info.labels[r[k + 4]] });
  return out;
}
