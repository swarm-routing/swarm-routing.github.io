// What a player changed in a free-play world, as text in a link (#588): the
// devices built, moved, switched off or on, the flows added and the satellite
// links cut, each with the simulated time it happened at. Replayed over the
// same built-in world, it is the same world on another machine and, in
// Experiment mode, on every seed. A drag counts as where it ended.
//
//   1_b0,120.5,300_m12.34,7,40,80_d40,3
//
// The format's version, then one change each: its letter, the time (s, to
// 0.01), then the places (m, to 0.1) or the numbers of the nodes. A move in a
// world with heights ends with the height the device was let go at.
//
// Nothing here routes: a change is what a player's hand did to the world.

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

const VERSION = '1';
/** How many changes a link takes, how long its text may be, and the latest time (s) a change may have. */
export const EDIT_LIMITS = { count: 80, chars: 1600, time: 590 };
/** What a world holds, in free play and from a link. */
export const MAX_NODES = 80, MAX_FLOWS = 8;
const FLOW_RATE = 2, FOREVER = 1e9;
// Each change's values after its time: n a node, p a place in metres. A move may have one more, its height.
const SHAPE = { b: 'pp', m: 'npp', d: 'n', u: 'n', f: 'nn', c: 'nn' };
const ITEM = /^([a-z])(\d{1,3}(?:\.\d{1,2})?)((?:,-?\d{1,8}(?:\.\d)?)+)$/;

/** One change as data, rounded to what the text holds: { op, t, v: [numbers] }. */
export const edit = (op, t, ...v) => ({ op, t: Math.round(t * 100) / 100, v: v.map((x) => Math.round(x * 10) / 10) });

/** The changes as text; '' for none. */
export const editsText = (edits) => (edits.length ? [VERSION, ...edits.map((e) => e.op + [e.t, ...e.v].join(','))].join('_') : '');

/** The changes with `e` after them; a node moved again within a second is one move. */
export function withEdit(edits, e) {
  const last = edits.at(-1);
  const again = e.op === 'm' && last?.op === 'm' && last.v[0] === e.v[0] && e.t - last.t < 1;
  return [...(again ? edits.slice(0, -1) : edits), e];
}

/** Whether these changes fit in a link. */
export const editsFit = (edits) => edits.length <= EDIT_LIMITS.count && (edits.at(-1)?.t ?? 0) <= EDIT_LIMITS.time
  && editsText(edits).length <= EDIT_LIMITS.chars;

/** Text back to { edits } or { error }: 'version' (a later one), 'size' (over a limit above) or 'form'. '' is no change. */
export function parseEdits(text) {
  if (!text) return { edits: [] };
  if (text.length > EDIT_LIMITS.chars) return { error: 'size' };
  const [version, ...items] = text.split('_');
  if (version !== VERSION) return { error: /^\d+$/.test(version) && Number(version) > Number(VERSION) ? 'version' : 'form' };
  if (items.length > EDIT_LIMITS.count) return { error: 'size' };
  const edits = [];
  for (const item of items) {
    const m = ITEM.exec(item), shape = m && Object.hasOwn(SHAPE, m[1]) && SHAPE[m[1]];
    if (!shape) return { error: 'form' };
    const t = Number(m[2]), v = m[3].slice(1).split(',').map(Number);
    if (v.length !== shape.length && !(m[1] === 'm' && v.length === 4)) return { error: 'form' };
    if (v.some((x, i) => (i < shape.length && x < 0) || (shape[i] === 'n' && !Number.isInteger(x)))) return { error: 'form' };
    if (t > EDIT_LIMITS.time) return { error: 'size' };
    if (t < (edits.at(-1)?.t ?? 0)) return { error: 'form' };
    edits.push({ op: m[1], t, v });
  }
  return edits.length ? { edits } : { error: 'form' };
}

/** Whether world `w` (a World of `worldId`, as built) can take these changes: every node there when it is
 *  named, every place on the field, no more devices and flows than free play allows. */
export function editsApply(edits, w, worldId) {
  const sat = worldId === 'satellite', area = [w.areaX(), w.areaY()];
  const [low, high] = sat ? [-area[0] / 2, area[0] / 2] : [0, w.areaZ()];  // satellites: around the Earth's centre
  let nodes = w.nodeCount(), flows = w.flowStats().length / 5;
  return edits.every(({ op, v }) => {
    const shape = SHAPE[op], places = v.filter((_, i) => shape[i] === 'p');
    if (v.some((x, i) => shape[i] === 'n' && x >= nodes) || places.some((x, i) => x > area[i])) return false;
    if (op === 'm' && v.length === 4 && (v[3] < low || v[3] > high)) return false;
    if (shape === 'nn' && v[0] === v[1]) return false;
    if (op === 'b') return !sat && ++nodes <= MAX_NODES;
    if (op === 'f') return ++flows <= MAX_FLOWS;
    return op !== 'c' || sat;
  });
}

/** Whether a device was switched off on the way, however briefly. */
export const turnsOff = (edits) => edits.some((e) => e.op === 'd');

/** Makes one change in world `w`, now. Returns the new node's or flow's number, for one that adds. */
export function applyEdit(w, worldId, { op, v }) {
  if (op === 'b') {
    const n = w.addNode(v[0], v[1], worldId === 'fanet' ? 150 : 0);
    const m = mobilityFor(worldId);
    if (m) w.setMobility(n, ...m);
    return n;
  }
  if (op === 'm') return w.moveNode(v[0], v[1], v[2], v[3] ?? w.positions()[4 * v[0] + 2]);
  if (op === 'f') return w.addFlow(v[0], v[1], FLOW_RATE, w.now(), FOREVER);
  if (op === 'c') return w.cutIslLink(v[0], v[1]);
  return w.setNodeUp(v[0], op === 'u');
}

// A new node moves like the world's own (ADR-0019: the scenario's mobility).
// The ad hoc world mixes walkers and phones that stay put; a phone the player
// places is a relay, so it stays where it was put.
function mobilityFor(world) {
  switch (world) {
    case 'fanet': return [2, 20, 0.85, 0, true];
    case 'vanet': return [3, 10, 20, 0, false];
    default: return null;
  }
}

/** World.advanceTo with these changes made on the way, each at its own time; nothing happens between two of the same time. */
export function replay(edits, worldId) {
  let k = 0;
  return (w, t) => {
    for (; k < edits.length && edits[k].t <= t; k++) {
      if (edits[k].t > w.now()) w.advanceTo(edits[k].t);
      applyEdit(w, worldId, edits[k]);
    }
    w.advanceTo(t);
  };
}

/** The simulated time to try first (s): 120, or a minute past the last change. */
export const timeFor = (edits) => Math.min(600, Math.max(120, Math.ceil(edits.at(-1)?.t ?? 0) + 60));
