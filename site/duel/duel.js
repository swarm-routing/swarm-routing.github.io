// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// Duel mode (#100): two protocols on the same world and seed, side by side.
// Each side is a protocol's own module, the very file its play page loads
// (/<Name>/<name>.js?v=<hash>, read off that page at build time by
// tools/duel_page.py), with a World built from the same scenario and seed.
// Every module carries the same simulator (site/sim, ADR-0002), so mobility
// and offered traffic are the same on both sides (test/duel-same-world.mjs); only
// the routing core differs. Both worlds advance to the same simulated time on
// every frame, and a device switched off or on is switched in both at the same
// now(). The page renders and counts; it decides nothing (golden rule 10).
import { IsoRenderer } from './iso.js';

// The page's facts (tools/duel_page.py writes data.json): every field is checked against the shape the build
// writes before it becomes a URL or an import; a protocol whose entry does not fit is left out.
const NAME = /^[A-Za-z0-9-]{1,40}$/;
const fits = (p) => p && NAME.test(p.name) && /^[\w.-]+\/[\w.-]+$/.test(p.repo) && /^[0-9a-f]{40}$/.test(p.commit)
  && /^(-|[\w.+-]{1,40})$/.test(p.tag) && p.module.startsWith(`../${p.name}/`) && /^\.\.\/[A-Za-z0-9-]+\/[a-z0-9-]+\.js\?v=[0-9a-f]+$/.test(p.module)
  && p.protocol === `../${p.name}/js/protocol.js` && p.page === `../${p.name}/`
  && (p.fidelity === `../${p.name}/docs/fidelity/` || p.fidelity === `https://github.com/${p.repo}/blob/${p.commit}/docs/fidelity.md`);
const raw = await fetch('data.json').then((r) => r.json());
const DATA = {
  protocols: (raw.protocols || []).filter(fits),
  worlds: (raw.worlds || []).filter((w) => w && /^[\w-]{1,30}$/.test(w.id) && /^\w{1,20}$/.test(w.sprite) && typeof w.title === 'string'),
};
const Ev = { TxAnt: 1, TxData: 3, Deliver: 4, Drop: 5 };  // site/sim/include/arena_sim/world.h, the event log's kinds
const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const byName = new Map(DATA.protocols.map((p) => [p.name, p]));  // a Map: '#a=constructor' is no entry

// --- what is asked for: the URL's hash, else the first two protocols ------------
function wanted() {
  const h = new URLSearchParams(location.hash.slice(1));
  const names = DATA.protocols.map((p) => p.name);
  const a = byName.has(h.get('a')) ? h.get('a') : names[0];
  let b = byName.has(h.get('b')) ? h.get('b') : names.find((n) => n !== a);
  if (b === a) b = names.find((n) => n !== a);
  const w = DATA.worlds.some((x) => x.id === h.get('w')) ? h.get('w') : DATA.worlds[0].id;
  const s = Math.max(1, Math.min(9999, Number.parseInt(h.get('s'), 10) || 1));
  return { a, b, w, s };
}

const sides = [0, 1].map((k) => ({
  k, canvas: $(`duelView${k}`), R: new IsoRenderer($(`duelView${k}`)),
  world: null, M: null, P: null, stats: null, anim: null, flash: new Map(), flashUntil: new Map(),
}));
let state = wanted();
let speed = 1;
let lastFrame = 0;
let selected = -1;
let loading = 0;

const loaded = new Map();  // module URL -> { M, P }, each loaded once
async function load(name) {
  const p = byName.get(name);
  if (!loaded.has(p.module)) {
    const pending = Promise.all([import(p.module).then((m) => m.default()), import(p.protocol)])
      .then(([M, mod]) => ({ M, P: mod.PROTOCOL }));
    // a failed load is not kept, so Restart tries again (only this attempt is evicted, never a newer one)
    pending.catch(() => { if (loaded.get(p.module) === pending) loaded.delete(p.module); });
    loaded.set(p.module, pending);
  }
  return loaded.get(p.module);
}

function describe(side, name) {
  const p = byName.get(name);
  const k = side.k;
  $(`duelName${k}`).textContent = p.name;
  const core = $(`duelCore${k}`);
  core.textContent = '';
  const a = document.createElement('a');
  a.href = new URL(`https://github.com/${p.repo}/tree/${p.commit}/core`).href;
  a.textContent = p.tag !== '-' ? `${p.tag} (${p.commit.slice(0, 12)})` : p.commit.slice(0, 12);
  core.append('core ', a);
  const fid = $(`duelFidelity${k}`);
  fid.href = p.fidelity.startsWith('https://') ? new URL(`https://github.com/${p.repo}/blob/${p.commit}/docs/fidelity.md`).href
    : new URL(`../${p.name}/docs/fidelity/`, location.href).href;
  fid.textContent = `${p.name}'s fidelity sheet`;
  $(`duelPlay${k}`).href = new URL(`../${p.name}/`, location.href).href;
  // its own experiment page, at its form: a link there is a whole experiment (a tunable and a changed value), which a
  // duel does not have; the paired cross-protocol comparison is #486
  $(`duelSeeds${k}`).href = new URL(`../${p.name}/experiment.html`, location.href).href;
  $(`duelSeeds${k}`).textContent = `20 seeds of ${p.name}`;
}

