// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// HOPNET's copy of the play page's protocol descriptor (ADR-0002 item 7): the
// shell under site/anthocnet/site/ is the page, and tools/protocol_page.py
// puts this file in place of its js/protocol.js. See that file for what each
// field means. Nothing here says what a packet does.

// The ant's wire type, as the event log carries it (HOPNET core/hopnet-ant.h: AntType).
const INTERNAL = 0, EXTERNAL = 1, BACKWARD = 2, NOTIFICATION = 3, ERROR = 4;
const KIND = { [INTERNAL]: 'proactive', [EXTERNAL]: 'reactive', [BACKWARD]: 'backward', [NOTIFICATION]: 'repair', [ERROR]: 'linkfail' };

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

export const PROTOCOL = {
  id: 'hopnet',
  name: 'HOPNET',
  // HOPNET's own words are under "hopnet" in i18n/<lang>.json, read before the shell's.
  scope: 'hopnet',
  features: {
    campaign: false,  // the campaign, its upgrades and the drills teach AntHocNet's mechanisms (ADR-0002 item 8)
    missions: false,
    bench: false,     // the bench's field data comes from AntHocNet's docs
    kit: false,       // the ns-3 kit runs AntHocNet's example
    docs: false,      // HOPNET's docs and API are not built beside this page
  },
  // An internal forward ant keeps a node's zone known (drawn as the winged
  // one that samples routes), an external forward ant searches beyond the
  // zone, a backward ant walks home, a notification ant carries a repaired
  // route, an error ant reports a broken one.
  antKind: (type) => KIND[type] || 'reactive',
  legend: [['proactive', null], ['reactive', null], ['backward', null], ['repair', null], ['linkfail', null], ['data', null]],
  // No routes table yet: the module reports no routes (its `trails` is false).
  labels: [],
  chance: null,
  type: (name) => `xray.type.${name}`,
  apiClass: () => null,
  // The X-ray: HOPNET's ant is 32 bytes and its Path, 12 bytes a node
  // (core/hopnet-ant.h). Each field borrows the colour of the shell's field
  // that plays the same part.
  xray: {
    wire: null,
    codec: null,
    segments(bytes) {
      const out = [];
      let at = 0;
      for (const [key, n, cls] of [['version', 1, 'version'], ['type', 1, 'type'], ['source', 4, 'src'], ['destination', 4, 'dst'],
        ['seq', 4, 'seqNum'], ['hops', 2, 'broadcastBudget'], ['time', 8, 'timeStart'], ['target', 4, 'dst'], ['travelled', 2, 'lifeAnt']]) {
        if (at + n > bytes.length) return out;
        out.push({ key, cls, from: at, to: at + n });
        at += n;
      }
      // The Path: its count and every node it lists, as one field.
      if (at < bytes.length) out.push({ key: 'path', cls: 'visited', from: at, to: bytes.length });
      return out;
    },
    words: (f) => [`engine.kind.${KIND[f.type] || 'reactive'}`],
    // An internal forward ant has no destination and no target (-1).
    rows: (f, num) => [['source', 'n' + f.source, 'src'], ['destination', f.destination < 0 ? '—' : 'n' + f.destination, 'dst'], ['seq', f.seq, 'seqNum'],
      ['hops', f.hops, 'broadcastBudget'], ['time', `${num(f.timeUs / 1000, 3)} ms`, 'timeStart'],
      ['target', f.target < 0 ? '—' : 'n' + f.target, 'dst'], ['travelled', f.travelled, 'lifeAnt'], ['path', f.path, 'visited']],
  },
};

/** Node `n`'s entries as inspect() reports them (see the shell's protocol.js). */
export function entries(info) {
  const r = info.routes, out = [];
  for (let k = 0; k < r.length; k += 5) out.push({ dest: r[k], to: r[k + 1], weight: r[k + 2], value: r[k + 3], label: info.labels[r[k + 4]] });
  return out;
}
