// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// ARA's module in Node: what test/protocol-module.mjs checks for every
// protocol, with what is ARA's own.
// Usage: node site/ara/test/module.test.mjs <dir with ara.js> <native ara-web-trace>
import { moduleTest } from '../../../test/protocol-module.mjs';

await moduleTest({
  name: 'ARA',
  kinds: { 1: 'fant', 2: 'bant' },  // AntType on the wire
  kindField: 'type',
  control: 'ants',
  // Each route is a trail with pheromone above zero; per destination one hop is taken, so the
  // chances add up to one. Reported only when the pinned core has const readers (swarm-routing/ARA#346).
  routes(n, info) {
    const r = info.routes;
    const taken = new Map();  // destination -> the sum of its routes' chances
    for (let k = 0; k < r.length; k += 5) {
      if (!(r[k + 2] >= 0 && r[k + 2] <= 1) || !(r[k + 3] > 0) || info.labels[r[k + 4]] !== 'trail') return `node ${n}: ${Array.from(r.slice(k, k + 5))}`;
      taken.set(r[k], (taken.get(r[k]) || 0) + r[k + 2]);
    }
    for (const [dest, sum] of taken) if (Math.abs(sum - 1) > 1e-9) return `node ${n}: the chances toward ${dest} add up to ${sum}`;
    return '';
  },
  routesAre: 'its routes are trails above zero whose chances add up',
  noRoutes: 'the pinned core has no const readers',
  tunables: {
    refused: [['noSuchKey', 1], ['evaporationRate', 1.5], ['evaporationRate', Number.NaN], ['evaporationPeriod', 0], ['statisticalPathSelection', 0.5]],
    refusedAre: 'an unknown key, a value outside its bounds, half a switch',
    written: [['evaporationRate', 0.2], ['statisticalPathSelection', 1]],
    late: 0.3,
  },
  notControl: [new Uint8Array([1, 2, 3])],
  notControlAre: 'no ant',
});
