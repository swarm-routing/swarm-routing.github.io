// Experiment mode's promises (#99), checked in Node against the real WASM core
// and against swarm-routing/ns3-tools' statistics:
//   1. the page's mean and 95 % interval are stats_util.py's. The expected
//      numbers below were produced by RUNNING stats_util.t975 and
//      stats_util.t_ci (ns3-tools at the commit named below) on the data sets
//      in this file, and are committed, so this test needs no ns3-tools
//      checkout. With NS3_TOOLS=<checkout> it also runs that Python on the same
//      data and requires the same agreement. Tolerance: 1e-12 relative (both
//      sides are IEEE doubles through the same formula; the last bits may differ
//      in the square).
//   2. the verdict is "within noise" whenever the interval contains zero;
//   3. determinism: the same experiment run twice gives a byte-identical CSV,
//      and its link decodes back to the same experiment;
//   4. the CSV's header names the world, the seeds, the core, the site build
//      and the teaching-radio caveat;
//   5. hello transmissions and every other ant's are counted apart, as the event log has them;
//   6. the ns-3 kit is the same experiment: both arms, every seed, paired (its run.sh is run
//      here against a stand-in ns-3; with NS3_TOOLS the real ns3-tool reads what it wrote);
//   7. a world changed in free play (#588) is the same world from its link, on every seed, and a
//      link that does not hold one is refused with its reason.
// Usage: node web/test/experiment.test.mjs <assembled-site-root>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
if (!root) { console.error('usage: experiment.test.mjs <site-root>'); process.exit(2); }
const url = (p) => pathToFileURL(path.resolve(root, p)).href;
const { default: createAntHocNet } = await import(url('anthocnet.js'));
const lib = await import(url('js/experiment-lib.js'));
const { PROTOCOL } = await import(url('js/protocol.js'));
const M = await createAntHocNet();
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };
const TOL = 1e-12;
const close = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= TOL * Math.max(1, Math.abs(a), Math.abs(b)));

// --- 1. the statistics ---------------------------------------------------------------
// Paired per-seed samples (changed, default); the statistics are taken on changed - default.
const SETS = {
  twenty: [
    [91.2, 88.4, 95.1, 79.9, 90.3, 85.7, 93.3, 87.0, 96.4, 82.5, 89.9, 91.8, 84.2, 94.6, 86.1, 90.7, 92.5, 83.9, 88.8, 97.0],
    [89.5, 88.9, 93.0, 81.1, 88.7, 86.2, 91.4, 87.3, 94.9, 80.2, 90.4, 89.6, 85.0, 92.1, 86.6, 88.2, 91.9, 84.4, 87.1, 95.8],
  ],
  three: [[1.5, 2.25, 0.125], [1.0, 2.5, 0.5]],
  fortyfive: [Array.from({ length: 45 }, (_, k) => ((k * 37) % 101) / 7), Array.from({ length: 45 }, (_, k) => ((k * 53) % 97) / 9)],
  one: [[2.0], [0.5]],
};
// Produced by stats_util.py of swarm-routing/ns3-tools at ab3374e (see the header): [mean, halfwidth].
const EXPECTED = {"twenty": [0.85, 0.6074636105410578], "three": [-0.041666666666666664, 1.1756940820863129], "fortyfive": [1.9368606701940037, 1.4628454881642068], "one": [1.5, null]};
const T975 = {"1": 12.706, "2": 4.303, "19": 2.093, "30": 2.042, "35": 2.03, "44": 2.0152727272727273, "99": 1.9842424242424241, "120": 1.98, "500": 1.9647999999999999};   // stats_util.t975(df) for these df

