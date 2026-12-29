// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Browser smoke for Duel mode (#100), on the assembled site, in headless
// Chromium, day and night:
//   1. /duel/ opens with the first two protocols it lists, the hub's top bar,
//      each side's core commit and fidelity link, no failed request and no
//      page error;
//   2. it runs; then a device is switched off from the control bar: the status
//      says both, both worlds report it down, and both score strips change;
//   3. another pair and world from the URL's hash load both cores;
//   4. axe finds nothing serious; on a phone the page never scrolls sideways;
//   5. the duel's "Compare over 20 seeds" link (#486) opens /duel/compare/ for
//      the same pair and world, seeds 1-20; it runs both on each seed and shows
//      the paired summary (three metrics) and one row per seed, and its CSV has
//      one row per seed; axe clean, day and night;
//   6. /pt-BR/duel/ (#37) says all of it in Portuguese, and its links lead to
//      the same protocols and to the comparison in Portuguese.
//
// Usage: node test/duel-smoke.mjs <assembled-site-root>
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's own)
// Needs: playwright-core and axe-core resolvable from the working directory.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockTags } from '../site/anthocnet/test/no-tags.mjs';
import { serveSite } from './site-server.mjs';

if (!process.argv[2]) {
  console.error('usage: duel-smoke.mjs <site-root>   (with duel/index.html)');
  process.exit(2);
}
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const { server, port } = await serveSite(path.resolve(process.argv[2]));
const base = `http://127.0.0.1:${port}/duel/`;
const got = await fetch(`${base}data.json`);  // what the page itself reads
if (!got.ok) {
  console.error(`duel-smoke.mjs: no duel/data.json under ${process.argv[2]} (HTTP ${got.status})`);
  process.exit(2);
}
const DATA = await got.json();
const browser = blockTags(await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}));  // no Google Tag Manager request leaves the smoke (#494)

let failed = 0;
const fail = (msg) => { failed++; console.log(`FAIL: ${msg}`); };
const axe = async (p) => {
  await p.addScriptTag({ content: axeSource });
  return p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
};
async function open(options, hash = '', at = '', ready = /same world/) {
  const ctx = await browser.newContext(options);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await p.goto(base + at + hash);
  await p.waitForFunction((r) => new RegExp(r).test(document.getElementById('duelStatus').textContent), ready.source, { timeout: 30000 });
  return { ctx, p, errors };
}
const strips = (p) => p.evaluate(() => [0, 1].map((k) => ['Delivered', 'Control', 'Dropped']
  .map((x) => Number(document.getElementById(`duel${x}${k}`).textContent))));

const [A, B] = DATA.protocols;
for (const scheme of ['light', 'dark']) {
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 950 }, colorScheme: scheme }, '#w=manet&s=7');
  const bad = [];
  // 1. The two first protocols, named with their cores and fidelity sheets, under the hub's top bar.
  const page = await p.evaluate(() => ({
    bars: document.querySelectorAll('.ahn-bar').length,
    names: [0, 1].map((k) => document.getElementById(`duelName${k}`).textContent),
    cores: [0, 1].map((k) => document.getElementById(`duelCore${k}`).textContent),
    fidelity: [0, 1].map((k) => document.getElementById(`duelFidelity${k}`).getAttribute('href')),
  }));
  if (page.bars !== 1) bad.push(`${page.bars} top bars`);
  if (page.names.join() !== `${A.name},${B.name}`) bad.push(`sides ${page.names}`);
  [A, B].forEach((x, k) => {
    if (!page.cores[k].includes(x.commit.slice(0, 12))) bad.push(`${x.name}'s core commit not named: ${page.cores[k]}`);
    if (page.fidelity[k] !== new URL(x.fidelity, base).href) bad.push(`${x.name}'s fidelity link ${page.fidelity[k]}`);
  });
  // 2. Run, then switch a device off in both from the control bar.
  await p.locator('[data-speed="4"]').click();
  await p.waitForFunction(() => Number(document.getElementById('duelDelivered0').textContent) > 0
    && Number(document.getElementById('duelDelivered1').textContent) > 0, null, { timeout: 60000 });
  const before = await strips(p);
  await p.selectOption('#duelDevice', '3');
  await p.click('#duelToggle');
  const said = await p.locator('#duelStatus').textContent();
  if (!/Device 3 switched off in both worlds at t = /.test(said)) bad.push(`status after the switch: ${said}`);
  await p.waitForFunction((b) => [0, 1].every((k) => ['Delivered', 'Control', 'Dropped']
    .some((x, i) => Number(document.getElementById(`duel${x}${k}`).textContent) !== b[k][i])), before, { timeout: 30000 })
    .catch(() => bad.push('a score strip did not change after the switch'));
  const after = await strips(p);
  if (!/Switch device 3 on in both/.test(await p.locator('#duelToggle').textContent())) bad.push('the control does not offer to switch device 3 back on');
  const v = await axe(p);
  if (v.length) bad.push(`axe: ${v.join(' | ')}`);
  if (errors.length) bad.push(`errors: ${errors.slice(0, 3).join(' | ')}`);
  if (bad.length) fail(`duel (${scheme}): ${bad.join('; ')}`);
  else console.log(`ok: duel (${scheme}) — ${A.name} ${JSON.stringify(before[0])} -> ${JSON.stringify(after[0])}, ${B.name} ${JSON.stringify(before[1])} -> ${JSON.stringify(after[1])} after device 3 off in both; axe clean`);
  await ctx.close();
}

