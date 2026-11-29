// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Termite's module, as a page would use it (ADR-0002 items 4 and 7), in Node
// against the real WebAssembly build:
//   1. the world's surface is there and Termite delivers on it;
//   2. a world is the same however its advanceTo() calls are sliced, and
//      whether or not it is inspected while it runs (inspection changes nothing);
//   3. tunables() lists the glue's keys and setTunable() refuses what it must;
//      inspect() counts the control packets the event log shows, and reports
//      no route while the module says it has none (M.trails);
//   4. decode(bytes) says what the native codec says for the same bytes.
// Usage: node site/termite/test/module.test.mjs <dir with termite.js> <native termite-web-trace>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [dir, native] = process.argv.slice(2);
if (!dir || !native) { console.error('usage: module.test.mjs <dir with termite.js> <native termite-web-trace>'); process.exit(2); }
const { default: createTermite } = await import(pathToFileURL(path.resolve(dir, 'termite.js')).href);
const M = await createTermite();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };

const TX_ANT = 1;  // Ev.TxAnt in the event log: [t, kind, node, peer, a, b, v]
const KIND = { 2: 'hello', 3: 'seed', 4: 'rreq', 5: 'rrep' };  // the header's type byte: inspect()'s counter
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// 1 and 2. Every scenario builds; three of them run to 40 s four ways.
const scenarios = Array.from(M.scenarios());
check('every built-in scenario builds a world', scenarios.length > 0 && scenarios.every((s) => { const w = new M.World(1, s); const ok = w.nodeCount() > 1; w.delete(); return ok; }), scenarios.join(' '));
// (The constructor returns null for it, so `new` hands back an object with no world behind it.)
check('an unknown scenario builds no world', (() => { try { new M.World(1, 'no-such-world').nodeCount(); return false; } catch { return true; } })());
const samples = [];  // real control messages, at least one of each kind the run sent
for (const world of ['manet', 'mesh', 'satellite']) {
  const run = (slice, inspect) => {
    const w = new M.World(3, world);
    w.start();
    const ants = [];
    const sent = new Map();  // node -> counter name -> messages, from the event log
    const kept = new Set();
    const drain = () => {
      const ev = w.drainEvents();
      for (let i = 0; i < ev.length; i += 7) {
        if (ev[i + 1] !== TX_ANT) continue;
        const name = KIND[ev[i + 4]];
        ants.push(ev[i + 4]);
        const mine = sent.get(ev[i + 2]) || sent.set(ev[i + 2], {}).get(ev[i + 2]);
        mine[name] = (mine[name] || 0) + 1;
      }
      if (inspect) for (let n = 0; n < w.nodeCount(); n++) w.inspect(n);
    };
    for (let k = 1; k * slice < 40; k++) { w.advanceTo(k * slice); drain(); }
    w.advanceTo(40);
    drain();
    const stats = Array.from(w.flowStats());
    let delivered = 0;
    for (let i = 0; i < stats.length; i += 5) delivered += stats[i + 3];
    // inspect() against the log, node by node, every name either side has.
    let miss = '', routes = 0;
    for (let n = 0; n < w.nodeCount(); n++) {
      const info = w.inspect(n), counted = sent.get(n) || {};
      // Each route is a cell of the core's table: pheromone inside the core's floor and ceiling
      // (Config's defaults: 0.1 and 10000), toward another node, with no chance stated.
      const r = info.routes;
      routes += r.length / 5;
      for (let k = 0; k < r.length; k += 5) {
        if (!(r[k + 3] >= 0.1 && r[k + 3] <= 10000) || r[k + 2] !== 0 || info.labels[r[k + 4]] !== 'trail' || r[k] === n || r[k + 1] === n) miss ||= `node ${n}: route ${Array.from(r.slice(k, k + 5))}`;
      }
      for (const name of new Set([...Object.keys(info.counters), ...Object.keys(counted)])) {
        if ((info.counters[name] || 0) !== (counted[name] || 0)) miss ||= `node ${n}: ${name} ${info.counters[name]}, the log has ${counted[name]}`;
      }
    }
    if (world === 'manet' && !samples.length) {
      for (let id = ants.length - 1; id >= 0 && samples.length < 8; id--) {
        if (kept.has(ants[id]) && samples.length >= 3) continue;
        kept.add(ants[id]);
        samples.push(w.antBytes(id));
      }
    }
    const out = `${stats.join(',')} ants=${w.antTransmissions()} types=${ants.join('')}`;
    w.delete();
    return { out, delivered, ants: ants.length, miss, routes };
  };
  const a = run(1 / 60, false), b = run(0.25, false), c = run(0.25, true);
  check(`${world}: Termite delivers (${a.delivered} packets, ${a.ants} control packets in 40 s)`, a.delivered > 0 && a.ants > 0);
  check(`${world}: per-frame and 250 ms slices agree`, a.out === b.out, `${a.out.slice(0, 80)} vs ${b.out.slice(0, 80)}`);
  check(`${world}: a world inspected every slice is the same world`, b.out === c.out, `${b.out.slice(0, 80)} vs ${c.out.slice(0, 80)}`);
  check(`${world}: inspect() counts the control packets the log shows, by type, on every node`, !a.miss, a.miss);
  check(`${world}: the module reports the table's cells as routes (${a.routes})`, M.trails && a.routes > 0);
}

