// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// HOPNET's module, as a page would use it (ADR-0002 items 4 and 7), in Node
// against the real WebAssembly build:
//   1. the world's surface is there and HOPNET delivers on it;
//   2. a world is the same however its advanceTo() calls are sliced, and
//      whether or not it is inspected while it runs (inspection changes nothing);
//   3. tunables() lists the glue's keys and setTunable() refuses what it must;
//      inspect() counts the ants the event log shows, and reports
//      no route while the module says it has none (M.trails);
//   4. decode(bytes) says what the native codec says for the same bytes.
// Usage: node site/hopnet/test/module.test.mjs <dir with hopnet.js> <native hopnet-web-trace>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [dir, native] = process.argv.slice(2);
if (!dir || !native) { console.error('usage: module.test.mjs <dir with hopnet.js> <native hopnet-web-trace>'); process.exit(2); }
const { default: createHOPNET } = await import(pathToFileURL(path.resolve(dir, 'hopnet.js')).href);
const M = await createHOPNET();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };

const TX_ANT = 1;  // Ev.TxAnt in the event log: [t, kind, node, peer, a, b, v]
const KIND = { 0: 'internal', 1: 'external', 2: 'backward', 3: 'notification', 4: 'error' };  // the ant's wire type: inspect()'s counter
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
      routes += info.routes.length / 5;
      for (const name of new Set([...Object.keys(info.counters), ...Object.keys(counted)])) {
        if ((info.counters[name] || 0) !== (counted[name] || 0)) miss ||= `node ${n}: ${name} ${info.counters[name]}, the log has ${counted[name]}`;
      }
    }
    if (world === 'manet' && !samples.length) {
      for (let id = ants.length - 1; id >= 0 && samples.length < 8; id--) {
        if (kept.has(ants[id]) && samples.length >= 3) continue;
        const bytes = w.antBytes(id);
        if (!bytes.length) break;  // older than the X-ray keeps (its last 512 transmissions)
        kept.add(ants[id]);
        samples.push(bytes);
      }
    }
    const out = `${stats.join(',')} ants=${w.antTransmissions()} types=${ants.join('')}`;
    w.delete();
    return { out, delivered, ants: ants.length, miss, routes };
  };
  const a = run(1 / 60, false), b = run(0.25, false), c = run(0.25, true);
  check(`${world}: HOPNET delivers (${a.delivered} packets, ${a.ants} ants in 40 s)`, a.delivered > 0 && a.ants > 0);
  check(`${world}: per-frame and 250 ms slices agree`, a.out === b.out, `${a.out.slice(0, 80)} vs ${b.out.slice(0, 80)}`);
  check(`${world}: a world inspected every slice is the same world`, b.out === c.out, `${b.out.slice(0, 80)} vs ${c.out.slice(0, 80)}`);
  check(`${world}: inspect() counts the ants the log shows, by type, on every node`, !a.miss, a.miss);
  if (M.trails) check(`${world}: the module reports routes (${a.routes})`, a.routes > 0);
  else check(`${world}: the module reports no routes (the glue does not report them yet)`, a.routes === 0);
}

// 3. The tunables contract.
{
  const w = new M.World(1, 'manet');
  const list = w.tunables();
  check('tunables() lists keys with their default inside their bounds', list.length > 0 && list.every((x) => x.min <= x.default && x.default <= x.max && x.value === x.default), JSON.stringify(list));
  const same = () => JSON.stringify(w.tunables()) === JSON.stringify(list);
  const refused = [['noSuchKey', 1], ['internalAntPeriod', 0], ['internalAntPeriod', Number.NaN], ['evaporation', 1.5], ['zoneRadius', 2.5]].filter(([k, v]) => w.setTunable(k, v));
  check('an unknown key, a value outside its bounds, half a count: refused, nothing changes', !refused.length && same(), JSON.stringify(refused));
  check('a value inside its bounds is written and read back', w.setTunable('internalAntPeriod', 2.5) && w.setTunable('zoneRadius', 3)
    && ((now) => now.internalAntPeriod === 2.5 && now.zoneRadius === 3)(Object.fromEntries(w.tunables().map((x) => [x.key, x.value]))));
  w.start();
  check('a started world takes no tunable', !w.setTunable('internalAntPeriod', 3) && w.tunables().find((x) => x.key === 'internalAntPeriod').value === 2.5);
  const info = w.inspect(0);
  check('inspect() names the control types and holds nothing', info.held === 0 && ['internal', 'external', 'backward', 'notification', 'error'].every((k) => k in info.counters), JSON.stringify(info.counters));
  w.delete();
}

