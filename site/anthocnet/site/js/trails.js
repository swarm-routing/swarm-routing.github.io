// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// The trails the map draws, from what the nodes' protocol reports (inspect(),
// read through a protocol's entries()). No drawing and no page state here, so
// it is tested in Node (test/inspect.test.mjs). Nothing here reaches a core.

/**
 * One edge per (holder, destination, next hop) toward a destination of `dsts`:
 * { from, to, value, hint, watched }. `value` is what data may follow there;
 * `hint` is an entry data does not follow (weight < 0), kept beside it.
 * A protocol may report a hop more than once (BeeAdHoc: its own foragers and
 * the foreign ones): the trail shows them together, so their values add up.
 * `entriesOf(n)` gives node n's entries; `watched` is the watched destination.
 */
export function trailEdges(entriesOf, nodes, dsts, watched) {
  const edges = new Map();
  for (let n = 0; n < nodes; n++) {
    for (const e of entriesOf(n)) {
      if (!dsts.has(e.dest) || n === e.dest) continue;
      const key = `${e.dest}:${n}:${e.to}`;
      let edge = edges.get(key);
      if (!edge) edges.set(key, edge = { from: n, to: e.to, value: 0, hint: 0, watched: e.dest === watched });
      if (e.weight < 0) edge.hint = e.value; else edge.value += e.value;
    }
  }
  return [...edges.values()];
}
