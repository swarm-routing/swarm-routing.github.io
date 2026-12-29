// Take it to ns-3 (#640): any world or level as a ready-to-run ns-3 kit. The
// game is the AntHocNet core on a teaching radio; this writes the scene --
// where every node was over the run, and the flows -- in the formats
// routing-compare replays (#639: --mobility=trace --traceFile, --flowsFile),
// with the command, so the same scene runs on ns-3's PHY and MAC. Built in
// the browser; nothing is uploaded. No DOM here: web/tools/export-kit.mjs
// builds the very same kit in Node for CI.
import { t } from './i18n.js';

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

/** Simulated seconds between position samples. */
export const SAMPLE_STEP = 0.5;
/** Samples kept (10 minutes at 0.5 s, both ends); a longer run exports its first 10. */
export const MAX_SAMPLES = 1201;
/** routing-compare's CBR packet size (bytes), so cbrBps = rate x 512. */
const PACKET_BYTES = 64;
const CHANNEL = ['disk', 'urban', 'isl'];

/** Records where every node is, every SAMPLE_STEP of simulated time. */
export class KitRecorder {
  constructor() { this.reset(); }
  reset() { this.samples = []; this.next = 0; }
  /** Call after every advance; samples each step boundary the clock passed. */
  tick(w) {
    const now = w.now();
    while (this.next <= now + 1e-9 && this.samples.length < MAX_SAMPLES) {
      this.samples.push({ t: this.next, pos: Array.from(w.positions()) });
      this.next += SAMPLE_STEP;
    }
  }
}

const fmt = (x) => String(Number(x.toPrecision(10)));

/** The ns-2 movement trace: start positions, then one setdest per leg. */
export function movements(samples, nodeCount) {
  const out = ['# AntHocNet learn-site export (#640): ns-2 movement trace, 2-D, one leg per 0.5 s sample']; // i18n-ok: a file-format comment
  if (!samples.length) return out.join('\n') + '\n';
  const first = samples[0].pos;
  for (let i = 0; i < nodeCount; i++) {
    // A node built mid-run is placed where it first appears, from t = 0.
    const s = samples.find((x) => 4 * i + 3 < x.pos.length) || samples[0];
    const p = 4 * i < first.length ? first : s.pos;
    out.push(`$node_(${i}) set X_ ${fmt(p[4 * i])}`, `$node_(${i}) set Y_ ${fmt(p[4 * i + 1])}`, `$node_(${i}) set Z_ 0`);
  }
  for (let k = 0; k + 1 < samples.length; k++) {
    const a = samples[k], b = samples[k + 1];
    for (let i = 0; i < nodeCount; i++) {
      if (4 * i + 1 >= a.pos.length || 4 * i + 1 >= b.pos.length) continue;
      const dx = b.pos[4 * i] - a.pos[4 * i], dy = b.pos[4 * i + 1] - a.pos[4 * i + 1];
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) continue;
      out.push(`$ns_ at ${fmt(a.t)} "$node_(${i}) setdest ${fmt(b.pos[4 * i])} ${fmt(b.pos[4 * i + 1])} ${fmt(d / (b.t - a.t))}"`);
    }
  }
  return out.join('\n') + '\n';
}

/** The flows as routing-compare's --flowsFile: src dst start stop cbrBps. */
export function flowsFile(specs, horizon) {
  const out = ['# src dst start stop cbrBps (AntHocNet learn-site export, #640)']; // i18n-ok: a file-format comment
  for (let i = 0; i < specs.length; i += 5) {
    const [src, dst, rate, start, stop] = specs.slice(i, i + 5);
    if (start >= horizon) continue;
    out.push(`${src} ${dst} ${fmt(start)} ${fmt(Math.min(stop, horizon))} ${fmt(rate * PACKET_BYTES * 8)}`);
  }
  return out.join('\n') + '\n';
}

/** Where the measured pages live (the README is read outside the site). */
const SITE = 'https://swarm-routing.github.io/AntHocNet/';

/**
 * A scene from a running world and its recorder. `opts`: { worldId, seed,
 * title, results: { href, label } | null (the world's results page), attrs,
 * custom: true for a campaign level or an edited world, ranges: per-node radio
 * ranges differ, off: a device was switched off, however briefly }.
 */
