// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Duel mode's promise (#100), in Node against the real WebAssembly builds: two
// protocols' modules, one world and one seed, give both sides the same world.
// Every module carries the same simulator (site/sim, ADR-0002), and a node's
// mobility and a flow's traffic draw on their own streams, apart from the
// protocol's, so for every pair of modules, every scenario and two seeds:
//   1. every node is at the same place at every 1 s step for 120 s;
//   2. every flow has offered the same number of packets at every step;
//   3. a device switched off at the same simulated time in both is off in both
//      (each logs its NodeDown at that time), and 1 and 2 still hold after it.
// What differs, and is allowed to (the page says so): delivery, control traffic,
// the individual channel losses and battery drain.
//
// Usage: node test/duel-same-world.mjs <module.js> <module.js> [<module.js> ...]
//        (the first is compared with each of the others)
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const NODE_DOWN = 10;  // Ev in the event log: [t, kind, node, peer, a, b, v]
const files = process.argv.slice(2);
if (files.length < 2) {
  console.error('usage: duel-same-world.mjs <module.js> <module.js> [...]');
  process.exit(2);
}
const load = async (f) => (await import(pathToFileURL(path.resolve(f)).href)).default();
const mods = await Promise.all(files.map(load));
const name = (i) => path.basename(files[i], '.js');

let failed = 0;
const fail = (msg) => { failed++; console.log(`FAIL: ${msg}`); };
const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
const offered = (w) => { const f = w.flowStats(), out = []; for (let i = 0; i < f.length; i += 5) out.push(f[i + 2]); return out; };
const downs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 7) if (flat[i + 1] === NODE_DOWN) out.push([flat[i], flat[i + 2]]); return out; };

const scenarios = String(mods[0].scenarios()).split(',').filter(Boolean);
if (scenarios.length < 5) fail(`${name(0)} lists ${scenarios.length} scenarios`);
for (let j = 1; j < mods.length; j++) {
  let checked = 0;
  for (const world of scenarios) {
    for (const seed of [1, 7]) {
      const a = new mods[0].World(seed, world), b = new mods[j].World(seed, world);
      try {
        a.start(); b.start();
        const off = Math.min(1, a.nodeCount() - 1);  // a relay, not the first source, where there is one
        let where = '', downA = [], downB = [];
        for (let t = 1; t <= 120 && !where; t++) {
          a.advanceTo(t); b.advanceTo(t);
          if (t === 40) { a.setNodeUp(off, false); b.setNodeUp(off, false); }  // both at now() = 40, as the page does
          const ea = a.drainEvents(), eb = b.drainEvents();
          downA = downA.concat(downs(ea)); downB = downB.concat(downs(eb));
          if (!same(a.positions(), b.positions())) where = `positions differ at t=${t}`;
          else if (!same(offered(a), offered(b))) where = `offered traffic differs at t=${t}: ${offered(a)} vs ${offered(b)}`;
        }
        const want = JSON.stringify([[40, off]]);
        if (!where && (JSON.stringify(downA.filter(([, n]) => n === off).slice(0, 1)) !== want
                       || JSON.stringify(downB.filter(([, n]) => n === off).slice(0, 1)) !== want)) {
          where = `device ${off} switched off at t=40: ${JSON.stringify(downA)} vs ${JSON.stringify(downB)}`;
        }
        if (where) fail(`${name(0)} vs ${name(j)}, ${world} seed ${seed}: ${where}`);
        checked++;
      } finally {
        a.delete(); b.delete();
      }
    }
  }
  console.log(`ok: ${name(0)} vs ${name(j)}: ${checked} worlds (${scenarios.length} scenarios x 2 seeds), same places and offered traffic each second for 120 s, a device off at t=40 off in both`);
}
console.log(`duel test: ${failed ? `FAIL (${failed})` : 'PASS'}`);
process.exit(failed ? 1 : 0);
