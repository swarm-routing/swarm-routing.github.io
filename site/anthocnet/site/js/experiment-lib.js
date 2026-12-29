// Experiment mode (#99), the part with no page in it: the statistics, the
// experiment as a link, one run of the core, and the CSV. The page
// (experiment.js), its Worker (experiment-worker.js) and the Node tests
// (web/test/experiment.test.mjs) all use this file, so what the test holds to
// ns3-tools' stats_util.py is what the page shows.
//
// Nothing here routes: a run sets one Config field the bench exposes
// (config-fields.json), advances the core, and reads its own counters
// (flowStats, antTransmissions).
import { totals, RANGE } from './bench.js';
import { setTunable } from './tunables.js';
import { parseEdits, replay } from './edits.js';

/** As engine.js's BUILD: the page and its Worker each load this file, and must have the same one. */
export const BUILD = '';

// --- statistics: swarm-routing/ns3-tools python/ns3_tool/stats_util.py -------------
// t_{0.975, df}: the same table, anchors and 1/df interpolation as _T975,
// _T975_ANCHORS and _T975_INF there. Change them there and here together.
const T975 = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
  2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
  2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
const T975_ANCHORS = [[30, 2.042], [40, 2.021], [60, 2.000], [120, 1.980]];
const T975_INF = 1.960;

/** stats_util.t975: the two-sided 97.5 % Student-t quantile. */
export function t975(df) {
  if (df < 1) throw new RangeError('df must be >= 1'); // i18n-ok: an error for a developer
  if (df <= 30) return T975[Math.floor(df)];
  let prev = T975_ANCHORS[0];
  for (const anchor of T975_ANCHORS.slice(1)) {
    if (df <= anchor[0]) {
      const [d0, t0] = prev, [d1, t1] = anchor;
      const w = (1.0 / df - 1.0 / d0) / (1.0 / d1 - 1.0 / d0);
      return t0 + w * (t1 - t0);
    }
    prev = anchor;
  }
  const [d0, t0] = T975_ANCHORS.at(-1);
  const w = (1.0 / df) / (1.0 / d0);
  return T975_INF + w * (t0 - T975_INF);
}

const sum = (xs) => { let s = 0; for (const x of xs) s += x; return s; };

/** stats_util.sample_sd: n - 1 in the denominator; 0 for n < 2. */
export function sampleSd(xs) {
  const n = xs.length;
  if (n < 2) return 0.0;
  const m = sum(xs) / n;
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (n - 1));
}

/** stats_util.t_halfwidth: t_{0.975, n-1} * sd / sqrt(n); null when n < 2. */
export function tHalfwidth(sd, n) {
  if (n < 2 || sd === null) return null;
  return t975(n - 1) * sd / Math.sqrt(n);
}

/** stats_util.t_ci: { mean, half } of a sample; half is null when n < 2. */
export function tCi(xs) {
  if (!xs.length) return { mean: null, half: null };
  return { mean: sum(xs) / xs.length, half: tHalfwidth(sampleSd(xs), xs.length) };
}

/** Per-seed differences, changed minus default; a seed where either side has
 *  no value (nothing delivered, so no delay) is left out, as a pair. */
export function paired(changed, base) {
  const out = [];
  for (let k = 0; k < changed.length; k++) {
    if (changed[k] != null && base[k] != null) out.push(changed[k] - base[k]);
  }
  return out;
}

/** The paired differences' mean and 95 % interval: { n, mean, half, lo, hi }. */
export function summary(diffs) {
  const { mean, half } = tCi(diffs);
  return { n: diffs.length, mean, half, lo: half === null ? null : mean - half, hi: half === null ? null : mean + half };
}

/** 'noise' whenever the interval contains zero; 'none' without an interval. */
export function verdict(s, higherIsBetter) {
  if (s.half === null) return 'none';
  if (s.lo <= 0 && s.hi >= 0) return 'noise';
  return (s.lo > 0) === higherIsBetter ? 'better' : 'worse';
}

