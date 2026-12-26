// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// What the play page needs to know about the protocol this module runs,
// beyond what the module itself reports (ADR-0002 item 7): its name, which
// of the page's modes it has, how its control frames are drawn and read, and
// the words and API members behind its names. Nothing here says what a
// packet does. A second protocol's page is this shell with its own copy of
// this file (site/<protocol>/site/js/protocol.js).

// AntHocNet's control types and directions, as the event log carries them
// (core/include/anthocnet/core/ant_message.h: AntType, AntDirection).
const Type = Object.freeze({ Hello: 1, Reactive: 2, Proactive: 4, Repair: 8, LinkFail: 16 });
const BACKWARD = 18;
const TYPE_WORD = { 1: 'hello', 2: 'reactive', 4: 'proactive', 8: 'repair', 16: 'linkfail' };
const DOCS_TYPES = 'docs/ant-types/';
const HOP = 12; // int32 node + double

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

export const PROTOCOL = {
  id: 'anthocnet',
  name: 'AntHocNet',
  // The i18n scope: t('x.y') reads '<scope>.x.y' first when it exists. None
  // here: the base strings are AntHocNet's.
  scope: null,
  // The page's modes. A protocol without one has no markup for it either.
  features: {
    campaign: true,   // levels, upgrades, the chapter map (AntHocNet's own, ADR-0002 item 8)
    missions: true,   // the practice drills
    bench: true,      // the tuning bench and its ghost run
    kit: true,        // the ns-3 export
    docs: true,       // docs/ and api/ beside the game: the reader, the search, the legend's links
  },
  // Which glyph and colour family a control transmission belongs to, from the
  // event log's two numbers for it (the protocol's type and detail).
  antKind(type, detail) {
    if (type === Type.Hello) return 'hello';
    if (type === Type.LinkFail) return 'linkfail';
    if (detail === BACKWARD) return 'backward';
    if (type === Type.Proactive) return 'proactive';
    if (type === Type.Repair) return 'repair';
    return 'reactive';
  },
  // The legend: each kind the map draws, with its entry in the docs (or none);
  // `true` marks one that is drawn only when the module reports routes.
  legend: [
    ['reactive', DOCS_TYPES + '#3-lifecycle-reactive-route-setup'], ['backward', DOCS_TYPES + '#2-comparison-table'],
    ['proactive', DOCS_TYPES + '#4-lifecycle-proactive-maintenance-and-diffusion'], ['repair', DOCS_TYPES + '#5-lifecycle-failure-repair-and-the-death-notice'],
    ['linkfail', DOCS_TYPES + '#5-lifecycle-failure-repair-and-the-death-notice'], ['hello', DOCS_TYPES + '#2-comparison-table'],
    ['data', null], ['pheromone', DOCS_TYPES + '#3-lifecycle-reactive-route-setup', true],
    ['virtual', DOCS_TYPES + '#4-lifecycle-proactive-maintenance-and-diffusion', true], ['route', null, true],
  ],
  // The kinds of entry inspect() reports, in the order the inspector shows
  // them: the i18n key of each one's column and the core member it reads.
  // A label may carry `digits` (how many decimals its value shows; 2 when
  // absent). A protocol whose routes travel with the packet says
  // `sourceRouted: true`, and the page then traces no strongest route. One
  // whose chance for a hop depends on where the packet came from says
  // `noChance: true`, and the table then has no "next data packet" column.
  labels: [
    { key: 'regular', word: 'app.insp.reg', api: ['PheromoneTable', 'getPheromoneRegular'] },
    { key: 'virtual', word: 'app.insp.vir', api: ['PheromoneTable', 'getPheromoneVirtual'] },
  ],
  // The core member behind a route's weight (the chance of a next hop).
  chance: ['PheromoneTable', 'nextHopDistribution'],
  // The i18n key of a control type's word, by the name counters use.
  type: (name) => `xray.type.${name}`,
  // The API page of a core class, when the API index is not there to say.
  apiClass: (cls) => `api/classanthocnet_1_1core_1_1${cls}.html`,
  // The X-ray: how decode()'s JSON and the frame's bytes are laid out.
  xray: {
    wire: 'docs/wire-format/#frame-layout-current-code',
    codec: ['api/namespaceanthocnet_1_1core_1_1codec.html', 'core::codec'],
    /** The frame's byte ranges, read from the bytes themselves (counts are u16 LE). */
    segments(bytes) {
      const out = [];
      let at = 0;
      const take = (key, n, index) => { out.push({ key, cls: key.replace(/Count$/, ''), from: at, to: at + n, index }); at += n; };
      for (const [key, n] of [['version', 1], ['type', 1], ['direction', 1], ['src', 4], ['dst', 4],
        ['seqNum', 4], ['timeStart', 8], ['lifeAnt', 8], ['broadcastBudget', 4]]) take(key, n);
      for (const list of ['visited', 'history', 'helloDests']) {
        if (at + 2 > bytes.length) break;
        const n = bytes[at] | (bytes[at + 1] << 8);
        take(`${list}Count`, 2);
        for (let k = 0; k < n; k++) take(list, HOP, k);
      }
      return out;
    },
    /** The i18n keys of the words in the X-ray's first line, for decoded fields `f`. */
    words: (f) => [`xray.type.${TYPE_WORD[f.type] || 'unknown'}`, `xray.dir.${f.direction === BACKWARD ? 'backward' : 'forward'}`],
    /** The decoded fields as [name, text, colour class] rows; `num` formats a number. */
    rows(f, num) {
      const path = (list) => (list.length ? list.map(([n]) => 'n' + n).join(' → ') : '—');
      return [
        ['src', 'n' + f.src], ['dst', f.dst < 0 ? '—' : 'n' + f.dst], ['seqNum', f.seqNum],
        ['timeStart', `${num(f.timeStart, 3)} s`], ['lifeAnt', `${num(f.lifeAnt, 3)} s`], ['broadcastBudget', f.broadcastBudget],
        ['visited', path(f.visited)], ['history', path(f.history)],
        ['helloDests', f.helloDests.length ? f.helloDests.map(([n, p]) => `n${n}: ${num(p, 3)}`).join(' · ') : '—'],
      ].map(([k, v]) => [k, v, k]);
    },
  },
};

/** Node `n`'s entries as inspect() reports them, one object per entry:
 *  { dest, to, weight, value, label }. `weight` is the chance data takes that
 *  next hop, or -1 for a hint (an entry data does not follow). */
export function entries(info) {
  const r = info.routes, out = [];
  for (let k = 0; k < r.length; k += 5) out.push({ dest: r[k], to: r[k + 1], weight: r[k + 2], value: r[k + 3], label: info.labels[r[k + 4]] });
  return out;
}