export function sceneFrom(w, recorder, opts) {
  const notes = [];
  if (opts.ranges) notes.push(t('kit.oneRange', { range: w.range() }));
  if (w.areaZ() > 0 && w.channel() !== 2) notes.push(t('kit.flat'));
  const nodes = w.nodeCount();
  if (opts.off || recorder.samples.some(({ pos }) => pos.length < 4 * nodes || pos.some((x, i) => i % 4 === 3 && x <= 0))) notes.push(t('kit.alwaysOn'));
  return {
    title: opts.title, worldId: opts.worldId, seed: opts.seed, channel: w.channel(),
    areaX: w.areaX(), areaY: w.areaY(), range: w.range(), blocksX: w.blocksX(), blocksY: w.blocksY(),
    streetWidth: w.streetWidth(), nodeCount: nodes, specs: Array.from(w.flowSpecs()),
    samples: recorder.samples, attrs: opts.attrs || '',
    published: !opts.custom && opts.seed === 1 && opts.results ? { label: opts.results.label, href: SITE + opts.results.href } : null,
    notes,
  };
}

/**
 * The ns-3 command for a scene. `o`: { protocols, seeds: the --firstRun part ('' = the
 * harness's own first run), runs, dir: where the scene's files are, attrs: the attributes
 * to append, else the scene's }.
 */
function nsRun(scene, kind, time, { protocols, seeds = '', runs = 1, dir = '$KIT', attrs = scene.attrs ? ' ' + scene.attrs : '' }) {
  // Satellites: the moving shell is leo-walker's (ns-3 >= 3.48), the shape of
  // the game's constellation; its flows are leo-walker's ground-station pairs.
  // 64 satellites are sparse for its cities at the default 25 deg mask (Sao
  // Paulo never sees one), so the kit lowers it to 10 deg.
  if (kind === 'isl') return `./ns3 run "leo-walker --planes=8 --sats=8 --phasing=1 --altitude=1200 --inclination=53 --minElevation=10 --time=${time} ${seeds}--runs=${runs} --protocols=${protocols}${attrs}"`;
  const areaX = Math.ceil(scene.areaX), areaY = Math.ceil(scene.areaY);
  const channel = kind === 'urban'
    ? `--propagation=urban --blocksX=${scene.blocksX} --blocksY=${scene.blocksY} --streetWidth=${fmt(scene.streetWidth)}`
    : '--propagation=range';
  return `./ns3 run "routing-compare --protocols=${protocols} --time=${time} ${seeds}--runs=${runs} `
    + `--areaX=${areaX} --areaY=${areaY} --range=${fmt(scene.range)} ${channel} `
    + `--mobility=trace --traceFile=${dir}/mobility.ns_movements --flowsFile=${dir}/flows.txt${attrs}"`;
}

/**
 * The kit for a scene. `scene`: { name, title, worldId (built-in world id or
 * 'level'), seed, channel (int), areaX, areaY, range, blocksX, blocksY,
 * streetWidth, nodeCount, specs (flowSpecs), samples, attrs (bench flags),
 * published: { href, label } | null, notes: [strings] }. Returns
 * { files: { name: text }, command }.
 */
export function buildKit(scene) {
  const horizon = scene.samples.length ? scene.samples.at(-1).t : 0;
  const time = Math.max(10, Math.floor(horizon));
  const kind = CHANNEL[scene.channel] || 'disk';
  const command = nsRun(scene, kind, time, { protocols: kind === 'isl' ? 'anthocnet,aodv,oracle' : 'anthocnet,aodv,olsr' });
  const files = {};
  if (kind !== 'isl') {
    files['mobility.ns_movements'] = movements(scene.samples, scene.nodeCount);
    files['flows.txt'] = flowsFile(scene.specs, horizon);
  }
  files['run.sh'] = [
    '#!/usr/bin/env bash', // i18n-ok: a shell script
    `# ${scene.title}: the AntHocNet learn-site scene, on ns-3 (#640).`, // i18n-ok: a shell script
    '# Usage: NS3DIR=/path/to/ns-3 bash run.sh   (AntHocNet installed in contrib/; see README.md)', // i18n-ok: a shell script
    'set -euo pipefail', // i18n-ok: a shell script
    'KIT=$(cd "$(dirname "$0")" && pwd)',
    'cd "${NS3DIR:?set NS3DIR to your ns-3 tree}"',
    command,
    '',
  ].join('\n');
  files['README.md'] = readme(scene, kind, command, time);
  return { files, command };
}

