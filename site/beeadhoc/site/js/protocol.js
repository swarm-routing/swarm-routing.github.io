// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// BeeAdHoc's copy of the play page's protocol descriptor (ADR-0002 item 7):
// the shell under site/anthocnet/site/ is the page, and tools/protocol_page.py
// puts this file in place of its js/protocol.js. See that file for what each
// field means. Nothing here says what a packet does.

// The byte after the version, as the event log carries it (BeeAdHoc
// core/beeadhoc-scout.h: ScoutMode, kSwarmKind).
const FORWARD = 1, BACKWARD = 2, SWARM = 3;

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

export const PROTOCOL = {
  id: 'beeadhoc',
  name: 'BeeAdHoc',
  // BeeAdHoc's own words are under "beeadhoc" in i18n/<lang>.json, read before the shell's.
  scope: 'beeadhoc',
  features: {
    campaign: false,  // the campaign, its upgrades and the drills teach AntHocNet's mechanisms (ADR-0002 item 8)
    missions: false,
    bench: false,     // the bench's field data comes from AntHocNet's docs
    kit: false,       // the ns-3 kit runs AntHocNet's example
    docs: false,      // BeeAdHoc's docs and API are not built beside this page
  },
  // A forward scout is drawn as the one that searches, a backward scout as the
  // one that walks home, a swarm as the winged one: it flies foragers home.
  antKind: (type) => (type === BACKWARD ? 'backward' : type === SWARM ? 'proactive' : 'reactive'),
  // Foragers ride inside data packets, so the map draws no fourth kind.
  // A forager carries its whole route, so only the node that holds it has an
  // entry toward the destination: the page traces no hop-by-hop route.
  sourceRouted: true,
  // The last one shows only when the module reports routes: with a pinned
  // core that can list its foragers (swarm-routing/BeeAdHoc#304).
  legend: [['reactive', null], ['backward', null], ['proactive', null], ['data', null], ['pheromone', null, true]],
  // A node's foragers toward a destination, per first hop: its own (from its
  // scouts) and foreign ones (that arrived carrying data).
  // `digits: 0`: a count of foragers is shown whole.
  labels: [{ key: 'own', word: 'app.insp.own', api: null, digits: 0 }, { key: 'foreign', word: 'app.insp.foreign', api: null, digits: 0 }],
  chance: null,
  type: (name) => `xray.type.${name}`,
  apiClass: () => null,
  // The X-ray. A scout (core/beeadhoc-scout.h) and a swarm (core/beeadhoc-swarm.h)
  // share their first ten bytes; each field borrows the colour of the shell's
  // field that plays the same part.
  xray: {
    wire: null,
    codec: null,
    segments(bytes) {
      const out = [];
      let at = 0;
      const take = (key, n, cls) => {
        if (at + n > bytes.length) return false;
        out.push({ key, cls, from: at, to: at + n });
        at += n;
        return true;
      };
      const u16 = (i) => bytes[i] | (bytes[i + 1] << 8);
      // A count and the 4-byte addresses it announces, as one field.
      const route = (key, cls) => at + 2 <= bytes.length && take(key, 2 + 4 * u16(at), cls);
      if (!(take('version', 1, 'version') && take('kind', 1, 'type') && take('source', 4, 'src') && take('destination', 4, 'dst'))) return out;
      if (bytes[1] === SWARM) {
        // The cargo is whatever follows the swarm's own route: a count, then each forager's info and route.
        if (take('foragerType', 1, 'direction') && route('route', 'visited') && at < bytes.length) take('foragers', bytes.length - at, 'history');
      } else if (take('id', 4, 'seqNum') && take('ttl', 1, 'lifeAnt') && take('info', 4, 'broadcastBudget')) {
        route('route', 'visited');
      }
      return out;
    },
    words: (f) => [f.kind === FORWARD ? 'engine.kind.reactive' : f.kind === BACKWARD ? 'engine.kind.backward' : f.kind === SWARM ? 'engine.kind.proactive' : 'xray.type.unknown'],
    rows: (f) => (f.kind === SWARM
      ? [['source', 'n' + f.source, 'src'], ['destination', 'n' + f.destination, 'dst'], ['foragerType', f.foragerType, 'direction'],
        ['hops', f.hops, 'visited'], ['carried', f.carried, 'history']]
      : [['source', 'n' + f.source, 'src'], ['destination', 'n' + f.destination, 'dst'], ['id', f.id, 'seqNum'],
        ['ttl', f.ttl, 'lifeAnt'], ['info', f.info, 'broadcastBudget'], ['hops', f.hops, 'visited']]),
  },
};

/** Node `n`'s entries as inspect() reports them (see the shell's protocol.js). */
export function entries(info) {
  const r = info.routes, out = [];
  for (let k = 0; k < r.length; k += 5) out.push({ dest: r[k], to: r[k + 1], weight: r[k + 2], value: r[k + 3], label: info.labels[r[k + 4]] });
  return out;
}