// 4. decode(): the module and the native codec agree on real ants.
{
  const lines = samples.map(hex);
  const fromNative = execFileSync(native, ['--decode'], { input: lines.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n');
  const fromModule = samples.map((b) => M.decode(b));
  const kinds = [...new Set(fromModule.map((s) => KIND[JSON.parse(s).type]))].sort();
  check(`decode(): ${samples.length} messages (${kinds.join(', ')}) read the same natively and in the module`, samples.length > 0 && fromModule.every((s, i) => s === fromNative[i] && JSON.parse(s).ok), `${fromModule[0]} vs ${fromNative[0]}`);
  check('decode(): bytes that are no ant are refused', JSON.parse(M.decode(new Uint8Array([1, 2, 3]))).ok === false && JSON.parse(M.decode(new Uint8Array(32).fill(9))).ok === false);
  // An ant's time (the f64 at byte 16) is shown in whole microseconds, a long long: one that fits is
  // read, one that does not is refused, by both builds the same way. 2^63 us is 9223372036854.775808 s.
  for (const [seconds, ok, what] of [[9.21e12, true, 'just inside what microseconds can hold is read'], [9223372036854, true, 'in the last second that fits is read'],
    [9223372036855, false, 'one second past what microseconds can hold is refused'], [-9.3e12, false, 'far in the past is refused'], [1e20, false, 'far past it is refused'], [Number.NaN, false, 'that is no number is refused']]) {
    const edge = Uint8Array.from(samples[0]);
    new DataView(edge.buffer).setFloat64(16, seconds, true);
    const fromTrace = execFileSync(native, ['--decode'], { input: hex(edge) + '\n', encoding: 'utf8' }).trim();
    check(`decode(): an ant with a time ${what}, by both`, M.decode(edge) === fromTrace && JSON.parse(fromTrace).ok === ok, `${seconds}: ${M.decode(edge)} vs ${fromTrace}`);
  }
  // The native reader takes whole bytes in hex only.
  const odd = execFileSync(native, ['--decode'], { input: `${lines[0]}f\nzz\n`, encoding: 'utf8' }).trim().split('\n');
  check('--decode refuses a line that is not whole bytes in hex', odd.length === 2 && odd.every((s) => JSON.parse(s).ok === false), odd.join(' '));
}

// 5. A battery that ends inside a call of the glue. Every node gets a small one, so nodes go off
//    while they send: a node that is off sends no data and holds no packet. (The packets resume()
//    had taken out of the queue went on being sent after the node was off. The built-in worlds
//    have no such battery.)
{
  const TX_DATA = 3, NODE_DOWN = 10, NODE_UP = 11;  // TX_ANT is above
  for (const [world, seed, joules] of [['fanet', 1, 8], ['satellite', 6, 12]]) {
    const w = new M.World(seed, world);
    for (let n = 0; n < w.nodeCount(); n++) w.setBattery(n, joules + 0.37 * n);
    w.start();
    const off = new Map();  // node -> when it went off
    const emptied = new Set();  // nodes whose last frame, the one that emptied the battery, was seen
    let sentOff = 0, wentOff = 0;
    for (let t = 0.5; t <= 40; t += 0.5) {
      w.advanceTo(t);
      const ev = w.drainEvents();
      for (let i = 0; i < ev.length; i += 7) {
        const kind = ev[i + 1], node = ev[i + 2];
        if (kind === NODE_DOWN) { off.set(node, ev[i]); emptied.delete(node); wentOff++; }
        else if (kind === NODE_UP) off.delete(node);
        else if ((kind === TX_DATA || kind === TX_ANT) && off.has(node)) {
          // The frame whose transmission emptied the battery, an ant or data, is logged after the
          // NodeDown it caused: that one frame, and no data frame after it.
          if (ev[i] === off.get(node) && !emptied.has(node)) emptied.add(node);
          else if (kind === TX_DATA) sentOff++;
        }
      }
    }
    let heldOff = 0;
    for (const node of off.keys()) heldOff += w.inspect(node).held;
    w.delete();
    check(`${world} on small batteries: ${wentOff} nodes went off, none sent data or held a packet while off`,
      wentOff > 0 && sentOff === 0 && heldOff === 0, `${sentOff} data frames sent and ${heldOff} packets held by nodes that were off`);
  }
}

console.log(failed ? `hopnet module: FAIL (${failed})` : 'hopnet module: PASS');
process.exit(failed ? 1 : 0);