// --- the three metrics, from the core's own counters ---------------------------------
export const METRICS = [
  { key: 'pdr', csv: 'delivery_pct', unit: 'pp', up: true },
  { key: 'delay', csv: 'delay_ms', unit: 'ms', up: false },
  { key: 'ants', csv: 'route_ants_per_delivered', unit: '', up: false },  // hellos not counted (#112): they follow no traffic
];
/** One run's metric; null where it does not exist (nothing sent or delivered). */
export function metric(cell, key) {
  if (!cell) return null;
  if (key === 'pdr') return cell.sent ? (100 * cell.got) / cell.sent : null;
  if (key === 'delay') return cell.got ? cell.delayMs : null;
  return cell.got ? cell.routeAnts / cell.got : null;
}

// --- one run -------------------------------------------------------------------------
/** A World on `seed` with `config` set, advanced to `time` in `step` slices
 *  (the event log is drained each slice so it does not grow); `each(w)` runs
 *  after every slice. `antKind` is the protocol's (js/protocol.js): it says
 *  which control types are hellos. `changes` is a free-play world's (edits.js),
 *  made on every seed at the same times. Returns the core's counters. */
export function runWorld(M, worldId, seed, config, time, antKind, step = 5, each = null, changes = '') {
  const w = new M.World(seed, worldId), { edits, error } = parseEdits(changes);
  if (error) { w.delete(); throw new RangeError(`changes: ${error}`); } // i18n-ok: an error for a developer
  const to = replay(edits, worldId);
  try {
    for (const [k, v] of Object.entries(config)) setTunable(w, k, v);
    w.start();
    if (edits.length) to(w, 0);  // what was changed before the clock ran
    if (each) each(w);
    for (let k = 1; k * step < time; k++) { to(w, k * step); w.drainEvents(); if (each) each(w); }
    to(w, time);
    w.drainEvents();
    if (each) each(w);
    const s = totals(w);
    const byType = w.antTransmissionsByType();
    let hellos = 0;
    for (let i = 0; i < byType.length; i += 2) if (antKind(byType[i]) === 'hello') hellos += byType[i + 1];
    return { sent: s.sent, got: s.got, delayMs: s.delayMs, hellos, routeAnts: w.antTransmissions() - hellos };
  } finally {
    w.delete();
  }
}

// --- the experiment, as data and as a link ---------------------------------------------
export const LIMITS = { seedsMin: 20, seedsMax: 100, timeMin: 10, timeMax: 600, valuesMax: 8 };

export const seedList = (spec) => Array.from({ length: spec.seeds[1] - spec.seeds[0] + 1 }, (_, k) => spec.seeds[0] + k);
export const fieldOf = (meta, key) => meta.fields.find((f) => f.key === key);
/** The Config a value stands for (the default arm is the empty Config). */
export const configOf = (spec, value) => ({ [spec.param]: value });
/** A value as the bench holds it, for ns3Line: a bool field's 0/1 as a boolean. */
export const benchValue = (f, v) => (f.kind === 'bool' ? !!v : v);

/** Values worth trying first: around the default, inside the bench's slider range. */
export function suggest(f) {
  if (f.kind === 'bool') return [f.default ? 0 : 1];
  // A field from a module's tunables() carries its bounds; the bench's own fields use its slider ranges.
  let [lo, hi] = RANGE[f.key] || [f.default / 4, f.default * 4];
  if (f.min !== undefined) lo = Math.max(lo, f.min, Number.MIN_VALUE);
  if (f.max !== undefined) hi = Math.min(hi, f.max);
  const out = [];
  for (const m of [0.25, 0.5, 2, 4]) {
    let v = Number(Math.min(hi, Math.max(lo, f.default * m)).toPrecision(3));
    if (f.kind === 'count') v = Math.round(v);
    if (v > 0 && v !== f.default && !out.includes(v)) out.push(v);
  }
  return out;
}

/** A time value (seconds) the ns-3 kit can say exactly: a whole number of
 *  milliseconds, at least one (bench.js's ns3Value writes times in ms). */
