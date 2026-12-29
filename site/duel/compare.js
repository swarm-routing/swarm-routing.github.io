// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// The duel over 20 seeds (#486), at /duel/compare/: two protocols' own modules
// (the files their play pages load, from data.json), the same world, each seed
// run once with each, and per seed the right protocol minus the left one, with
// the deltas' mean and 95 % confidence interval (paired.js, Experiment mode's
// statistics). The hash is the comparison: #a=&b=&w=&seeds=1-20&t=120. One seed
// runs at a time so the page answers between them. It renders and counts; it
// decides nothing (golden rule 10).
import { DATA, byName, coreOf, say } from './data.js';
import { METRICS, compare, runSeed, toCsv } from './paired.js';

const $ = (id) => document.getElementById(id);
const LIMITS = { seedsMin: 20, seedsMax: 100, timeMin: 10, timeMax: 600 };  // Experiment mode's (experiment-lib.js)
const LABEL = { pdr: say('Delivered (%)'), delay: say('Delay (ms)'), ants: say('Control per delivered packet, hellos not counted') };
const READ = { better: say('right better'), worse: say('right worse'), noise: say('no difference shown'), none: say('too few seeds') };
const fmt = (x, d = 2) => (x == null ? '—' : Number(x).toFixed(d));

function wanted() {
  const h = new URLSearchParams(location.hash.slice(1));
  const names = DATA.protocols.map((p) => p.name);
  const a = byName.has(h.get('a')) ? h.get('a') : names[0];
  let b = byName.has(h.get('b')) ? h.get('b') : names.find((n) => n !== a);
  if (b === a) b = names.find((n) => n !== a);
  const w = DATA.worlds.some((x) => x.id === h.get('w')) ? h.get('w') : DATA.worlds[0].id;
  const [s0, s1] = String(h.get('seeds') || '1-20').split('-').map((x) => Number.parseInt(x, 10));
  const from = Number.isInteger(s0) && s0 >= 1 ? Math.min(s0, 9999 - LIMITS.seedsMin + 1) : 1;  // room for 20 seeds under 9999
  const to = Number.isInteger(s1) ? Math.max(from + LIMITS.seedsMin - 1, Math.min(s1, from + LIMITS.seedsMax - 1, 9999)) : from + 19;
  const t = Math.max(LIMITS.timeMin, Math.min(LIMITS.timeMax, Number.parseInt(h.get('t'), 10) || 120));
  return { a, b, w, seeds: [from, to], t };
}

const loaded = new Map();
async function core(name) {
  const p = byName.get(name);
  if (!loaded.has(p.module)) {
    const pending = Promise.all([import(p.module).then((m) => m.default()), import(p.protocol)])
      .then(([M, { PROTOCOL }]) => ({ M, antKind: PROTOCOL.antKind }));
    pending.catch(() => { if (loaded.get(p.module) === pending) loaded.delete(p.module); });
    loaded.set(p.module, pending);
  }
  return loaded.get(p.module);
}

function fill(spec) {
  for (const [id, key] of [['cmpA', 'a'], ['cmpB', 'b']]) {
    $(id).replaceChildren(...DATA.protocols.map((p) => new Option(p.name, p.name)));
    $(id).value = spec[key];
  }
  $('cmpWorld').replaceChildren(...DATA.worlds.map((w) => new Option(w.title, w.id)));
  $('cmpWorld').value = spec.w;
  $('cmpFrom').value = String(spec.seeds[0]);
  $('cmpTo').value = String(spec.seeds[1]);
  $('cmpTime').value = String(spec.t);
  $('cmpBack').href = new URL(`../#a=${spec.a}&b=${spec.b}&w=${spec.w}&s=${spec.seeds[0]}`, location.href).href;
}

function cellOf(text, tag = 'td') {
  const c = document.createElement(tag);
  c.textContent = text;
  return c;
}