// 3. Another pair and world, from the hash.
if (DATA.protocols.length > 2) {
  const [C, D] = DATA.protocols.slice(-2);
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 950 } }, `#a=${C.name}&b=${D.name}&w=mesh&s=3`);
  const got = await p.evaluate(() => [document.getElementById('duelA').value, document.getElementById('duelB').value, document.getElementById('duelWorld').value]);
  if (got.join() !== `${C.name},${D.name},mesh` || errors.length) fail(`the hash's pair: not the last two protocols on mesh, or ${errors.length} page errors`);
  else console.log(`ok: duel from the hash — ${C.name} and ${D.name} on mesh, seed 3`);
  await ctx.close();
}

// 3b. Names that are no protocol's, an object's own properties included, fall back to the first two.
{
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 950 } }, '#a=constructor&b=__proto__&w=toString');
  const got = await p.evaluate(() => [document.getElementById('duelA').value, document.getElementById('duelB').value]);
  if (got.join() !== `${A.name},${B.name}` || errors.length) fail(`unknown names in the hash: not the first two protocols, or ${errors.length} page errors`);
  else console.log('ok: duel with unknown names in the hash — the first two protocols, as with none');
  await ctx.close();
}

// 5. The paired comparison (#486), from the duel's own link.
for (const scheme of ['light', 'dark']) {
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 950 }, colorScheme: scheme }, '#w=line&s=1');
  const bad = [];
  const href = await p.locator('#duelCompare').getAttribute('href');
  if (!href.includes(`compare/#a=${A.name}&b=${B.name}&w=line&seeds=1-20&t=120`)) bad.push(`the link is ${href}`);
  // the same comparison, shorter in the dark run: the page takes the time from the hash
  await p.goto(scheme === 'light' ? href : href.replace('t=120', 't=30'));
  await p.waitForFunction(() => window.duelCompare && window.duelCompare.done, null, { timeout: 180000 })
    .catch(() => bad.push('the comparison did not finish'));
  const got = await p.evaluate(() => ({
    sums: document.querySelectorAll('#cmpSummary tbody tr').length,
    seeds: document.querySelectorAll('#cmpSeeds tbody tr').length,
    csv: (window.duelCompare.csv() || '').split('\n').filter((l) => /^\d+,/.test(l)).length,
    status: document.getElementById('cmpStatus').textContent,
  }));
  if (got.sums !== 3 || got.seeds !== 20 || got.csv !== 20) bad.push(`${got.sums} summary rows, ${got.seeds} seed rows, ${got.csv} CSV rows (${got.status})`);
  bad.push(...(await axe(p)).map((r) => 'axe ' + r), ...errors.map((e) => 'page error: ' + e));
  if (bad.length) fail(`duel comparison (${scheme}): ${bad.join(' | ')}`);
  else console.log(`ok: duel comparison (${scheme}) — ${A.name} and ${B.name} on line, seeds 1-20 paired, 3 metrics, 20 CSV rows, axe clean`);
  await ctx.close();
}

