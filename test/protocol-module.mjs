// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// A protocol's module, as a page would use it (ADR-0002 items 4 and 7), in
// Node against the real WebAssembly build. One test for every protocol; what
// differs is the description site/<name>/test/module.test.mjs hands it:
//   1. the world's surface is there and the protocol delivers on it;
//   2. a world is the same however its advanceTo() calls are sliced, and
//      whether or not it is inspected while it runs (inspection changes nothing);
//   3. tunables() lists the glue's keys and setTunable() refuses what it must;
//      inspect() counts the control messages the event log shows, and reports
//      routes exactly when the module says so (M.trails), each one valid;
//   4. decode(bytes) says what the native codec says for the same bytes;
//   5. where the description names small batteries: a node whose battery ends
//      inside a call of the glue sends no data and holds no packet while off.
//
// The description:
//   name       the protocol, as its module is named: BeeAdHoc -> beeadhoc.js, createBeeAdHoc
//   kinds      { wire type: inspect()'s counter name }: the `a` of a TxAnt row of the event log
//   kindField  the field of decode()'s JSON that holds the wire type
//   decoded    the kinds decode() must be shown on real messages of (left out: every kind)
//   control    what its control messages are called, in the plural ("ants")
//   routes     (node, info) => '' or what is wrong with inspect()'s routes on that node
//   routesAre  what a valid route is, for the check's name; noRoutes: why a module may report
//              none (left out: it must report them)
//   tunables   { refused: [[key, value]...], refusedAre, written: [[key, value], [key, value]], late }
//   notControl [Uint8Array...] that decode() must refuse; notControlAre: what they are not
//   edges      (optional) [[what, ok, (DataView of a real message's bytes) => void]...]: the message with one value
//              changed, and whether decode() reads it
//   batteries  [[world, seed, joules]...] (optional)
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const TX_ANT = 1, TX_DATA = 3, NODE_DOWN = 10, NODE_UP = 11;  // Ev in the event log: [t, kind, node, peer, a, b, v]
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function moduleTest(spec) {
  const file = spec.name.toLowerCase();
  const [dir, native] = process.argv.slice(2);
  if (!dir || !native) { console.error(`usage: module.test.mjs <dir with ${file}.js> <native ${file}-web-trace>`); process.exit(2); }
  const { default: create } = await import(pathToFileURL(path.resolve(dir, `${file}.js`)).href);
  const M = await create();
  let failed = 0;
  const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };
  const { kinds, control } = spec;

  // 1 and 2. Every scenario builds; three of them run to 40 s three ways.
  const scenarios = Array.from(M.scenarios());
  check('every built-in scenario builds a world', scenarios.length > 0 && scenarios.every((s) => { const w = new M.World(1, s); const ok = w.nodeCount() > 1; w.delete(); return ok; }), scenarios.join(' '));
  // (The constructor returns null for it, so `new` hands back an object with no world behind it.)
  check('an unknown scenario builds no world', (() => { try { new M.World(1, 'no-such-world').nodeCount(); return false; } catch { return true; } })());
  const samples = [];  // real control messages, at least one of each kind the run sent: { bytes, type }
  for (const world of ['manet', 'mesh', 'satellite']) {
    const run = (slice, inspect) => {
      const w = new M.World(3, world);
      w.start();
      const ants = [];
      const sent = new Map();  // node -> counter name -> messages, from the event log
      const drain = () => {
        const ev = w.drainEvents();
        for (let i = 0; i < ev.length; i += 7) {
          if (ev[i + 1] !== TX_ANT) continue;
          const name = kinds[ev[i + 4]];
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
      // inspect() against the log, node by node, every name either side has; and its routes.
      let miss = '', routes = 0;
      for (let n = 0; n < w.nodeCount(); n++) {
        const info = w.inspect(n), counted = sent.get(n) || {};
        routes += info.routes.length / 5;
        miss ||= spec.routes(n, info);
        for (const name of new Set([...Object.keys(info.counters), ...Object.keys(counted)])) {
          if ((info.counters[name] || 0) !== (counted[name] || 0)) miss ||= `node ${n}: ${name} ${info.counters[name]}, the log has ${counted[name]}`;
        }
      }
      if (world === 'manet' && !samples.length) {
        // One of each kind first (the newest the X-ray still keeps: its last 512
        // transmissions), then the newest of any kind, up to eight.
        const newest = [], seen = new Set();
        for (let id = ants.length - 1; id >= 0 && w.antBytes(id).length; id--) newest.push(id);
        const take = newest.filter((id) => !seen.has(ants[id]) && seen.add(ants[id]));
        for (const id of newest) if (take.length < 8 && !take.includes(id)) take.push(id);
        for (const id of take) samples.push({ bytes: w.antBytes(id), type: ants[id] });
      }
      const out = `${stats.join(',')} ants=${w.antTransmissions()} types=${ants.join('')}`;
      w.delete();
      return { out, delivered, ants: ants.length, miss, routes };
    };
    // Per frame, in 250 ms slices, in 250 ms slices inspected each time, and in one step to 40 s.
    const runs = { 'per frame': run(1 / 60, false), '250 ms': run(0.25, false), '250 ms, inspected': run(0.25, true), 'one step': run(40, false) };
    const a = runs['per frame'];
    check(`${world}: ${spec.name} delivers (${a.delivered} packets, ${a.ants} ${control} in 40 s)`, a.delivered > 0 && a.ants > 0);
    for (const [name, r] of Object.entries(runs)) {
      if (r !== a) check(`${world}: ${name} is the same world as per frame`, r.out === a.out, `${a.out.slice(0, 80)} vs ${r.out.slice(0, 80)}`);
      check(`${world}, ${name}: inspect() counts the ${control} the log shows, by type, and ${spec.routesAre}, on every node`, !r.miss, r.miss);
      if (M.trails) check(`${world}, ${name}: the module reports routes (${r.routes})`, r.routes > 0);
      else check(`${world}, ${name}: the module reports no routes (${spec.noRoutes || 'which this protocol must'})`, !!spec.noRoutes && r.routes === 0);
    }
  }

  // 3. The tunables contract.
  {
    const { refused, refusedAre, written, late } = spec.tunables;
    const w = new M.World(1, 'manet');
    const list = w.tunables();
    check('tunables() lists keys with their default inside their bounds', list.length > 0 && list.every((x) => x.min <= x.default && x.default <= x.max && x.value === x.default), JSON.stringify(list));
    // What the experiment page builds its form from (#432): each key says what its value is.
    check('tunables() says each value\'s kind (number, count or switch)', list.every((x) => ['number', 'count', 'switch'].includes(x.kind)
      && (x.kind !== 'switch' || (x.min === 0 && x.max === 1)) && (x.kind !== 'count' || Number.isInteger(x.default))), JSON.stringify(list));
    // Each refused write on its own: it returns false and changes nothing, so a later write cannot hide it.
    const taken = refused.filter(([k, v]) => {
      const before = JSON.stringify(w.tunables());
      return w.setTunable(k, v) || JSON.stringify(w.tunables()) !== before;
    });
    check(`${refusedAre}: refused, nothing changes`, !taken.length && JSON.stringify(w.tunables()) === JSON.stringify(list), JSON.stringify(taken));
    const now = () => Object.fromEntries(w.tunables().map((x) => [x.key, x.value]));
    check('a value inside its bounds is written and read back', written.every(([k, v]) => w.setTunable(k, v)) && written.every(([k, v]) => now()[k] === v), JSON.stringify(now()));
    w.start();
    check('a started world takes no tunable', !w.setTunable(written[0][0], late) && now()[written[0][0]] === written[0][1]);
    const info = w.inspect(0);
    check('inspect() names the control types and holds nothing', info.held === 0 && Object.values(kinds).every((k) => k in info.counters), JSON.stringify(info.counters));
    w.delete();
  }

  // 4. decode(): the module and the native codec agree on real control messages.
  {
    const lines = samples.map((s) => hex(s.bytes));
    const fromNative = execFileSync(native, ['--decode'], { input: lines.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n');
    const fromModule = samples.map((s) => M.decode(s.bytes));
    // A kind counts only where decode() names the type the event log sent it as.
    const found = [...new Set(fromModule.filter((s, i) => JSON.parse(s)[spec.kindField] === samples[i].type).map((s) => kinds[JSON.parse(s)[spec.kindField]]))]
      .sort((x, y) => x.localeCompare(y));
    check(`decode(): every message is read as the type it was sent as`, fromModule.every((s, i) => JSON.parse(s)[spec.kindField] === samples[i].type),
      fromModule.map((s, i) => `${JSON.parse(s)[spec.kindField]}/${samples[i].type}`).join(' '));
    check(`decode(): ${samples.length} messages (${found.join(', ')}) read the same natively and in the module`, samples.length > 0 && fromModule.every((s, i) => s === fromNative[i] && JSON.parse(s).ok), `${fromModule[0]} vs ${fromNative[0]}`);
    // Every kind the description names must be among them: a change in the traffic must not
    // quietly drop a decoder's case.
    const need = spec.decoded || Object.values(kinds);
    check(`decode(): the messages cover ${need.join(', ')}`, need.every((k) => found.includes(k)), `only ${found.join(', ')}`);
    check(`decode(): bytes that are ${spec.notControlAre} are refused`, spec.notControl.every((bytes) => JSON.parse(M.decode(bytes)).ok === false));
    // The native reader takes whole bytes in hex only. The control is a real message; the bad lines are that
    // message with one more digit, and with one 00 byte written 0z (an unchecked reader would read it as 00).
    const at = [...lines[0].matchAll(/00/g)].map((m) => m.index).find((i) => i % 2 === 0);
    const bad = [`${lines[0]}f`, at === undefined ? '' : lines[0].slice(0, at) + '0z' + lines[0].slice(at + 2)];
    const read = execFileSync(native, ['--decode'], { input: [lines[0], ...bad].join('\n') + '\n', encoding: 'utf8' }).trim().split('\n').map((s) => JSON.parse(s).ok);
    check('--decode reads a real message and refuses it with one digit more, or with a byte that is not hex', at !== undefined && read.join() === 'true,false,false', `${read.join()} (00 at ${at})`);
    // A real message with one value at an edge of what the page can show: read or refused, by both the same way.
    for (const [what, ok, edit] of spec.edges || []) {
      const bytes = Uint8Array.from(samples[0].bytes);
      edit(new DataView(bytes.buffer));
      const fromTrace = execFileSync(native, ['--decode'], { input: hex(bytes) + '\n', encoding: 'utf8' }).trim();
      check(`decode(): ${what}, by both`, M.decode(bytes) === fromTrace && JSON.parse(fromTrace).ok === ok, `${M.decode(bytes)} vs ${fromTrace}`);
    }
  }

  // 5. A battery that ends inside a call of the glue. Every node gets a small one, so nodes go off
  //    while they send: a node that is off sends no data and holds no packet. (Both happened: the
  //    packets a glue had taken out of its queue went on being sent, and a packet was queued after
  //    the control message sent for it had emptied the battery. The built-in worlds have no such battery.)
  for (const [world, seed, joules] of spec.batteries || []) {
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
          // The frame whose transmission emptied the battery, control or data, is logged after the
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

  console.log(failed ? `${file} module: FAIL (${failed})` : `${file} module: PASS`);
  process.exit(failed ? 1 : 0);
}
