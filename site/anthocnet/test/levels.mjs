// Level test (#567): every campaign level, played from its data with its par
// solution on five seeds, must clear all its objectives -- so no level ships
// impossible -- and played with no action at all must not -- so no level ships
// already solved. Runs the WASM core in Node against an assembled site.
//
// Usage: node web/test/levels.mjs <assembled-site-root>   (web/build-site.sh's output)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
if (!root) { console.error('usage: levels.mjs <site-root>'); process.exit(2); }
const url = (p) => pathToFileURL(path.resolve(root, p)).href;
const { default: createAntHocNet } = await import(url('anthocnet.js'));
const { LevelRun } = await import(url('js/campaign/engine.js'));
const { LEVELS, TERMS } = await import(url('js/campaign/levels.js'));
const { UPGRADES } = await import(url('js/campaign/upgrades.js'));
const { useStrings, has } = await import(url('js/i18n.js'));
useStrings(JSON.parse(fs.readFileSync(path.join(root, 'i18n/en.json'), 'utf8')));
const M = await createAntHocNet();

const SEEDS = [1, 2, 3, 4, 5];
let failed = 0;
for (const level of LEVELS) {
  const results = [];
  for (const seed of SEEDS) {
    const run = new LevelRun(M, level, seed);
    run.applyPar();
    const s = run.runToEnd();
    results.push(s);
    run.delete();
  }
  const bad = results.map((s, i) => [SEEDS[i], s]).filter(([, s]) => !s.cleared);
  const idle = new LevelRun(M, level, 1);
  const idleScore = idle.runToEnd();
  idle.delete();
  const vals = results.map((s) => s.objectives.map((o) => (typeof o.value === 'number' ? o.value.toFixed(2) : o.value)).join('/')).join(' ');
  const stars = results.map((s) => s.stars).join('');
  if (bad.length) {
    failed++;
    console.log(`FAIL: ${level.id} ${level.title}: par does not clear on seed(s) ${bad.map(([s]) => s).join(', ')} [${vals}]`);
  } else if (idleScore.cleared) {
    failed++;
    console.log(`FAIL: ${level.id} ${level.title}: clears with no action at all`);
  } else {
    console.log(`ok: ${level.id} ${level.title} — par clears on seeds ${SEEDS.join(' ')} (stars ${stars}; objectives ${vals}); idle does not`);
  }
}
// Upgrades (#579): each must reach the core -- its Config keys read back set,
// its metric found (applyUpgrades throws otherwise). Whether it changes the
// level that earns it is reported, not required: on a one-path level a
// mechanism that ranks next hops has nothing to rank.
const KEYS = { lookahead: ['shareKinematics', 'enableLinkLifetime'], longhaul: ['hopTimeSec'], battery: ['linkMetric'] };
for (const u of UPGRADES) {
  const level = LEVELS.find((l) => l.id === u.unlock);
  const play = (ups) => {
    const run = new LevelRun(M, level, 1, { upgrades: ups });
    const now = Object.fromEntries(run.world.tunables().map((x) => [x.key, x.value]));
    const keys = Object.fromEntries((KEYS[u.id] || []).map((k) => [k, now[k]]));
    run.applyPar();
    const s = run.runToEnd();
    const out = `${run.world.antTransmissions()}/${s.objectives.map((o) => o.value).join('/')}`;
    run.delete();
    return { out, keys };
  };
  let off, on;
  try { off = play([]); on = play([u.id]); } catch (e) { failed++; console.log(`FAIL: upgrade ${u.id}: ${e.message}`); continue; }
  const unset = Object.keys(on.keys).filter((k) => on.keys[k] === off.keys[k]);
  if (!(u.id in KEYS) || unset.length) { failed++; console.log(`FAIL: upgrade ${u.id} does not reach the core (${unset.join(', ') || 'no key list'})`); continue; }
  console.log(`ok: upgrade ${u.id} reaches the core; on ${level.id} ants/objectives ${off.out} -> ${on.out}${off.out === on.out ? ' (one path: nothing to rank)' : ''}`);
}
// One count (#96): the star total is the levels' and nothing else's, and every
// drill is practice for a level in a chapter that exists.
{
  const { starTotal } = await import(url('js/campaign/progress.js'));
  const { MISSIONS } = await import(url('js/missions-data.js'));
  const all = Object.fromEntries(LEVELS.map((l) => [l.id, 3]));
  const total = starTotal(LEVELS, { ...all, 'no-such-level': 3 });
  const lost = MISSIONS.filter((m) => !LEVELS.some((l) => l.id === m.level));
  if (total.n !== LEVELS.length * 3 || total.max !== LEVELS.length * 3) { failed++; console.log(`FAIL: star total ${total.n} / ${total.max}, expected ${LEVELS.length * 3} both`); }
  else if (lost.length) { failed++; console.log(`FAIL: drill(s) with no campaign level: ${lost.map((m) => `${m.id} -> ${m.level}`).join(', ')}`); }
  else console.log(`ok: one star count, ${total.max} over ${LEVELS.length} levels; ${MISSIONS.length} drills, each practice for a level`);
}
// Every debrief and drill link resolves in the assembled site (#375): the
// page exists and, with a fragment, has that id. The game builds these links
// in JS, so the site crawl, which reads HTML, never sees them.
{
  const { MISSIONS } = await import(url('js/missions-data.js'));
  const hrefs = new Map();  // href -> where it is used
  const collect = (where, v) => {
    if (Array.isArray(v)) { v.forEach((x) => collect(where, x)); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'links' && Array.isArray(x)) for (const [, href] of x) hrefs.set(href, (hrefs.get(href) || []).concat(where));
      else collect(where, x);
    }
  };
  LEVELS.forEach((l) => collect(`level ${l.id}`, l));
  // The terms on the card that ends a level (#101): each has words and a docs entry.
  Object.entries(TERMS).forEach(([k, href]) => hrefs.set(href, (hrefs.get(href) || []).concat(`term ${k}`)));
  const lost = LEVELS.flatMap((l) => (l.terms.length ? l.terms : ['none']).filter((k) => !TERMS[k] || !has(`term.${k}`)).map((k) => `${l.id}: ${k}`));
  if (lost.length) { failed++; console.log(`FAIL: level term(s) with no docs entry or no words: ${lost.join(', ')}`); }
  MISSIONS.forEach((m) => collect(`drill ${m.id}`, m));
  const broken = [];
  for (const [href, where] of hrefs) {
    if (/^[a-z]+:/i.test(href)) continue;  // an outside address: not this site's to check
    const [file, frag] = href.split('#');
    let f = path.resolve(root, file);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) { broken.push(`${href} (${where.join(', ')}): no such page`); continue; }
    if (frag && !new RegExp(`\\sid="${frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(fs.readFileSync(f, 'utf8'))) {
      broken.push(`${href} (${where.join(', ')}): the page has no id "${frag}"`);
    }
  }
  for (const b of broken) { failed++; console.log(`FAIL: link ${b}`); }
  if (!hrefs.size) { failed++; console.log('FAIL: no debrief or drill link found: the link check reads nothing'); }
  else if (!broken.length) console.log(`ok: ${hrefs.size} debrief and drill links resolve in the assembled site`);
}
if (failed) { console.log(`levels: FAIL (${failed})`); process.exit(1); }
console.log(`levels: PASS (${LEVELS.length} levels × ${SEEDS.length} seeds)`);