for (const [df, want] of Object.entries(T975)) check(`t975(${df}) = ${want}`, close(lib.t975(Number(df)), want), String(lib.t975(Number(df))));
for (const [name, [a, b]] of Object.entries(SETS)) {
  const s = lib.summary(lib.paired(a, b)), [mean, half] = EXPECTED[name];
  check(`${name}: mean and half-width equal stats_util.t_ci`, close(s.mean, mean) && close(s.half, half), `${s.mean} ± ${s.half} vs ${mean} ± ${half}`);
}
if (process.env.NS3_TOOLS) {
  const py = 'import json,sys\nsys.path.insert(0, sys.argv[1])\nimport stats_util as s\nd = json.loads(sys.argv[2])\n'
    + 'print(json.dumps({"ci": {k: list(s.t_ci([x - y for x, y in zip(a, b)])) for k, (a, b) in d["sets"].items()}, "t": {str(n): s.t975(n) for n in d["df"]}}))';
  const out = JSON.parse(execFileSync('python3', ['-c', py, path.join(process.env.NS3_TOOLS, 'python/ns3_tool'), JSON.stringify({ sets: SETS, df: Object.keys(T975).map(Number) })], { encoding: 'utf8' }));
  let same = Object.entries(out.t).every(([df, v]) => close(lib.t975(Number(df)), v));
  for (const [name, [a, b]] of Object.entries(SETS)) { const s = lib.summary(lib.paired(a, b)); same = same && close(s.mean, out.ci[name][0]) && close(s.half, out.ci[name][1]); }
  check('the same numbers from stats_util.py, run now from NS3_TOOLS', same, JSON.stringify(out));
} else console.log('skip the live stats_util.py run (set NS3_TOOLS=<ns3-tools checkout>); the committed numbers were checked');
check('a missing side drops the pair', lib.paired([1, null, 3], [0.5, 2, null]).join() === '0.5');

// --- 2. the verdict ----------------------------------------------------------------------
const v = (lo, hi, up) => lib.verdict({ half: (hi - lo) / 2, lo, hi }, up);
check('interval across zero is within noise, either direction', v(-1, 2, true) === 'noise' && v(-1, 2, false) === 'noise');
check('an interval that touches zero is within noise', v(0, 2, true) === 'noise' && v(-2, 0, false) === 'noise' && v(0, 0, true) === 'noise');
check('above zero: better when higher is better, worse when lower is', v(0.1, 2, true) === 'better' && v(0.1, 2, false) === 'worse');
check('below zero: worse when higher is better, better when lower is', v(-2, -0.1, true) === 'worse' && v(-2, -0.1, false) === 'better');
check('no interval, no verdict', lib.verdict(lib.summary([1]), true) === 'none');

// --- 3. determinism, and the link --------------------------------------------------------
const meta = JSON.parse(fs.readFileSync(path.join(root, 'config-fields.json'), 'utf8'));
const worlds = Array.from(M.scenarios());
const spec = lib.checkSpec({ world: 'manet', param: 'helloInterval', values: [0.5, 2], seeds: [1, 20], time: 20 }, meta, worlds);
const PIN = `swarm-routing/AntHocNet@${'c'.repeat(40)}`;
const info = { pin: { id: PIN, tag: 'v9.9.9' }, core: 'abc123', build: 'f'.repeat(40), caveat: 'Teaching radio: unit disk.' };
const once = () => {
  const cells = [null, ...spec.values].map((value) => lib.seedList(spec).map((seed) => lib.runWorld(M, spec.world, seed, value === null ? {} : lib.configOf(spec, value), spec.time, PROTOCOL.antKind)));
  return lib.toCsv(spec, meta, cells, info);
};
const a = once(), b = once();
check('the same experiment twice gives a byte-identical CSV', a === b && a.length > 2000, `${a.length} vs ${b.length} bytes`);
const rows = a.split('\n').filter((l) => l && !l.startsWith('#'));
check('one row per arm and seed, after one header row', rows.length === 1 + 3 * 20, String(rows.length));
check('a changed value changes what the core does', rows.some((r) => r.startsWith('changed,') && r.split(',').slice(11).some((d) => d !== '' && Number(d) !== 0)));
const back = lib.fromHash(lib.toHash(spec, PIN, 'abcdef012345'), meta, worlds);
check('the link decodes back to the same experiment', JSON.stringify(back) === JSON.stringify({ spec, core: PIN, run: 'abcdef012345' }), JSON.stringify(back));
check('a link made before the run build was in it still opens', JSON.stringify(lib.fromHash(lib.toHash(spec, PIN), meta, worlds)) === JSON.stringify({ spec, core: PIN, run: '' }));
check('a link with an unknown field, world or too few seeds is refused',
  !lib.fromHash('#w=manet&p=nope&v=1', meta, worlds) && !lib.fromHash('#w=mars&p=alpha&v=0.5', meta, worlds) && !lib.fromHash('#w=manet&p=alpha&v=0.5&seeds=1-5', meta, worlds));