export const wholeMs = (v) => Math.round(v * 1000) >= 1 && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6;

/** A value field `f` may take. A field from a module's tunables() takes what the core accepts: inside its
 *  bounds (zero too, when they include it), and a count a whole number. A bench field (no bounds) stays
 *  positive, and a time a whole number of milliseconds, as the ns-3 kit writes it. */
export function valueOk(f, v) {
  if (!Number.isFinite(v)) return false;
  if (f.min !== undefined || f.max !== undefined) {
    if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) return false;
  } else if (f.kind !== 'bool' && v <= 0) return false;
  return !(f.kind === 'time' && !wholeMs(v)) && !(f.kind === 'count' && !Number.isInteger(v));
}

/** Checks an experiment against the fields and worlds that exist; returns the
 *  clean spec, or null when any part is not valid. `changes` (edits.js) are in
 *  it when the world was changed in free play, all before the time ends. */
export function checkSpec(spec, meta, worldIds) {
  const f = spec && fieldOf(meta, spec.param);
  if (!f || !worldIds.includes(spec.world)) return null;
  const values = [];
  for (const raw of spec.values || []) {
    const v = f.kind === 'bool' ? (Number(raw) ? 1 : 0) : Number(raw);
    if (!valueOk(f, v)) return null;
    if (v !== Number(f.default) && !values.includes(v)) values.push(v);
  }
  const [a, b] = (spec.seeds || []).map(Number);
  const n = b - a + 1, time = Number(spec.time);
  if (!values.length || values.length > LIMITS.valuesMax) return null;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 1 || n < LIMITS.seedsMin || n > LIMITS.seedsMax) return null;
  if (!Number.isInteger(time) || time < LIMITS.timeMin || time > LIMITS.timeMax) return null;
  const { edits, error } = parseEdits(spec.changes);
  if (error || (edits.length && edits.at(-1).t >= time)) return null;
  return { world: spec.world, param: f.key, values, seeds: [a, b], time, ...(edits.length && { changes: spec.changes }) };
}

/** The core's commit as the build wrote it into the page (tools/stamp_build.py
 *  pins, from protocols.lock): "<repo>@<40-char commit> <tag or ->" as
 *  { id, tag }, or null when the page has none (a build outside the site's). */
export function readPin(text) {
  const m = /^([\w.-]+\/[\w.-]+@[0-9a-f]{40}) (\S+)$/.exec(text || '');
  return m ? { id: m[1], tag: m[2] === '-' ? '' : m[2] } : null;
}

/** The experiment as a URL fragment; `core` is the core's commit (readPin's id),
 *  so whoever opens the link is told when their page runs another core. `run` is
 *  the build of the run code (stamp_build.py pins): the same core can still count
 *  or move nodes differently after a change on the site's side. */
export function toHash(spec, core, run) {
  return `#w=${spec.world}&p=${spec.param}&v=${spec.values.join(',')}&seeds=${spec.seeds[0]}-${spec.seeds[1]}&t=${spec.time}${spec.changes ? `&x=${spec.changes}` : ''}${core ? `&core=${core}` : ''}${run ? `&run=${run}` : ''}`;
}

/** The fragment back to { spec, core, run }; null when it is not a whole, valid experiment. */
export function fromHash(hash, meta, worldIds) {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  if (!q.has('w') || !q.has('p')) return null;
  const spec = checkSpec({
    world: q.get('w'), param: q.get('p'), values: (q.get('v') || '').split(',').filter((s) => s !== ''),
    seeds: (q.get('seeds') || '1-20').split('-'), time: q.get('t') || 120, changes: q.get('x') || '',
  }, meta, worldIds);
  return spec ? { spec, core: q.get('core') || '', run: q.get('run') || '' } : null;
}

// --- the CSV ---------------------------------------------------------------------------
const cellText = (x) => (x == null ? '' : String(x));

