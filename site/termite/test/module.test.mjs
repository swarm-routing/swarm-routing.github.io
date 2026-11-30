// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Termite's module in Node: what test/protocol-module.mjs checks for every
// protocol, with what is Termite's own.
// Usage: node site/termite/test/module.test.mjs <dir with termite.js> <native termite-web-trace>
import { moduleTest } from '../../../test/protocol-module.mjs';

await moduleTest({
  name: 'Termite',
  kinds: { 2: 'hello', 3: 'seed', 4: 'rreq', 5: 'rrep' },  // the header's type byte
  kindField: 'type',
  control: 'control packets',
  // Each route is a cell of the core's table: pheromone inside the core's floor and ceiling
  // (Config's defaults: 0.1 and 10000), toward another node, with no chance stated.
  routes(n, info) {
    const r = info.routes;
    for (let k = 0; k < r.length; k += 5) {
      if (!(r[k + 3] >= 0.1 && r[k + 3] <= 10000) || r[k + 2] !== 0 || info.labels[r[k + 4]] !== 'trail' || r[k] === n || r[k + 1] === n) return `node ${n}: route ${Array.from(r.slice(k, k + 5))}`;
    }
    return '';
  },
  routesAre: "its routes are the table's cells",
  tunables: {
    refused: [['noSuchKey', 1], ['rreqTimeout', 0], ['rreqTimeout', Number.NaN], ['sensitivity', 101], ['decayRate', -1]],
    refusedAre: 'an unknown key, a value outside its bounds',
    written: [['rreqTimeout', 2.5], ['sensitivity', 3]],
    late: 3,
  },
  notControl: [new Uint8Array([1, 2, 3]), new Uint8Array(23).fill(9)],
  notControlAre: 'no Termite header',
});