const tryOn = (over) => lib.checkSpec({ world: 'manet', param: 'helloInterval', values: [0.5], seeds: [1, 20], time: 20, ...over }, meta, worlds);
check('seeds past the safe integers are refused (2^53 + 1 is 2^53: the seeds would repeat)', tryOn({}) && !tryOn({ seeds: [2 ** 53, 2 ** 53 + 20] }));
check('a time value the ns-3 kit cannot say in whole milliseconds is refused', tryOn({ values: [0.001] }) && tryOn({ values: [0.25] }) && !tryOn({ values: [0.0001] }) && !tryOn({ values: [0.0015] }));
check('every suggested time value is one the kit can say', meta.fields.filter((f) => f.kind === 'time').every((f) => lib.suggest(f).every(lib.wholeMs)));
check('a bool field is tried at its other value', lib.suggest(lib.fieldOf(meta, 'enableProactive')).join() === '0');

// --- the Worker answers its two messages and no other name --------------------------------
// A message's type is never used as a method name: 'toString' or 'constructor'
// reach nothing, throw nothing and are not answered.
{
  const posted = [];
  globalThis.self = { postMessage: (m) => posted.push(m) };
  await import(url('js/experiment-worker.js'));
  let threw = '';
  for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty', undefined]) {
    try { globalThis.self.onmessage({ data: { type, id: 1 } }); } catch (e) { threw += `${String(type)}: ${e.message}; `; }
  }
  await new Promise((r) => setTimeout(r, 50));
  check('the Worker runs no handler for a message type it does not know', !threw && !posted.length, threw + JSON.stringify(posted));
  const kitSpec = { ...spec, time: 10 };
  globalThis.self.onmessage({ data: { type: 'kit', id: 2, spec: kitSpec, seeds: [spec.seeds[0]] } });
  for (let n = 0; n < 200 && !posted.length; n++) await new Promise((r) => setTimeout(r, 50));
  check('and still answers a kit message', posted.length === 1 && posted[0].type === 'kit' && posted[0].id === 2 && posted[0].seed === spec.seeds[0] && posted[0].snap.samples.length > 0, JSON.stringify(posted).slice(0, 300));
}

