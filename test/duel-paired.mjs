// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The duel's paired comparison (#486), in Node against the real builds, with
// the built page's own paired.js (and Experiment mode's statistics beside it):
//   1. every module compared with itself, on 20 seeds: every delta of every
//      metric is exactly zero (or absent on both sides), and each interval is
//      zero wide;
//   2. the first module against each other one: 20 seeds paired, a delta for
//      each seed the delivery ratio exists on, and a CSV with one row per seed
//      under its header.
//
// Usage: node test/duel-paired.mjs <built-site>/duel <module.js> <module.js> [...]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [duel, ...files] = process.argv.slice(2);
if (!duel || files.length < 2) {
  console.error('usage: duel-paired.mjs <built-site>/duel <module.js> <module.js> [...]');
  process.exit(2);
}
const P = await import(pathToFileURL(path.resolve(duel, 'paired.js')).href);
const name = (i) => path.basename(files[i], '.js');
// Each module with its protocol.js, from the entry the built page itself reads.
const listed = JSON.parse(fs.readFileSync(path.resolve(duel, 'data.json'), 'utf8')).protocols;
const mods = await Promise.all(files.map(async (f, i) => {
  const { protocol } = listed.find((p) => p.name.toLowerCase() === name(i));
  const { PROTOCOL } = await import(pathToFileURL(path.resolve(duel, protocol)).href);
  return { M: await (await import(pathToFileURL(path.resolve(f)).href)).default(), antKind: PROTOCOL.antKind };
}));
const SEEDS = Array.from({ length: 20 }, (_, k) => k + 1);
const WORLD = 'manet', TIME = 60;

let failed = 0;
const fail = (msg) => { failed++; console.log(`FAIL: ${msg}`); };

// 1. Itself: zero on every seed.
mods.forEach((M, i) => {
  const runs = SEEDS.map((s) => P.runSeed(M, M, WORLD, s, TIME));
  const bad = P.compare(runs).filter((m) => !m.deltas.every((d, k) => (d === 0) || (d == null && m.left[k] == null && m.right[k] == null))
    || !(m.summary.mean === 0 && m.summary.half === 0));
  if (bad.length) fail(`${name(i)} against itself: ${bad.map((m) => `${m.key} deltas ${m.deltas.join(',')}`).join('; ')}`);
  else console.log(`ok: ${name(i)} against itself — every delta 0 on seeds 1-20 (${WORLD}, ${TIME} s), each interval 0 ± 0`);
});

// 2. The first against each other: paired, one CSV row per seed.
for (let j = 1; j < mods.length; j++) {
  const runs = SEEDS.map((s) => P.runSeed(mods[0], mods[j], WORLD, s, TIME));
  const pdr = P.compare(runs).find((m) => m.key === 'pdr');
  const csv = P.toCsv({ a: name(0), b: name(j), w: WORLD, seeds: [1, 20], t: TIME }, runs, { a: name(0), b: name(j) });
  const rows = csv.split('\n').filter((l) => /^\d+,/.test(l));
  if (pdr.summary.n !== 20 || rows.length !== 20 || !csv.includes('d_delivery_pct')) {
    fail(`${name(0)} against ${name(j)}: n = ${pdr.summary.n}, ${rows.length} CSV rows`);
  } else {
    console.log(`ok: ${name(0)} against ${name(j)} — 20 seeds paired; delivery ${pdr.summary.mean.toFixed(2)} ± ${pdr.summary.half.toFixed(2)} pp (${pdr.verdict}); 20 CSV rows`);
  }
}
console.log(`duel paired test: ${failed ? `FAIL (${failed})` : 'PASS'}`);
process.exit(failed ? 1 : 0);
