// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// ARA's module, as a page would use it (ADR-0002 items 4 and 7), in Node
// against the real WebAssembly build:
//   1. the world's surface is there and ARA delivers on it;
//   2. a world is the same however its advanceTo() calls are sliced, and
//      whether or not it is inspected while it runs (inspection changes nothing);
//   3. tunables() lists the glue's keys and setTunable() refuses what it must;
//      routes are reported exactly when the module says so (M.trails);
//   4. decode(bytes) says what the native codec says for the same bytes.
// Usage: node site/ara/test/module.test.mjs <dir with ara.js> <native ara-web-trace>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [dir, native] = process.argv.slice(2);
if (!dir || !native) { console.error('usage: module.test.mjs <dir with ara.js> <native ara-web-trace>'); process.exit(2); }
const { default: createARA } = await import(pathToFileURL(path.resolve(dir, 'ara.js')).href);
const M = await createARA();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };

const TX_ANT = 1;  // Ev.TxAnt in the event log: [t, kind, node, peer, a, b, v]
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// 1 and 2. Every scenario builds; three of them run to 40 s four ways.
const scenarios = Array.from(M.scenarios());
check('every built-in scenario builds a world', scenarios.length > 0 && scenarios.every((s) => { const w = new M.World(1, s); const ok = w.nodeCount() > 1; w.delete(); return ok; }), scenarios.join(' '));
// (The constructor returns null for it, so `new` hands back an object with no world behind it.)
check('an unknown scenario builds no world', (() => { try { new M.World(1, 'no-such-world').nodeCount(); return false; } catch { return true; } })());
const samples = [];
for (const world of ['manet', 'mesh', 'satellite']) {
  const run = (slice, inspect) => {
    const w = new M.World(3, world);
    w.start();
    const ants = [];
    const drain = () => {
      const ev = w.drainEvents();
      for (let i = 0; i < ev.length; i += 7) if (ev[i + 1] === TX_ANT) ants.push(ev[i + 4]);
      if (inspect) for (let n = 0; n < w.nodeCount(); n++) w.inspect(n);
    };
    for (let k = 1; k * slice < 40; k++) { w.advanceTo(k * slice); drain(); }
    w.advanceTo(40);
    drain();
    const stats = Array.from(w.flowStats());
    let delivered = 0;
    for (let i = 0; i < stats.length; i += 5) delivered += stats[i + 3];
    const sent = Object.values(w.inspect(0).counters).reduce((a, b) => a + b, 0);
    if (world === 'manet' && !samples.length) for (let id = Math.max(0, ants.length - 6); id < ants.length; id++) samples.push(w.antBytes(id));
    const out = `${stats.join(',')} ants=${w.antTransmissions()} types=${ants.join('')}`;
    w.delete();
    return { out, delivered, ants: ants.length, sent };
  };
  const a = run(1 / 60, false), b = run(0.25, false), c = run(0.25, true);
  check(`${world}: ARA delivers (${a.delivered} packets, ${a.ants} ants in 40 s)`, a.delivered > 0 && a.ants > 0);
  check(`${world}: per-frame and 250 ms slices agree`, a.out === b.out, `${a.out.slice(0, 80)} vs ${b.out.slice(0, 80)}`);
  check(`${world}: a world inspected every slice is the same world`, b.out === c.out, `${b.out.slice(0, 80)} vs ${c.out.slice(0, 80)}`);
}

// 3. The tunables contract.
{
  const w = new M.World(1, 'manet');
  const list = w.tunables();
  check('tunables() lists keys with their default inside their bounds', list.length > 0 && list.every((x) => x.min <= x.default && x.default <= x.max && x.value === x.default), JSON.stringify(list));
  const same = () => JSON.stringify(w.tunables()) === JSON.stringify(list);
  const refused = [['noSuchKey', 1], ['evaporationRate', 1.5], ['evaporationRate', Number.NaN], ['evaporationPeriod', 0], ['statisticalPathSelection', 0.5]].filter(([k, v]) => w.setTunable(k, v));
  check('an unknown key, a value outside its bounds, half a switch: refused, nothing changes', !refused.length && same(), JSON.stringify(refused));
  check('a value inside its bounds is written and read back', w.setTunable('evaporationRate', 0.2) && w.setTunable('statisticalPathSelection', 1)
    && ((now) => now.evaporationRate === 0.2 && now.statisticalPathSelection === 1)(Object.fromEntries(w.tunables().map((x) => [x.key, x.value]))));
  w.start();
  check('a started world takes no tunable', !w.setTunable('evaporationRate', 0.3) && w.tunables().find((x) => x.key === 'evaporationRate').value === 0.2);
  const info = w.inspect(0);
  check('inspect() names the control types and holds nothing', info.held === 0 && 'fant' in info.counters && 'bant' in info.counters, JSON.stringify(info.counters));
  w.delete();
}

// 3b. Routes follow the pinned core: reported only when it has const readers (swarm-routing/ARA#346).
{
  const w = new M.World(3, 'mesh');
  w.start();
  w.advanceTo(40);
  let routes = 0, wrong = '';
  for (let n = 0; n < w.nodeCount(); n++) {
    const info = w.inspect(n);
    const r = info.routes;
    const taken = new Map();  // destination -> the sum of its routes' chances
    for (let k = 0; k < r.length; k += 5) {
      routes++;
      if (!(r[k + 2] >= 0 && r[k + 2] <= 1) || !(r[k + 3] > 0) || info.labels[r[k + 4]] !== 'trail') wrong ||= `node ${n}: ${Array.from(r.slice(k, k + 5))}`;
      taken.set(r[k], (taken.get(r[k]) || 0) + r[k + 2]);
    }
    for (const [dest, sum] of taken) if (Math.abs(sum - 1) > 1e-9) wrong ||= `node ${n}: the chances toward ${dest} add up to ${sum}`;
  }
  if (M.trails) check(`the module reports routes: ${routes} trails in the mesh, each a pheromone above zero, one hop taken per destination`, routes > 0 && !wrong, wrong);
  else check('the module reports no routes (the pinned core has no const readers)', routes === 0);
  w.delete();
}

// 4. decode(): the module and the native codec agree on real ants.
{
  const lines = samples.map(hex);
  const fromNative = execFileSync(native, ['--decode'], { input: lines.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n');
  const fromModule = samples.map((b) => M.decode(b));
  check(`decode(): ${samples.length} ants read the same natively and in the module`, samples.length > 0 && fromModule.every((s, i) => s === fromNative[i] && JSON.parse(s).ok), `${fromModule[0]} vs ${fromNative[0]}`);
  check('decode(): bytes that are no ant are refused', JSON.parse(M.decode(new Uint8Array([1, 2, 3]))).ok === false);
}

console.log(failed ? `ara module: FAIL (${failed})` : 'ara module: PASS');
process.exit(failed ? 1 : 0);