// --- 7. a world changed in free play (#588) -------------------------------------------------
{
  const ed = await import(url('js/edits.js'));
  const parsed = (x) => ed.parseEdits(x);
  const made = [ed.edit('b', 0, 120.52, 300), ed.edit('m', 3.004, 7, 40, 80.26), ed.edit('d', 8, 3), ed.edit('f', 9.5, 30, 4), ed.edit('u', 12, 3)];
  const x = ed.editsText(made);
  check('changes as text, and back', x === '1_b0,120.5,300_m3,7,40,80.3_d8,3_f9.5,30,4_u12,3' && JSON.stringify(parsed(x).edits) === JSON.stringify(made), x);
  check('moves of one device within a second are one', ed.withEdit([ed.edit('m', 1, 2, 5, 5)], ed.edit('m', 1.5, 2, 9, 9)).length === 1
    && ed.withEdit([ed.edit('m', 1, 2, 5, 5)], ed.edit('m', 2.5, 2, 9, 9)).length === 2 && ed.withEdit([ed.edit('m', 1, 2, 5, 5)], ed.edit('m', 1.5, 3, 9, 9)).length === 2);
  const wrong = { version: ['2_d1,3'], size: ['1' + '_d1,3'.repeat(ed.EDIT_LIMITS.count + 1), 'd'.repeat(ed.EDIT_LIMITS.chars + 1), '1_d591,3'],
    form: ['x', '1', '1_', '1_z1,3', '1_d1', '1_d1,3,4', '1_d1,3.5', '1_m1,3,4', '1_d5,3_d4,3', '0_d1,3', '1_d-1,3', '1_d1,-3', '1_dNaN,3', '1_m1,3,-4,5', '1_m1,3,4,5,6,7', '1_b1,5,5,5', '1_d1e2,3', '1_constructor1,3', '1_d1,3 '] };
  for (const [why, texts] of Object.entries(wrong)) for (const s of texts) check(`refused (${why}): ${s.slice(0, 24)}`, parsed(s).error === why, JSON.stringify(parsed(s)));
  const fits = (world, s) => { const w = new M.World(1, world); try { return ed.editsApply(parsed(s).edits, w, world); } finally { w.delete(); } };
  check('only changes the world can take', fits('manet', x) && fits('satellite', '1_c1,0,1_d2,3') && fits('manet', '1_b1,5,5_d2,30')
    && !['1_d1,30', '1_m1,3,1001,5', '1_m1,3,5,5,1', '1_b1,5,1000.5', '1_f1,3,3', '1_f1,3,30', '1_c1,0,1', '1_b1,5,5_d2,31', '1' + '_f1,3,4'.repeat(6), '1' + '_b1,5,5'.repeat(51)].some((s) => fits('manet', s)) && !fits('satellite', '1_b1,5,5'));
  check('a height only where the world has one', fits('fanet', '1_m1,3,5,5,120.5') && fits('fanet', '1_m1,3,5,5') && fits('satellite', '1_m1,3,5,5,-6041807.8')
    && !['1_m1,3,5,5,-1', '1_m1,3,5,5,301'].some((s) => fits('fanet', s)) && !fits('satellite', '1_m1,3,5,5,-11000001'));

  // The same hand on the map and the link replayed: the same event log.
  const log = (go) => { const w = new M.World(5, 'manet'); w.start(); const out = []; const at = (t) => { w.advanceTo(t); out.push(...w.drainEvents()); }; go(w, at); out.push(...w.positions(), ...w.flowStats()); w.delete(); return out; };
  const hand = log((w, at) => { w.addNode(120.5, 300, 0); at(3); w.moveNode(7, 40, 80.3, 0); at(8); w.setNodeUp(3, false); at(9.5); w.addFlow(30, 4, 2, w.now(), 1e9); at(12); w.setNodeUp(3, true); at(30); });
  const link = log((w, at) => { const to = ed.replay(parsed(x).edits, 'manet'); for (const t of [0, 5, 10, 11.5, 30]) { to(w, t); at(t); } });
  check('the link replayed is the world its author made, event by event', hand.length === link.length && hand.every((v, i) => Object.is(v, link[i])), `${hand.length} vs ${link.length}`);

  // A drag in the air world pins the drone on its way: the height it was let go at is in the link too.
  {
    const world = (go) => { const w = new M.World(2, 'fanet'); w.start(); go(w); const z = w.positions()[14]; w.delete(); return z; };
    const drag = world((w) => { w.advanceTo(4); w.moveNode(3, 300, 300, w.positions()[14]); w.advanceTo(7); w.moveNode(3, 320, 300, w.positions()[14]); });
    const there = world((w) => ed.replay(parsed(ed.editsText([ed.edit('m', 7, 3, 320, 300, drag)])).edits, 'fanet')(w, 7));
    const own = world((w) => w.advanceTo(7));
    check('a moved drone keeps the height it was let go at', Math.abs(there - drag) <= 0.051 && Math.abs(own - drag) > 0.051, `${there} for ${drag}; not moved, ${own}`);
  }
  // Two changes made while the game was paused: no packet leaves between them.
  {
    const events = (go) => { const w = new M.World(1, 'manet'); w.start(); w.advanceTo(5); w.drainEvents(); go(w); const e = Array.from(w.drainEvents()); w.delete(); return e; };
    const paused = events((w) => { w.addFlow(0, 4, 2, w.now(), 1e9); w.setNodeUp(0, false); w.advanceTo(6); });
    const linked = events((w) => ed.replay(parsed('1_f5,0,4_d5,0').edits, 'manet')(w, 6));
    check('changes of the same time have nothing between them', JSON.stringify(paused) === JSON.stringify(linked), `${linked.length / 7} events, ${paused.length / 7} in the paused game`);
  }

  const own = lib.checkSpec({ ...spec, changes: x }, meta, worlds);
  const run = () => lib.toCsv(own, meta, [null, ...own.values].map((v) => lib.seedList(own).map((seed) => lib.runWorld(M, own.world, seed, v === null ? {} : lib.configOf(own, v), own.time, PROTOCOL.antKind, 5, null, own.changes))), info);
  const one = run();
  check('a changed world twice gives a byte-identical CSV, and not the built-in world\'s', one === run() && one.split('\n').slice(-5).join() !== a.split('\n').slice(-5).join());
  check('its CSV describes the changes and what a seed changes', one.includes(`# world changed by a player, 5 changes: ${x}\n`) && one.includes('the same on every seed') && one.includes(`&t=20&x=${x}&core=`));
  check('its link decodes back to the same experiment', JSON.stringify(lib.fromHash(lib.toHash(own, PIN), meta, worlds)?.spec) === JSON.stringify(own));
  check('a run that ends before the last change is refused', !lib.checkSpec({ ...own, time: 12 }, meta, worlds) && !lib.checkSpec({ ...own, changes: '1_z' }, meta, worlds));
  check('the time to try is past the last change', ed.timeFor([]) === 120 && ed.timeFor([ed.edit('d', 100.5, 3)]) === 161 && ed.timeFor([ed.edit('d', ed.EDIT_LIMITS.time, 3)]) > ed.EDIT_LIMITS.time);
}

