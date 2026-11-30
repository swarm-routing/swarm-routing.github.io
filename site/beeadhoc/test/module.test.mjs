// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// BeeAdHoc's module in Node: what test/protocol-module.mjs checks for every
// protocol, with what is BeeAdHoc's own.
// Usage: node site/beeadhoc/test/module.test.mjs <dir with beeadhoc.js> <native beeadhoc-web-trace>
import { moduleTest } from '../../../test/protocol-module.mjs';

await moduleTest({
  name: 'BeeAdHoc',
  kinds: { 1: 'scout', 2: 'backscout', 3: 'swarm' },  // the byte after the version
  kindField: 'kind',
  control: 'scouts and swarms',
  // Each route: whole foragers, own or foreign; per destination the hops' shares add up to one
  // (an own and a foreign entry of one hop carry that hop's share once each).
  routes(n, info) {
    const r = info.routes;
    const share = new Map();  // destination -> hop -> share
    for (let k = 0; k < r.length; k += 5) {
      const label = info.labels[r[k + 4]];
      if (!(r[k + 3] >= 1 && Number.isInteger(r[k + 3])) || !(r[k + 2] >= 0 && r[k + 2] <= 1) || (label !== 'own' && label !== 'foreign')) return `node ${n}: route ${Array.from(r.slice(k, k + 5))} (${label})`;
      (share.get(r[k]) || share.set(r[k], new Map()).get(r[k])).set(r[k + 1], r[k + 2]);
    }
    for (const [dest, hops] of share) {
      const sum = [...hops.values()].reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 1) > 1e-9) return `node ${n}: the shares toward ${dest} add up to ${sum}`;
    }
    return '';
  },
  routesAre: 'its routes are whole foragers whose shares add up',
  noRoutes: 'the pinned core cannot list its foragers',
  tunables: {
    refused: [['noSuchKey', 1], ['foragerLifetime', 0], ['foragerLifetime', Number.NaN], ['maxHops', 65], ['maxDances', 2.5]],
    refusedAre: 'an unknown key, a value outside its bounds, half a count',
    written: [['foragerLifetime', 2.5], ['maxHops', 12]],
    late: 3,
  },
  notControl: [new Uint8Array([1, 2, 3]), new Uint8Array([1, 3, 0])],
  notControlAre: 'no scout and no swarm',
  // (Both happened here: the packets resume() had taken out of the queue went on being sent, and a
  // packet was queued after the scout sent for it had emptied the battery.)
  batteries: [['line', 1, 12], ['orbit', 1, 8]],
});
