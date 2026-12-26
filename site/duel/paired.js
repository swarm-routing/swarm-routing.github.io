// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// The paired comparison of a duel's two protocols (#486), with no page in it:
// both protocols' own cores on one world, each seed run once per protocol, and
// per seed the right side minus the left (golden rule 6: comparisons are
// paired). The statistics and the three metrics are Experiment mode's
// (experiment-lib.js: tCi, METRICS, metric, runWorld), so a delta here means
// what it means there. compare.js draws it; test/duel-paired.mjs checks that a
// protocol compared with itself gives zero on every seed.
import { METRICS, metric, paired, runWorld, summary, verdict } from './lib/experiment-lib.js';

export { METRICS };

/** One seed: both protocols' counters, from their own cores. A side is { M, antKind }: its module, and its
 *  protocol.js's word for a control type (which ones are hellos, not counted in the control metric: #112). */
export function runSeed(left, right, world, seed, time) {
  const one = ({ M, antKind }) => runWorld(M, world, seed, {}, time, antKind);
  return { seed, left: one(left), right: one(right) };
}

/** Each metric over the runs: per seed the two values and right minus left, and the deltas' mean ± 95 % CI. */
export function compare(runs) {
  return METRICS.map((m) => {
    const l = runs.map((r) => metric(r.left, m.key));
    const r = runs.map((x) => metric(x.right, m.key));
    const s = summary(paired(r, l));
    return { ...m, left: l, right: r, deltas: r.map((v, k) => (v == null || l[k] == null ? null : v - l[k])), summary: s, verdict: verdict(s, m.up) };
  });
}

const cell = (x) => (x == null ? '' : String(x));

/** The comparison as a CSV: the facts it was run on, then one row per seed with each metric's values and delta. */
export function toCsv(spec, runs, info) {
  const rows = compare(runs);
  const head = [
    `# duel comparison: ${spec.a} (left) and ${spec.b} (right), each on its own core, paired by seed`,
    `# world: ${spec.w}; seeds: ${spec.seeds[0]}-${spec.seeds[1]} (${runs.length}); simulated time: ${spec.t} s`,
    `# cores: ${info.a} | ${info.b}`,
    '# the same places and offered traffic on both sides; channel-loss draws and battery drain differ (each sends its own frames)',
    "# this is the site's teaching radio, not ns-3: a hypothesis to test there, never a benchmark number",
    '# d_* columns: right minus left on the same seed; empty where a metric does not exist (nothing delivered)',
    ['seed', ...METRICS.flatMap((m) => [`left_${m.csv}`, `right_${m.csv}`, `d_${m.csv}`])].join(','),
  ];
  const body = runs.map((r, k) => [r.seed, ...rows.flatMap((m) => [m.left[k], m.right[k], m.deltas[k]])].map(cell).join(','));
  const sums = rows.map((m) => `# ${m.csv}: mean delta ${cell(m.summary.mean)} ± ${cell(m.summary.half)} (95 % CI, n=${m.summary.n}): ${m.verdict}`);
  return [...head, ...body, ...sums].join('\n') + '\n';
}