// --- 4. the CSV header ---------------------------------------------------------------------
const head = a.split('\n').filter((l) => l.startsWith('#')).join('\n');
for (const [what, text] of [['the world', '# world: manet'], ['the seeds', '# seeds: 1-20 (20)'], ['the core\'s commit', `# core: ${PIN} (v9.9.9), the commit protocols.lock pins`], ['the module\'s hash, as a hash', '# core module: anthocnet.js?v=abc123 (a hash'],
  ['the site build', `# site build: ${'f'.repeat(40)}`], ['the teaching-radio caveat', 'Teaching radio: unit disk.'], ['the link', `# reproduce: experiment.html#w=manet&p=helloInterval&v=0.5,2&seeds=1-20&t=20&core=${PIN}`], ['what each ant column counts', '# hello_tx: hello transmissions; route_ant_tx: every other']]) {
  check(`the CSV header names ${what}`, head.includes(text), head);
}

const bare = lib.toCsv(spec, meta, [], { ...info, pin: null });
check('a build with no pin says the commit is unknown, and its link names no core', bare.includes('# core: commit unknown') && !bare.includes('&core='), bare.slice(0, 600));
check('a pin is read only in the shape the build writes', lib.readPin(`${PIN} v9.9.9`)?.id === PIN && lib.readPin(`${PIN} -`)?.tag === ''
  && [undefined, '', 'abc123', `${PIN}`, 'swarm-routing/AntHocNet@abc v1'].every((x) => lib.readPin(x) === null));

// --- 5. hellos and the other ants are counted apart (#112) ---------------------------------
// On a fixed seed, against the event log: every control transmission, by the type it carries.
{
  const w = new M.World(1, 'manet');
  w.start();
  let hellos = 0, others = 0;
  for (let k = 1; k <= 20; k++) {
    w.advanceTo(k);
    const e = w.drainEvents();
    for (let i = 0; i < e.length; i += 7) if (e[i + 1] === 1) { if (e[i + 4] === 1) hellos++; else others++; }  // TxAnt; AntType::Hello
  }
  w.delete();
  const cell = lib.runWorld(M, 'manet', 1, {}, 20, PROTOCOL.antKind);
  check('hello_tx and route_ant_tx are the event log\'s counts', hellos > 0 && others > 0 && cell.hellos === hellos && cell.routeAnts === others,
    `${JSON.stringify(cell)}, the log has ${hellos} hellos and ${others} others`);
  check('the metric leaves hellos out', lib.metric(cell, 'ants') === others / cell.got);
}

