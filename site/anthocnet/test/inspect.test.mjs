// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// inspect(node) is the neutral view of what a node's protocol holds (ADR-0002
// item 7). For AntHocNet it must say exactly what the core's own readers say,
// with nothing recomputed: checked here against pheromone(), distribution(),
// destinations() and pendingCount(), node by node, on running worlds.
// Usage: node web/test/inspect.test.mjs <assembled-site-root>
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
if (!root) { console.error('usage: inspect.test.mjs <site-root>'); process.exit(2); }
const url = (p) => pathToFileURL(path.resolve(root, p)).href;
const { default: createAntHocNet } = await import(url('anthocnet.js'));
const { PROTOCOL, entries } = await import(url('js/protocol.js'));
const M = await createAntHocNet();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };

const TX_ANT = 1;  // Ev.TxAnt in the event log: [t, kind, node, peer, a, b, v]
const TYPE = { 1: 'hello', 2: 'reactive', 4: 'proactive', 8: 'repair', 16: 'linkfail' };

for (const [world, seconds] of [['manet', 40], ['vanet', 30], ['satellite', 20]]) {
  const w = new M.World(5, world);
  const before = w.inspect(0);
  check(`${world}: before start() a node reports nothing`, before.held === 0 && before.routes.length === 0 && Object.keys(before.counters).length === 0, JSON.stringify(before));
  w.start();
  const sent = new Map();  // node -> type name -> ants, counted from the event log
  for (let k = 1; k <= seconds; k++) {
    w.advanceTo(k);
    const ev = w.drainEvents();
    for (let i = 0; i < ev.length; i += 7) {
      if (ev[i + 1] !== TX_ANT) continue;
      const mine = sent.get(ev[i + 2]) || sent.set(ev[i + 2], {}).get(ev[i + 2]);
      mine[TYPE[ev[i + 4]]] = (mine[TYPE[ev[i + 4]]] || 0) + 1;
    }
  }
  const n = w.nodeCount();
  let wrong = '', routes = 0, hints = 0, labels = new Set();
  const note = (s) => { if (!wrong) wrong = s; };
  for (let i = 0; i < n && !wrong; i++) {
    const info = w.inspect(i);
    const all = entries(info);
    for (const e of all) labels.add(e.label);
    if (info.held !== w.pendingCount(i)) note(`node ${i}: held ${info.held}, the queue holds ${w.pendingCount(i)}`);
    const dests = [...new Set(all.filter((e) => e.weight >= 0).map((e) => e.dest))].sort((a, b) => a - b);
    const coreDests = Array.from(w.destinations(i)).filter((d) => { const r = w.pheromone(i, d); for (let k = 0; k < r.length; k += 3) if (r[k + 1] > 0) return true; return false; }).sort((a, b) => a - b);
    if (dests.join() !== coreDests.join()) note(`node ${i}: routes to ${dests.join()}, the table has ${coreDests.join()}`);
    for (let d = 0; d < n && !wrong; d++) {
      const row = w.pheromone(i, d), dist = w.distribution(i, d, -1);
      const prob = new Map();
      for (let k = 0; k < dist.length; k += 2) prob.set(dist[k], dist[k + 1]);
      const mine = all.filter((e) => e.dest === d);
      let expect = 0;
      for (let k = 0; k < row.length; k += 3) {
        const [nb, reg, vir] = [row[k], row[k + 1], row[k + 2]];
        const r = mine.find((e) => e.to === nb && e.weight >= 0), h = mine.find((e) => e.to === nb && e.weight < 0);
        if (reg > 0) { expect++; routes++; if (!r || r.value !== reg || r.label !== 'regular' || r.weight !== (prob.get(nb) || 0)) note(`node ${i} -> ${d} via ${nb}: route ${JSON.stringify(r)}, the core holds ${reg} with chance ${prob.get(nb)}`); }
        else if (r) note(`node ${i} -> ${d} via ${nb}: a route the core does not hold`);
        if (vir > 0) { expect++; hints++; if (!h || h.value !== vir || h.label !== 'virtual') note(`node ${i} -> ${d} via ${nb}: hint ${JSON.stringify(h)}, the core holds ${vir}`); }
        else if (h) note(`node ${i} -> ${d} via ${nb}: a hint the core does not hold`);
      }
      if (mine.length !== expect) note(`node ${i} -> ${d}: ${mine.length} entries, the core holds ${expect}`);
    }
    const counted = sent.get(i) || {};
    // Every type either side names: a type the log counted and inspect() left out is a miss too.
    for (const name of new Set([...Object.keys(info.counters), ...Object.keys(counted)])) {
      const c = info.counters[name] || 0;
      if (c !== (counted[name] || 0)) note(`node ${i}: counter ${name} ${c}, the log has ${counted[name] || 0}`);
    }
  }
  check(`${world}: inspect() is the core's table, queue and sent ants on all ${n} nodes (${routes} routes, ${hints} hints)`, !wrong && routes > 0, wrong || 'no route formed');
  check(`${world}: every label is one the page has a column for`, [...labels].every((l) => PROTOCOL.labels.some((x) => x.key === l)), [...labels].join());
  w.delete();
}

// The trails the map draws from those entries (js/trails.js), on made-up nodes:
// a hop reported twice (BeeAdHoc: 9 own foragers and 1 foreign) is one trail
// of 10, a hint (weight < 0, AntHocNet's virtual pheromone) stays beside the
// value and is not added to it, and only the destinations asked for count.
{
  const { trailEdges } = await import(url('js/trails.js'));
  const nodes = [
    [{ dest: 3, to: 1, weight: 0.9, value: 9, label: 'own' }, { dest: 3, to: 1, weight: 0.1, value: 1, label: 'foreign' },
      { dest: 3, to: 2, weight: 1, value: 4, label: 'own' }, { dest: 5, to: 1, weight: 1, value: 7, label: 'own' }],
    [{ dest: 3, to: 2, weight: 0.5, value: 2.5, label: 'regular' }, { dest: 3, to: 2, weight: -1, value: 0.75, label: 'virtual' }],
    [], [{ dest: 3, to: 0, weight: 1, value: 8, label: 'own' }],
  ];
  const edges = trailEdges((n) => nodes[n], nodes.length, new Set([3]), 3);
  const at = (from, to) => edges.find((e) => e.from === from && e.to === to);
  check('trails: a hop reported twice is one trail, its values added (9 own + 1 foreign = 10)', at(0, 1)?.value === 10, JSON.stringify(at(0, 1)));
  check('trails: a hint stays beside the value, not in it', at(1, 2)?.value === 2.5 && at(1, 2)?.hint === 0.75, JSON.stringify(at(1, 2)));
  check('trails: one edge per holder and next hop, toward the destinations asked for, never from the destination itself',
    edges.length === 3 && at(0, 2)?.value === 4 && edges.every((e) => e.watched), JSON.stringify(edges));
}
console.log(failed ? `inspect: FAIL (${failed})` : 'inspect: PASS');
process.exit(failed ? 1 : 0);