function readme(scene, kind, command, time) {
  const r = (k, v) => t(`kit.readme.${k}`, v);
  const L = [`# ${r('title', { title: scene.title })}`, '', r('from', { world: scene.worldId, seed: scene.seed, time }), r('intro'), '',
    `## ${r('runH')}`, '', `1. ${r('step1')}`, `   - ${r('step1a')}`, `   - ${r('step1b')}`, `   - ${r('step1c')}`,
    `2. ${r('step2')}`, `3. ${r('step3')}`, '', r('cmdIntro'), '', '```bash', command.replace(/\$KIT\//g, ''), '```', '',
    `## ${r('filesH')}`, ''];
  if (kind === 'isl') L.push(`- ${r('sat')}`);
  else L.push(`- ${r('mobility')}`, `- ${r('flows')}`, `- ${r('run')}`);
  if (scene.attrs) L.push(`- ${r('attrs', { attrs: scene.attrs })}`);
  L.push('', `## ${r('whyH')}`, '', r('why'), '', `- ${r('disk')}`, `- ${r('mac')}`, `- ${r('queue')}`, `- ${r('core')}`);
  for (const n of scene.notes || []) L.push(`- ${n}`);
  L.push('');
  if (scene.published) L.push(`## ${r('publishedH')}`, '', r('published', { label: scene.published.label, href: scene.published.href }), '');
  return L.join('\n');
}

/** The largest --firstRun ns-3's harnesses take (a uint32); a seed past it runs as its place in the list. */
const MAX_RUN = 0xffffffff;
/** One arm's per-seed rows and their mean, as `ns3-tool compare` reads a cell. */
const CELL_AWK = `'/^##RUN## /{print; n++; for (i = 4; i <= 8; i++) s[i] += $i}
    END{if (!n) exit 1; printf "##BENCH## anthocnet"; for (i = 4; i <= 8; i++) printf " %.2f", s[i] / n; print ""}'`;

/** How the paired kit's run.sh is run, in the kit's folder: what the page copies. */
export const PAIRED_RUN = 'NS3DIR=/path/to/ns-3 bash run.sh'; // i18n-ok: a shell command

/**
 * run.sh for a whole experiment (#111): the default arm and the changed one, each on
 * every seed's own scene, then the paired verdict. `scene` is any seed's (they differ
 * only in the trace and the flows); `x`: { time, seeds, attrs (the changed arm's) }.
 */
export function pairedScript(scene, x) {
  const kind = CHANNEL[scene.channel] || 'disk', n = x.seeds.length;
  const first = x.seeds[n - 1] <= MAX_RUN ? x.seeds[0] : 1, last = first + n - 1;
  const o = { protocols: 'anthocnet', attrs: '${2:+ $2}' };
  const body = kind === 'isl'
    ? [`  ${nsRun(scene, kind, x.time, { ...o, seeds: `--firstRun=${first} `, runs: n })} | tee "$KIT/out/$1.log"`]
    : ['  : > "$KIT/out/$1.log"',
      `  for run in $(seq ${first} ${last}); do`, // i18n-ok: a shell script
      `    ${nsRun(scene, kind, x.time, { ...o, seeds: '--firstRun=$run ', dir: '$KIT/run-$run' })} | tee -a "$KIT/out/$1.log"`,
      '  done'];
  return [
    '#!/usr/bin/env bash', // i18n-ok: a shell script
    `# ${scene.title}: the default and the changed value on seeds ${x.seeds[0]}-${x.seeds[n - 1]} (${n}), as ns-3 runs ${first}-${last}, paired.`, // i18n-ok: a shell script
    `# Usage: ${PAIRED_RUN}   (AntHocNet in contrib/; see README.md)`, // i18n-ok: a shell script
    'set -euo pipefail', // i18n-ok: a shell script
    '# Only as the kit\'s own file: pasted into a shell it would take the current folder for the kit.', // i18n-ok: a shell script
    '[ -f "${BASH_SOURCE[0]:-}" ] || { echo "Run the kit\'s file, in its folder: bash run.sh" >&2; exit 1; }', // i18n-ok: a shell script
    'KIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)',
    'cd "${NS3DIR:?set NS3DIR to your ns-3 tree}"',
    'mkdir -p "$KIT/out"',
    'mkdir "$KIT/out/lock" 2>/dev/null || { echo "Another run is using this kit. If none is, remove $KIT/out/lock." >&2; exit 1; }', // i18n-ok: a shell script
    'trap \'rmdir "$KIT/out/lock"\' EXIT', // i18n-ok: a shell script
    '# An earlier run\'s results go first: a run that stops halfway never leaves a pair from two runs.', // i18n-ok: a shell script
    'rm -f "$KIT/out/default.txt" "$KIT/out/changed.txt"', // i18n-ok: a shell script
    '',
    'arm() {  # name, ns-3 attributes', // i18n-ok: a shell script
    ...body,
    `  awk ${CELL_AWK} "$KIT/out/$1.log" > "$KIT/out/$1.txt"`,
    '}',
    'arm default ""', // i18n-ok: a shell script
    `arm changed "${x.attrs}"`, // i18n-ok: a shell script
    '# The ready image has no ns3-tool: the verdict is then read outside it, from the same files.', // i18n-ok: a shell script
    'if command -v ns3-tool >/dev/null; then', // i18n-ok: a shell script
    '  ns3-tool compare --proto anthocnet "$KIT/out/default.txt" "$KIT/out/changed.txt"', // i18n-ok: a shell script
    'else',
    '  echo "Both arms are done. For the paired verdict, in this folder: pip install swarm-sim-tools"', // i18n-ok: a shell script
    '  echo "  ns3-tool compare --proto anthocnet out/default.txt out/changed.txt"', // i18n-ok: a shell script
    'fi',
    '',
  ].join('\n');
}

/**
 * The kit of a whole experiment: every seed's scene, both arms, the paired verdict.
 * `scenes`: one sceneFrom() per seed, in the order of `x.seeds`; `x` as in
 * pairedScript, plus { param, value, base } in words. The scene does not depend on the
 * routing Config, so both arms replay the same one. Returns { files }.
 */
export function buildPairedKit(scenes, x) {
  const kind = CHANNEL[scenes[0].channel] || 'disk', n = x.seeds.length, files = {};
  const first = x.seeds[n - 1] <= MAX_RUN ? x.seeds[0] : 1;
  if (kind !== 'isl') {
    scenes.forEach((s, k) => {
      files[`run-${first + k}/mobility.ns_movements`] = movements(s.samples, s.nodeCount);
      files[`run-${first + k}/flows.txt`] = flowsFile(s.specs, x.time);
    });
  }
  files['run.sh'] = pairedScript(scenes[0], x);
  const r = (k, v) => t(`kit.readme.${k}`, v), q = (k, v) => t(`kit.paired.${k}`, v);
  const seeds = { first: x.seeds[0], last: x.seeds[n - 1], n };
  const L = [`# ${r('title', { title: scenes[0].title })}`, '',
    q('from', { world: scenes[0].worldId, time: x.time, ...seeds }), '',
    `- ${q(kind === 'isl' ? 'seedsSat' : 'seeds', { ...seeds, run: first, runLast: first + n - 1 })}`, `- ${q('arms', { param: x.param, base: x.base, value: x.value, attrs: x.attrs })}`, '',
    `## ${r('runH')}`, '', `1. ${r('step1')}`, `   - ${r('step1a')}`, `   - ${r('step1b')}`, `   - ${r('step1c')}`,
    `2. ${r('step2')}`, `3. ${q('tool')}`, `4. ${r('step3')}`, '', q('verdict'), '',
    '```bash', 'ns3-tool compare --proto anthocnet out/default.txt out/changed.txt', '```', '', q('cost', { runs: 2 * n }), '', // i18n-ok: a shell command
    `## ${r('filesH')}`, ''];
  if (kind === 'isl') L.push(`- ${r('sat')}`);
  else L.push(`- ${q('mobility')}`, `- ${q('flows')}`, `- ${q('run')}`);
  L.push('', `## ${r('whyH')}`, '', r('why'), '', `- ${r('disk')}`, `- ${r('mac')}`, `- ${r('queue')}`, `- ${r('core')}`);
  for (const note of scenes[0].notes || []) L.push(`- ${note}`);
  L.push('');
  files['README.md'] = L.join('\n');
  return { files };
}

// --- a zip, by hand (stored, no compression): small enough not to need a library.
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A .zip (stored) of { name: text } under `dir/`; returns a Uint8Array. */
export function zip(files, dir) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  for (const [name, text] of Object.entries(files)) {
    const data = enc.encode(text), path = enc.encode(`${dir}/${name}`), crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(path.length), ...u16(0)];
    const local = Uint8Array.from([...u32(0x04034b50), ...common, ...path]);
    parts.push(local, data);
    const mode = name.endsWith('.sh') ? 0o100755 : 0o100644;
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(0x0314), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32((mode << 16) >>> 0), ...u32(offset), ...path]));
    offset += local.length + data.length;
  }
  const size = central.reduce((a, c) => a + c.length, 0);
  const end = Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length), ...u32(size), ...u32(offset), ...u16(0)]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}