// --- 6. the ns-3 kit is the same comparison (#111) ------------------------------------------
{
  const { useStrings } = await import(url('js/i18n.js'));
  useStrings(JSON.parse(fs.readFileSync(new URL('../site/i18n/en.json', import.meta.url), 'utf8')));
  const { KitRecorder, SAMPLE_STEP, sceneFrom, buildPairedKit } = await import(url('js/kit.js'));
  const { ns3Line } = await import(url('js/bench.js'));
  const record = (world, seed, config, time) => {
    const rec = new KitRecorder();
    let scene = null;
    lib.runWorld(M, world, seed, config, time, PROTOCOL.antKind, SAMPLE_STEP, (w) => { rec.tick(w); scene = sceneFrom(w, rec, { worldId: world, seed, title: world }); });
    return scene;
  };
  {
    const { parseEdits, turnsOff } = await import(url('js/edits.js'));
    const w = new M.World(1, 'manet'), rec = new KitRecorder();
    w.start(); rec.tick(w);
    const notes = (x) => sceneFrom(w, rec, { worldId: 'manet', seed: 1, title: '', off: turnsOff(parseEdits(x).edits) }).notes.length;
    check('the kit says when a device was off for less than a sample', notes('1_d0.1,3_u0.2,3') === 1 && notes('1_m0.1,3,5,5') === 0);
    w.delete();
  }
  // Both arms replay one scene, so the Config must not move a node or a flow.
  const { WORLDS } = await import(url('js/worlds.js'));
  const moved = WORLDS.map((w) => w.id).filter((id) => {
    const [a, b] = [{}, lib.configOf(spec, spec.values[0])].map((c) => { const { samples, specs } = record(id, 3, c, 20); return JSON.stringify([samples, specs]); });
    return a !== b;
  });
  check('the scene is the same whatever the Config, in every world', !moved.length, moved.join(', '));

  const longest = new KitRecorder();
  for (let now = 0; now <= lib.LIMITS.timeMax; now += SAMPLE_STEP) longest.tick({ now: () => now, positions: () => [] });
  check('the longest experiment is recorded to its end', longest.samples.at(-1).t === lib.LIMITS.timeMax, String(longest.samples.at(-1).t));

  const value = spec.values[0], attrs = ns3Line(meta, { helloInterval: value });
  for (const [world, seeds] of [['manet', spec.seeds], ['satellite', [5, 24]], ['manet', [2 ** 32, 2 ** 32 + 19]]]) {
    const s = lib.checkSpec({ ...spec, world, seeds, time: 10 }, meta, WORLDS.map((w) => w.id));
    const list = lib.seedList(s), what = `${world}, seeds ${seeds.join('-')}`, first = seeds[1] > 0xffffffff ? 1 : seeds[0];
    const { files } = buildPairedKit(list.map((seed) => record(world, seed, {}, s.time)), { time: s.time, seeds: list, attrs, param: s.param, value: `${value} s`, base: '1 s' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-kit-'));
    for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, 'kit', name)), { recursive: true }); fs.writeFileSync(path.join(dir, 'kit', name), text); }
    // A stand-in ns-3: it needs the files it is told to replay, logs the command, prints one row per seed.
    const exe = (name, text) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode: 0o755 }); };
    exe('ns-3/ns3', `#!/usr/bin/env bash
set -euo pipefail
echo "$2" >> "${dir}/calls"
get() { sed -n "s/.*--$1=\\([^ ]*\\).*/\\1/p" <<<"$2"; }
for f in "$(get traceFile "$2")" "$(get flowsFile "$2")"; do [ -z "$f" ] || [ -s "$f" ] || { echo "no file $f" >&2; exit 1; }; done
first=$(get firstRun "$2"); n=$(get runs "$2"); up=0; [[ $2 != *--ns3::* ]] || up=2
for ((s = first; s < first + n; s++)); do echo "##RUN## $s anthocnet $((90 + up)).$((s % 7)) 20.0 80.$((s % 5)) 30.00 5.0$((s % 3)) 1.00 1.0 2.0 0.5000"; done
echo "anthocnet 1.0 1.0 1.0 1.0 1.0"
`);
    exe('bin/ns3-tool', process.env.NS3_TOOLS
      ? `#!/usr/bin/env bash\nPYTHONPATH="${path.join(process.env.NS3_TOOLS, 'python')}" exec python3 -c 'from ns3_tool.cli import main; main()' "$@"\n`
      : '#!/usr/bin/env bash\necho "ns3-tool $*"\n');
    let out = '';
    try {
      out = execFileSync('bash', [path.join(dir, 'kit/run.sh')], { encoding: 'utf8', env: { ...process.env, NS3DIR: path.join(dir, 'ns-3'), PATH: `${path.join(dir, 'bin')}:${process.env.PATH}` } });
    } catch (e) { out = `run.sh failed: ${e.message}`; }
    const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : [];
    const seedsOf = (cs) => cs.flatMap((c) => { const f = Number(c.match(/--firstRun=(\d+)/)[1]), n = Number(c.match(/--runs=(\d+)/)[1]); return Array.from({ length: n }, (_, k) => f + k); });
    const changed = calls.filter((c) => c.includes(attrs)), base = calls.filter((c) => !c.includes('--ns3::'));
    const want = list.map((_, k) => first + k).join();
    check(`the kit runs the default and the changed value on every seed (${what})`, changed.length + base.length === calls.length && seedsOf(base).join() === want && seedsOf(changed).join() === want
      && base.map((c) => `${c} ${attrs}`).join() === changed.join(), `${calls.length} calls: ${calls.slice(0, 2).join(' | ')}; ${out.slice(-600)}`);
    const rows = ['default', 'changed'].map((a) => { try { return fs.readFileSync(path.join(dir, `kit/out/${a}.txt`), 'utf8').trim().split('\n'); } catch { return []; } });
    check(`and hands ns3-tool compare one cell per arm: ${list.length} seeds and their mean (${what})`, rows.every((r) => r.length === list.length + 1 && r.at(-1).startsWith('##BENCH## anthocnet '))
      && /default\.txt/.test(out) && /changed\.txt/.test(out) && (!process.env.NS3_TOOLS || out.includes(`paired 95% CI (n=${list.length})`)), out.slice(-600));
    // Without ns3-tool, as in the ready image, both arms still run and the verdict's command is told.
    fs.rmSync(path.join(dir, 'bin'), { recursive: true });
    fs.rmSync(path.join(dir, 'kit/out'), { recursive: true, force: true });
    const plain = process.env.PATH.split(':').filter((d) => !fs.existsSync(path.join(d, 'ns3-tool'))).join(':');
    let told = '';
    try { told = execFileSync('bash', [path.join(dir, 'kit/run.sh')], { encoding: 'utf8', env: { ...process.env, NS3DIR: path.join(dir, 'ns-3'), PATH: plain } }); } catch (e) { told = `run.sh failed: ${e.message}`; }
    check(`without ns3-tool the kit still runs both arms and says how to read them (${what})`, told.trimEnd().endsWith('ns3-tool compare --proto anthocnet out/default.txt out/changed.txt')
      && fs.existsSync(path.join(dir, 'kit/out/default.txt')) && fs.existsSync(path.join(dir, 'kit/out/changed.txt')), told.slice(-600));
    // A second run that stops in its changed arm leaves no pair made of two runs' arms (review of #577).
    exe('ns-3/ns3', `#!/usr/bin/env bash\n[[ $2 != *--ns3::* ]] || exit 1\necho "##RUN## 1 anthocnet 1.0 1.0 1.0 1.0 1.0"\n`);
    let stopped = false;
    try { execFileSync('bash', [path.join(dir, 'kit/run.sh')], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NS3DIR: path.join(dir, 'ns-3'), PATH: plain } }); } catch { stopped = true; }
    check(`a run that stops halfway leaves no earlier arm to compare with (${what})`, stopped && fs.existsSync(path.join(dir, 'kit/out/default.txt')) && !fs.existsSync(path.join(dir, 'kit/out/changed.txt')));
    // A second run beside a first one: it stops, and the first one's files stay (review of #577).
    const lock = path.join(dir, 'kit/out/lock'), free = !fs.existsSync(lock);
    fs.mkdirSync(lock, { recursive: true });
    let busy = '';
    try { execFileSync('bash', [path.join(dir, 'kit/run.sh')], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NS3DIR: path.join(dir, 'ns-3'), PATH: plain } }); } catch (e) { busy = e.stderr; }
    check(`two runs never share the kit's results, and a stopped one frees them (${what})`, free && /Another run/.test(busy) && fs.existsSync(lock) && fs.existsSync(path.join(dir, 'kit/out/default.txt')), busy);
    // Its text pasted into a shell has no folder of its own: it must touch nothing where the shell stands.
    const here = path.join(dir, 'elsewhere'), kept = path.join(here, 'out/default.txt');
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, 'theirs');
    let refused = '';
    try { execFileSync('bash', [], { cwd: here, input: files['run.sh'], encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NS3DIR: path.join(dir, 'ns-3'), PATH: plain } }); } catch (e) { refused = e.stderr; }
    check(`run.sh pasted into a shell refuses and deletes nothing (${what})`, /bash run\.sh/.test(refused) && fs.readdirSync(path.dirname(kept)).join() === 'default.txt' && fs.readFileSync(kept, 'utf8') === 'theirs', refused);
    const readme = files['README.md'];
    check(`and says whether the page's scenes are replayed (${what})`, readme.includes('No scene of the page is replayed') === (world === 'satellite')
      && readme.includes(`ns-3 runs ${first}–${first + list.length - 1}`));
    check(`the kit's README names the seeds, the attribute and value, and the verdict's command (${what})`, [`${seeds[0]}–${seeds[1]} (${list.length})`, `helloInterval = ${value} s`, attrs, 'ns3-tool compare --proto anthocnet out/default.txt out/changed.txt'].every((x) => readme.includes(x))
      && !/kit\.(paired|readme)|\{\w+\}/.test(readme), readme.slice(0, 900));
    fs.rmSync(dir, { recursive: true });
  }
}

console.log(failed ? `experiment: FAIL (${failed})` : 'experiment: PASS');
process.exit(failed ? 1 : 0);