function draw(spec, runs) {
  const rows = compare(runs);
  $('cmpHeadA').textContent = spec.a;
  $('cmpHeadB').textContent = spec.b;
  const world = DATA.worlds.find((w) => w.id === spec.w).title;
  $('cmpCaption').textContent = say('{a} (left) and {b} (right) on {world}, seeds {from}–{to}, {t} s',
    { ...spec, world, from: spec.seeds[0], to: spec.seeds[0] + runs.length - 1 });
  const mean = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  $('cmpSummary').tBodies[0].replaceChildren(...rows.map((m) => {
    const tr = document.createElement('tr');
    const s = m.summary;
    tr.append(cellOf(LABEL[m.key], 'th'), cellOf(fmt(mean(m.left))), cellOf(fmt(mean(m.right))),
      cellOf(s.mean == null ? '—' : `${fmt(s.mean)} ± ${s.half == null ? '—' : fmt(s.half)} (n = ${s.n})`), cellOf(READ[m.verdict]));
    tr.firstChild.scope = 'row';
    return tr;
  }));
  const head = document.createElement('tr');
  head.append(cellOf(say('Seed'), 'th'), ...METRICS.flatMap((m) => [`${LABEL[m.key]}: ${spec.a}`, spec.b, 'Δ'].map((x) => cellOf(x, 'th'))));
  for (const th of head.children) th.scope = 'col';
  $('cmpSeeds').tHead.replaceChildren(head);
  $('cmpSeeds').tBodies[0].replaceChildren(...runs.map((r, k) => {
    const tr = document.createElement('tr');
    tr.append(cellOf(String(r.seed), 'th'), ...rows.flatMap((m) => [m.left[k], m.right[k], m.deltas[k]].map((x) => cellOf(fmt(x)))));
    tr.firstChild.scope = 'row';
    return tr;
  }));
}

let ticket = 0;
let last = null;
async function run(spec) {
  const my = ++ticket;
  history.replaceState(null, '', `#a=${spec.a}&b=${spec.b}&w=${spec.w}&seeds=${spec.seeds[0]}-${spec.seeds[1]}&t=${spec.t}`);
  fill(spec);
  $('cmpCsv').disabled = true;
  $('cmpStatus').textContent = say('Loading both cores…');
  const [left, right] = await Promise.all([core(spec.a), core(spec.b)]);
  const runs = [];
  for (let seed = spec.seeds[0]; seed <= spec.seeds[1]; seed++) {
    if (my !== ticket) return;  // a newer comparison was asked for
    runs.push(runSeed(left, right, spec.w, seed, spec.t));
    $('cmpStatus').textContent = say('Seed {seed}: {n} of {all} run with both protocols.', { seed, n: runs.length, all: spec.seeds[1] - spec.seeds[0] + 1 });
    draw(spec, runs);
    await new Promise((ok) => setTimeout(ok, 0));  // let the page answer between seeds
  }
  if (my !== ticket) return;
  last = { spec, runs };
  $('cmpCsv').disabled = false;
  $('cmpStatus').textContent = say('Done: {n} seeds, each with {a} and {b}.', { ...spec, n: runs.length });
}

function start(spec) {
  const my = ticket + 1;
  run(spec).catch((err) => { if (my === ticket) $('cmpStatus').textContent = say('The comparison did not run: {err}', { err }); });
}

$('cmpForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = $('cmpA').value, b = $('cmpB').value;
  if (a === b) { $('cmpStatus').textContent = say('Pick two different protocols.'); return; }
  const hash = `#a=${a}&b=${b}&w=${$('cmpWorld').value}&seeds=${$('cmpFrom').value}-${$('cmpTo').value}&t=${$('cmpTime').value}`;
  if (location.hash === hash) start(wanted());  // the same settings again: a retry, which no hashchange would start
  else location.hash = hash;
});
addEventListener('hashchange', () => start(wanted()));
$('cmpCsv').addEventListener('click', () => {
  if (!last) return;
  const { spec, runs } = last;
  const csv = toCsv(spec, runs, { a: coreOf(byName.get(spec.a)), b: coreOf(byName.get(spec.b)) });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  link.download = `duel-${spec.a}-${spec.b}-${spec.w}-seeds${spec.seeds[0]}-${spec.seeds[1]}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
// For the smoke and a curious console: the finished comparison and its CSV.
window.duelCompare = {
  get done() { return !!last; },
  csv: () => (last ? toCsv(last.spec, last.runs, { a: coreOf(byName.get(last.spec.a)), b: coreOf(byName.get(last.spec.b)) }) : null),
};

start(wanted());