/**
 * One row per arm (the default, then each value) and seed. `cells[arm][k]` is
 * runWorld's result for arm (0 = default) and the k-th seed. `info`: { pin,
 * core, build, caveat } -- the core's commit (readPin), its module's hash, the
 * site build and the world's teaching-radio line, in English so the file is
 * the same for every reader.
 * Numbers are written as JavaScript prints them (shortest form that reads back
 * exactly), so the same runs give the same bytes.
 */
export function toCsv(spec, meta, cells, info) {
  const f = fieldOf(meta, spec.param), seeds = seedList(spec);
  // The page's protocol (js/protocol.js) and its module's file name; AntHocNet's when the caller names none.
  const name = info.name || 'AntHocNet', module = info.module || 'anthocnet';
  const lines = [
    `# ${name} experiment mode: one Config field changed, each value paired by seed with the default`, // i18n-ok: a file header, the same in every language
    `# world: ${spec.world}`,
    ...(spec.changes ? [
      `# world changed by a player, ${parseEdits(spec.changes).edits.length} changes: ${spec.changes}`, // i18n-ok: a file header, the same in every language
      '# each change: a letter (b build x,y; m move node,x,y; d off node; u on node; f flow from,to; c cut link a,b), the simulated time in s, then its values', // i18n-ok: a file header, the same in every language
      '# the changes are the same on every seed, at the same times and places; a seed draws the rest: the world\'s own random places and movement, and the ants\' choices', // i18n-ok: a file header, the same in every language
    ] : []),
    `# parameter: ${f.key}${f.attr ? ` (ns-3 attribute ${f.attr})` : ''}; default ${Number(f.default)}; values ${spec.values.join(' ')}`,
    `# seeds: ${spec.seeds[0]}-${spec.seeds[1]} (${seeds.length}); simulated time: ${spec.time} s`, // i18n-ok: a file header, the same in every language
    info.pin ? `# core: ${[info.pin.id, info.pin.tag && `(${info.pin.tag})`].filter(Boolean).join(' ')}, the commit protocols.lock pins` // i18n-ok: a file header, the same in every language
      : '# core: commit unknown (this build does not name the commit it was made from)', // i18n-ok: a file header, the same in every language
    `# core module: ${module}.js?v=${info.core || 'unversioned'} (a hash of the WebAssembly build of ${name}'s core/ this page loaded, not a commit)`, // i18n-ok: a file header, the same in every language
    `# site build: ${info.build || 'unstamped'} (commit of swarm-routing/swarm-routing.github.io)`, // i18n-ok: a file header, the same in every language
    `# this world, as the page says it: ${info.caveat}`, // i18n-ok: a file header, the same in every language
    '# A result here is a hypothesis to test in ns-3, not a number to publish.', // i18n-ok: a file header, the same in every language
    `# reproduce: experiment.html${toHash(spec, info.pin?.id, info.run)}`,
    `# hello_tx: hello transmissions; route_ant_tx: every other ant transmission; ${METRICS[2].csv}: route_ant_tx / delivered`, // i18n-ok: a file header, the same in every language
    '# d_* columns: this row minus the default arm on the same seed; empty where a metric does not exist (nothing delivered)', // i18n-ok: a file header, the same in every language
    `arm,parameter,value,seed,sent,delivered,hello_tx,route_ant_tx,${METRICS.map((m) => m.csv).join(',')},${METRICS.map((m) => 'd_' + m.csv).join(',')}`,
  ];
  [Number(f.default), ...spec.values].forEach((value, arm) => {
    seeds.forEach((seed, k) => {
      const c = cells[arm] && cells[arm][k];
      if (!c) return;
      const own = METRICS.map((m) => metric(c, m.key));
      const base = METRICS.map((m) => metric(cells[0][k], m.key));
      const d = own.map((x, i) => (arm === 0 || x == null || base[i] == null ? null : x - base[i]));
      lines.push([arm === 0 ? 'default' : 'changed', f.key, value, seed, c.sent, c.got, c.hellos, c.routeAnts, ...own, ...d].map(cellText).join(','));
    });
  });
  return lines.join('\n') + '\n';
}