// 6. In Portuguese (#37): the scripts' words too, the protocols' links from the site's root, the comparison under
// /pt-BR/, and no English word of theirs left over.
{
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 950 } }, '#w=line&s=1', '../pt-BR/duel/', /mesmo mundo/);
  const bad = [];
  await p.click('#duelToggle');
  if (!/^Dispositivo 0 desligado nos dois mundos em t = /.test(await p.locator('#duelStatus').textContent())) bad.push(`status: ${await p.locator('#duelStatus').textContent()}`);
  const got = await p.evaluate(() => ({
    links: ['duelFidelity0', 'duelPlay0', 'duelSeeds0', 'duelCompare'].map((id) => document.getElementById(id).getAttribute('href')),
    text: document.querySelector('main').innerText, world: document.getElementById('duelWorld').selectedOptions[0].text,
  }));
  const root = new URL('../', base).href;
  const want = [new URL(A.fidelity, base).href, `${root}${A.name}/`, `${root}${A.name}/experiment.html`, `${root}pt-BR/duel/compare/#a=${A.name}&b=${B.name}&w=line&seeds=1-20&t=120`];
  if (got.links.join() !== want.join()) bad.push(`links ${got.links.join(' ')}`);
  if (got.world !== DATA.worlds.find((w) => w.id === 'line').pt) bad.push(`the world is called ${got.world}`);
  const english = /\b(seeds?|device|switch|same world|both|left|right|loading|run|the)\b/i;
  if (english.test(got.text)) bad.push(`English on the duel: "${got.text.match(english)[0]}"`);
  bad.push(...(await axe(p)).map((r) => 'axe ' + r));
  await p.goto(got.links[3].replace('t=120', 't=10'));
  await p.waitForFunction(() => window.duelCompare && window.duelCompare.done, null, { timeout: 60000 }).catch(() => bad.push('the comparison did not finish'));
  const text = await p.locator('main').innerText();
  if (!/Pronto: 20 sementes/.test(text)) bad.push('the comparison does not say it is done');
  if (english.test(text)) bad.push(`English on the comparison: "${text.match(english)[0]}"`);
  if (!/^\d+,/m.test(await p.evaluate(() => window.duelCompare.csv()))) bad.push('no CSV');
  bad.push(...(await axe(p)).map((r) => 'axe ' + r), ...errors.map((e) => 'page error: ' + e));
  if (bad.length) fail(`duel in Portuguese: ${bad.join(' | ')}`);
  else console.log('ok: duel in Portuguese — the status, the links, the worlds and the comparison, axe clean');
  await ctx.close();
}

// 4. A phone: no sideways scroll, axe clean.
for (const width of [320, 390]) {
  const { ctx, p, errors } = await open({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const v = await axe(p);
  if (wide > 0 || v.length || errors.length) fail(`duel on a phone at ${width} px: ${wide} px sideways ${v.join(' | ')} ${errors.slice(0, 2).join(' | ')}`);
  else console.log(`ok: duel on a phone at ${width} px — no sideways scroll, axe clean`);
  // The comparison's tables scroll in their own boxes there, so a keyboard must reach them.
  await p.goto(`${base}compare/#a=${A.name}&b=${B.name}&w=line&seeds=1-20&t=10`);
  await p.waitForFunction(() => window.duelCompare && window.duelCompare.done, null, { timeout: 60000 }).catch(() => fail(`duel comparison on a phone at ${width} px did not finish`));
  const side = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const w = await axe(p);
  if (side > 0 || w.length || errors.length) fail(`duel comparison on a phone at ${width} px: ${side} px sideways ${w.join(' | ')} ${errors.slice(0, 2).join(' | ')}`);
  else console.log(`ok: duel comparison on a phone at ${width} px — no sideways scroll, axe clean`);
  await ctx.close();
}

await browser.close();
server.close();
console.log(`duel smoke: ${failed ? `FAIL (${failed})` : 'PASS'}`);
process.exit(failed ? 1 : 0);
