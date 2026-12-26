// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// Termite's copy of the play page's protocol descriptor (ADR-0002 item 7):
// the shell under site/anthocnet/site/ is the page, and tools/protocol_page.py
// puts this file in place of its js/protocol.js. See that file for what each
// field means. Nothing here says what a packet does.

// The header's type byte, as the event log carries it (Termite
// core/termite-packet.h: PacketType; 1 is data).
const HELLO = 2, SEED = 3, RREQ = 4, RREP = 5;

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

export const PROTOCOL = {
  id: 'termite',
  name: 'Termite',
  // Termite's own words are under "termite" in i18n/<lang>.json, read before the shell's.
  scope: 'termite',
  features: {
    campaign: false,  // the campaign, its upgrades and the drills teach AntHocNet's mechanisms (ADR-0002 item 8)
    missions: false,
    bench: false,     // the bench's field data comes from AntHocNet's docs
    kit: false,       // the ns-3 kit runs AntHocNet's example
    docs: false,      // Termite's docs and API are not built beside this page
  },
  // A hello is drawn as the beacon, a route request as the one that searches,
  // a route reply as the one that walks home, a seed as the winged one: it
  // wanders to spread a node's trail.
  antKind: (type) => (type === HELLO ? 'hello' : type === RREP ? 'backward' : type === SEED ? 'proactive' : 'reactive'),
  legend: [['hello', null], ['reactive', null], ['backward', null], ['proactive', null], ['data', null], ['pheromone', null, true], ['route', null, true]],
  // The pheromone a node holds toward a destination, per neighbour.
  labels: [{ key: 'trail', word: 'app.insp.trail', api: null }],
  // Termite's chance for a hop leaves out the link the packet arrived on
  // (eq. 4.3), so there is no single figure per hop to show.
  noChance: true,
  chance: null,
  type: (name) => `xray.type.${name}`,
  apiClass: () => null,
  // The X-ray: every Termite packet is its 23-byte header (core/termite-packet.h).
  // Each field borrows the colour of the shell's field that plays the same part.
  xray: {
    wire: null,
    codec: null,
    segments(bytes) {
      const out = [];
      let at = 0;
      for (const [key, n, cls] of [['version', 1, 'version'], ['type', 1, 'type'], ['source', 4, 'src'], ['destination', 4, 'dst'],
        ['previousHop', 4, 'visited'], ['nextHop', 4, 'history'], ['messageId', 4, 'seqNum'], ['ttl', 1, 'lifeAnt']]) {
        if (at + n > bytes.length) break;
        out.push({ key, cls, from: at, to: at + n });
        at += n;
      }
      return out;
    },
    words: (f) => [f.type === HELLO ? 'engine.kind.hello' : f.type === RREQ ? 'engine.kind.reactive' : f.type === RREP ? 'engine.kind.backward'
      : f.type === SEED ? 'engine.kind.proactive' : 'xray.type.unknown'],
    // A hello is broadcast: it names no next hop (-1).
    rows: (f) => [['source', 'n' + f.source, 'src'], ['destination', f.destination < 0 ? '—' : 'n' + f.destination, 'dst'],
      ['previousHop', 'n' + f.previousHop, 'visited'], ['nextHop', f.nextHop < 0 ? '—' : 'n' + f.nextHop, 'history'],
      ['messageId', f.messageId, 'seqNum'], ['ttl', f.ttl, 'lifeAnt']],
  },
};

/** Node `n`'s entries as inspect() reports them (see the shell's protocol.js). */
export function entries(info) {
  const r = info.routes, out = [];
  for (let k = 0; k < r.length; k += 5) out.push({ dest: r[k], to: r[k + 1], weight: r[k + 2], value: r[k + 3], label: info.labels[r[k + 4]] });
  return out;
}