// 3. The tunables contract.
{
  const w = new M.World(1, 'manet');
  const list = w.tunables();
  check('tunables() lists keys with their default inside their bounds', list.length > 0 && list.every((x) => x.min <= x.default && x.default <= x.max && x.value === x.default), JSON.stringify(list));
  const same = () => JSON.stringify(w.tunables()) === JSON.stringify(list);
  const refused = [['noSuchKey', 1], ['rreqTimeout', 0], ['rreqTimeout', Number.NaN], ['sensitivity', 101], ['decayRate', -1]].filter(([k, v]) => w.setTunable(k, v));
  check('an unknown key, a value outside its bounds: refused, nothing changes', !refused.length && same(), JSON.stringify(refused));
  check('a value inside its bounds is written and read back', w.setTunable('rreqTimeout', 2.5) && w.setTunable('sensitivity', 3)
    && ((now) => now.rreqTimeout === 2.5 && now.sensitivity === 3)(Object.fromEntries(w.tunables().map((x) => [x.key, x.value]))));
  w.start();
  check('a started world takes no tunable', !w.setTunable('rreqTimeout', 3) && w.tunables().find((x) => x.key === 'rreqTimeout').value === 2.5);
  const info = w.inspect(0);
  check('inspect() names the control types and holds nothing', info.held === 0 && ['hello', 'seed', 'rreq', 'rrep'].every((k) => k in info.counters), JSON.stringify(info.counters));
  w.delete();
}

// 4. decode(): the module and the native codec agree on real control packets.
{
  const lines = samples.map(hex);
  const fromNative = execFileSync(native, ['--decode'], { input: lines.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n');
  const fromModule = samples.map((b) => M.decode(b));
  const kinds = [...new Set(fromModule.map((s) => KIND[JSON.parse(s).type]))].sort();
  check(`decode(): ${samples.length} messages (${kinds.join(', ')}) read the same natively and in the module`, samples.length > 0 && fromModule.every((s, i) => s === fromNative[i] && JSON.parse(s).ok), `${fromModule[0]} vs ${fromNative[0]}`);
  check('decode(): bytes that are no Termite header are refused', JSON.parse(M.decode(new Uint8Array([1, 2, 3]))).ok === false && JSON.parse(M.decode(new Uint8Array(23).fill(9))).ok === false);
}

console.log(failed ? `termite module: FAIL (${failed})` : 'termite module: PASS');
process.exit(failed ? 1 : 0);