/** reset(), with a failure to load either core said on the page. */
function restart() {
  const my = loading + 1;  // the ticket reset() is about to take
  reset().catch((err) => { if (my === loading) $('duelStatus').textContent = `The cores did not load: ${err}`; });
}

/** Both worlds afresh: the chosen protocols, one scenario, one seed. */
async function reset() {
  const my = ++loading;
  $('duelStatus').textContent = 'Loading both cores…';
  $('duelToggle').disabled = true;  // until both worlds are there
  const [A, B] = await Promise.all([load(state.a), load(state.b)]);
  if (my !== loading) return;  // a newer choice arrived while these loaded
  for (const side of sides) if (side.world) side.world.delete();
  [A, B].forEach(({ M, P }, k) => {
    const side = sides[k];
    side.M = M; side.P = P;
    const w = new M.World(state.s, state.w);
    w.start();
    side.world = w;
    side.stats = { delivered: 0, dropped: 0, control: 0 };
    side.anim = { flights: [], rings: [], marks: [] };
    side.flash.clear(); side.flashUntil.clear();
    side.R.setWorld({
      areaX: w.areaX(), areaY: w.areaY(), areaZ: w.areaZ(), channel: w.channel(),
      blocksX: w.blocksX(), blocksY: w.blocksY(), streetWidth: w.streetWidth(), range: w.range(),
      zones: Array.from(w.zones()), sprite: DATA.worlds.find((x) => x.id === state.w).sprite, sprites: null,
    });
    describe(side, k === 0 ? state.a : state.b);
  });
  selected = -1;
  fillDevices();
  $('duelToggle').disabled = false;
  history.replaceState(null, '', `#a=${state.a}&b=${state.b}&w=${state.w}&s=${state.s}`);
  $('duelStatus').textContent = `${state.a} and ${state.b} on the same world, seed ${state.s}.`;
  score();
}

function fillDevices() {
  const n = sides[0].world.nodeCount();
  const sel = $('duelDevice');
  sel.replaceChildren(...Array.from({ length: n }, (_, i) => new Option(`Device ${i}`, String(i))));
  updateToggle();
}

function updateToggle() {
  const w = sides[0].world;
  const i = Number($('duelDevice').value);
  if (!w || !(i >= 0)) return;
  const up = w.positions()[4 * i + 3] > 0;
  $('duelToggle').textContent = up ? `Switch device ${i} off in both` : `Switch device ${i} on in both`;
}

/** A device off (or on) in both worlds at the same simulated time. */
function toggle(i) {
  const [a, b] = sides.map((s) => s.world);
  if (!a || !b || $('duelToggle').disabled) return;
  const up = a.positions()[4 * i + 3] > 0;
  a.setNodeUp(i, !up);
  b.setNodeUp(i, !up);
  selected = i;
  $('duelDevice').value = String(i);
  updateToggle();
  $('duelStatus').textContent = `Device ${i} switched ${up ? 'off' : 'on'} in both worlds at t = ${a.now().toFixed(1)} s.`;
}

function duration(simSeconds) {
  if (reduceMotion.matches) return 700;
  return Math.min(1200, Math.max(520, (simSeconds / Math.max(speed, 0.05)) * 1000));
}

function handle(side, e, wallNow) {
  const { stats, anim } = side;
  switch (e.kind) {
    case Ev.TxAnt: {
      const kind = side.P.antKind(e.a, e.b);
      side.flash.set(e.node, kind);
      side.flashUntil.set(e.node, wallNow + 260);
      if (e.peer < 0) {
        if (kind !== 'hello') anim.rings.push({ node: e.node, kind, radius: side.R.meta.range || 300, t0: wallNow, dur: Math.max(duration(e.v - e.t), 520) });
      } else {
        anim.flights.push({ from: e.node, to: e.peer, kind, t0: wallNow, dur: duration(e.v - e.t) });
      }
      break;
    }
    case Ev.TxData:
      anim.flights.push({ from: e.node, to: e.peer, kind: 'data', t0: wallNow, dur: duration(e.v - e.t) });
      break;
    case Ev.Deliver:
      stats.delivered++;
      anim.marks.push({ node: e.node, good: true, t0: wallNow, dur: 900 });
      break;
    case Ev.Drop:
      stats.dropped++;
      anim.marks.push({ node: e.node, good: false, t0: wallNow, dur: 900 });
      break;
    default:
  }
}

