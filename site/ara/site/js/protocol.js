// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// ARA's copy of the play page's protocol descriptor (ADR-0002 item 7): the
// shell under site/anthocnet/site/ is the page, and tools/protocol_page.py
// puts this file in place of its js/protocol.js. See that file for what each
// field means. Nothing here says what a packet does.

// ARA's two ants, as the event log carries them (ARA core/ara-ant.h: AntType).
const FORWARD = 1, BACKWARD = 2;

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

export const PROTOCOL = {
  id: 'ara',
  name: 'ARA',
  // ARA's own words are under "ara" in i18n/<lang>.json, read before the shell's.
  scope: 'ara',
  features: {
    campaign: false,  // the campaign, its upgrades and the drills teach AntHocNet's mechanisms (ADR-0002 item 8)
    missions: false,
    bench: false,     // the bench's field data comes from AntHocNet's docs
    kit: false,       // the ns-3 kit runs AntHocNet's example
    docs: false,      // ARA's docs and API are not built beside this page
  },
  // A FANT is drawn as the ant that searches, a BANT as the one that walks home.
  antKind: (type) => (type === BACKWARD ? 'backward' : 'reactive'),
  // The trail entries show only when the module reports routes: with a pinned
  // core that has const readers (swarm-routing/ARA#346), nothing else changes.
  legend: [['reactive', null], ['backward', null], ['data', null], ['pheromone', null, true], ['route', null, true]],
  labels: [{ key: 'trail', word: 'app.insp.trail', api: null }],
  chance: null,
  type: (name) => `xray.type.${name}`,
  apiClass: () => null,
  // The X-ray: ARA's ant is 16 bytes (core/ara-ant.h: writeAnt). Each field
  // borrows the colour of the shell's field that plays the same part.
  xray: {
    wire: null,
    codec: null,
    segments(bytes) {
      const out = [];
      let at = 0;
      for (const [key, n, cls] of [['version', 1, 'version'], ['type', 1, 'type'], ['source', 4, 'src'], ['destination', 4, 'dst'],
        ['sequence', 4, 'seqNum'], ['hops', 1, 'visited'], ['ttl', 1, 'lifeAnt']]) {
        if (at + n > bytes.length) break;
        out.push({ key, cls, from: at, to: at + n });
        at += n;
      }
      return out;
    },
    words: (f) => [f.type === FORWARD ? 'engine.kind.reactive' : f.type === BACKWARD ? 'engine.kind.backward' : 'xray.type.unknown'],
    rows: (f) => [['source', 'n' + f.source, 'src'], ['destination', 'n' + f.destination, 'dst'], ['sequence', f.sequence, 'seqNum'],
      ['hops', f.hops, 'visited'], ['ttl', f.ttl, 'lifeAnt']],
  },
};

/** Node `n`'s entries as inspect() reports them (see the shell's protocol.js). */
export function entries(info) {
  const r = info.routes, out = [];
  for (let k = 0; k < r.length; k += 5) out.push({ dest: r[k], to: r[k + 1], weight: r[k + 2], value: r[k + 3], label: info.labels[r[k + 4]] });
  return out;
}