function score() {
  for (const side of sides) {
    if (!side.world) continue;
    side.stats.control = side.world.antTransmissions();
    $(`duelDelivered${side.k}`).textContent = String(side.stats.delivered);
    $(`duelControl${side.k}`).textContent = String(side.stats.control);
    $(`duelDropped${side.k}`).textContent = String(side.stats.dropped);
  }
  if (sides[0].world) $('duelClock').textContent = `t = ${sides[0].world.now().toFixed(1)} s`;
}

let lastScore = 0;
function frame(ts) {
  if (sides[0].world && sides[1].world) {
    const dt = Math.min(100, ts - (lastFrame || ts));
    const target = sides[0].world.now() + (dt / 1000) * speed;
    for (const side of sides) {
      const w = side.world;
      if (speed > 0) w.advanceTo(target);  // both to the same simulated time
      const flat = w.drainEvents();
      for (let i = 0; i < flat.length; i += 7) {
        handle(side, { t: flat[i], kind: flat[i + 1], node: flat[i + 2], peer: flat[i + 3], a: flat[i + 4], b: flat[i + 5], v: flat[i + 6] }, ts);
      }
      const prog = (list) => list.filter((a) => { a.progress = a.dur ? (ts - a.t0) / a.dur : 1; return a.progress < 1; });
      side.anim.flights = prog(side.anim.flights).slice(-2000);
      side.anim.rings = prog(side.anim.rings).slice(-500);
      side.anim.marks = prog(side.anim.marks).slice(-200);
      for (const [n, until] of side.flashUntil) if (until < ts) { side.flashUntil.delete(n); side.flash.delete(n); }
      side.R.draw({
        time: ts, simNow: w.now(), positions: w.positions(), routes: null, links: w.links(), pheromone: null,
        ghostRoutes: null, showLinks: true, labels: false, flights: side.anim.flights, rings: side.anim.rings,
        marks: side.anim.marks, flash: side.flash, flows: flowsOf(w), selected, tool: 'inspect',
        hover: -1, ghost: null, ghostRange: 0, rangeRings: null, jams: w.jamZones(),
      });
    }
    if (ts - lastScore > 250) { score(); updateToggle(); lastScore = ts; }
  }
  lastFrame = ts;
  requestAnimationFrame(frame);
}

function flowsOf(w) {
  const fs = w.flowStats(), out = [];
  for (let i = 0; i < fs.length; i += 5) out.push({ id: i / 5, src: fs[i], dst: fs[i + 1], sent: fs[i + 2], delivered: fs[i + 3] });
  return out;
}

// --- input: a click on either field switches the nearest device in both --------
for (const side of sides) {
  side.canvas.addEventListener('click', (ev) => {
    const w = side.world;
    if (!w) return;
    const r = side.canvas.getBoundingClientRect();
    const px = ev.clientX - r.left, py = ev.clientY - r.top;
    const pos = w.positions();
    let best = -1, bestD = 28 * 28;
    for (let i = 0; i < pos.length / 4; i++) {
      const [x, y] = side.R.project(pos[4 * i], pos[4 * i + 1], pos[4 * i + 2]);
      const d = (x - px) ** 2 + (y - py) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) toggle(best);
  });
}
addEventListener('resize', () => { for (const s of sides) s.R.resize(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { for (const s of sides) s.R.refreshColors(); });
new MutationObserver(() => { for (const s of sides) s.R.refreshColors(); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// --- the control bar: one for both ----------------------------------------------
function fillChoices() {
  for (const [id, key] of [['duelA', 'a'], ['duelB', 'b']]) {
    $(id).replaceChildren(...DATA.protocols.map((p) => new Option(p.name, p.name)));
    $(id).value = state[key];
  }
  $('duelWorld').replaceChildren(...DATA.worlds.map((w) => new Option(w.title, w.id)));
  $('duelWorld').value = state.w;
  $('duelSeed').value = String(state.s);
}
const choose = () => {
  const a = $('duelA').value, b = $('duelB').value;
  if (a === b) { $('duelStatus').textContent = 'Pick two different protocols.'; return; }
  state = { a, b, w: $('duelWorld').value, s: Math.max(1, Math.min(9999, Number.parseInt($('duelSeed').value, 10) || 1)) };
  restart();
};
for (const id of ['duelA', 'duelB', 'duelWorld', 'duelSeed']) $(id).addEventListener('change', choose);
$('duelRestart').addEventListener('click', () => restart());
$('duelDevice').addEventListener('change', updateToggle);
$('duelToggle').addEventListener('click', () => toggle(Number($('duelDevice').value)));
for (const b of document.querySelectorAll('[data-speed]')) {
  b.addEventListener('click', () => {
    speed = Number(b.dataset.speed);
    for (const o of document.querySelectorAll('[data-speed]')) o.setAttribute('aria-pressed', String(o === b));
  });
}
addEventListener('hashchange', () => { state = wanted(); fillChoices(); restart(); });

fillChoices();
restart();
requestAnimationFrame(frame);
