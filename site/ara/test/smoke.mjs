// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Browser smoke for ARA's play page (ADR-0002): the game's shell with ARA's
// own module. Serves the assembled site and, in headless Chromium, day and
// night:
//   1. opens /ARA/: its own title, the hub's top bar, none of the modes that
//      are AntHocNet's, no failed request and no page error;
//   2. Play, then three worlds: ARA's ants go out and packets arrive;
//   3. the inspector names what a node sent (forward and backward ants); the
//      X-ray decodes one ant with ARA's own codec and its byte ranges cover
//      the 16 bytes. Routes follow the module (M.trails), which follows the
//      pinned core: without const readers in it (swarm-routing/ARA#346) the
//      page has no trail controls and the inspector says why; with them it
//      has the overlays, a flow's strongest trail and the routes table;
//   4. axe finds nothing serious; on a phone the page never scrolls sideways;
//   5. in Portuguese the page's own words are ARA's too.
//
// Usage: node site/ara/test/smoke.mjs <assembled-site-root>   (tools/build-site.sh's output)
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's own)
// Needs: playwright-core and axe-core resolvable from the working directory.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

if (!process.argv[2]) { console.error('usage: smoke.mjs <site-root>'); process.exit(2); }
const root = path.resolve(process.argv[2]);
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (p.endsWith('/')) p += 'index.html';
  // Only files inside the site root: resolve, then compare whole path components.
  const f = path.resolve(root, '.' + path.sep + p);
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/ARA/`;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

let failed = 0;
const fail = (msg) => { failed++; console.log(`FAIL: ${msg}`); };
const axe = async (p) => {
  await p.addScriptTag({ content: axeSource });
  return p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
};
/** A page that records what went wrong on it. */
async function open(options, url = base) {
  const ctx = await browser.newContext(options);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await p.goto(url);
  await p.locator('#hubPlay').waitFor({ timeout: 15000 });
  return { ctx, p, errors };
}
/** Load `world` afresh and run it until `seconds` of simulated time, at the fastest speed. */
async function runTo(p, world, seconds) {
  await p.locator('[data-speed="0"]').click();
  // The page's state, where a plain (not async) predicate can read it: waitForFunction takes a promise for true.
  await p.evaluate(async (id) => { const { playground: g } = await import('./js/app.js'); window.smokeGame = g; await g.load(id, 1); }, world);
  await p.locator('[data-speed="5"]').click();
  await p.waitForFunction(([id, s]) => window.smokeGame.worldId === id && window.smokeGame.world.now() >= s, [world, seconds], { timeout: 90000 });
  await p.locator('[data-speed="0"]').click();
  return p.evaluate(async () => { const { playground: g } = await import('./js/app.js'); return { ...g.stats, flows: g.flows.length, src: g.flows[0]?.src ?? -1 }; });
}

for (const scheme of ['light', 'dark']) {
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 900 }, colorScheme: scheme });
  const bad = [];
  // 1. The page is ARA's, in the game's shell.
  const page = await p.evaluate(() => ({
    title: document.title,
    crumb: document.querySelector('.ahn-crumb')?.innerText.replace(/\s+/g, ' '),
    bar: !!document.querySelector('.ahn-bar') && !document.querySelector('.ahn-row2'),
    left: ['missionWin', 'benchWin', 'kitExport', 'hubCampaign', 'hubMission', 'ovHello'].filter((id) => document.getElementById(id)),
    trailControls: ['ovPheromone', 'ovRoute', 'watch', 'stRoutes'].filter((id) => document.getElementById(id)).length,
    named: /AntHocNet/.test(document.querySelector('main').innerText + document.getElementById('hub').innerText),
    canonical: document.querySelector('link[rel="canonical"]')?.href,
  }));
  if (page.title !== 'Play — ARA — Colony Arena') bad.push(`title is ${page.title}`);
  if (!/Colony Arena.*ARA.*Play/.test(page.crumb || '')) bad.push(`breadcrumb is ${page.crumb}`);
  if (!page.bar) bad.push('not the hub\'s top bar');
  if (page.left.length) bad.push(`AntHocNet's own controls are on the page: ${page.left.join(', ')}`);
  // Whether this module reports routes: the pinned core decides, and the page was built to match.
  const trails = await p.evaluate(async () => !!(await import('./js/app.js')).playground.M.trails);
  if (page.trailControls !== (trails ? 4 : 0)) bad.push(`the module ${trails ? 'reports' : 'does not report'} routes, yet ${page.trailControls} of the 4 trail controls are on the page`);
  if (page.named) bad.push('the page names AntHocNet');
  if (page.canonical !== 'https://swarm-routing.github.io/ARA/') bad.push(`canonical is ${page.canonical}`);
  const first = await axe(p);
  if (first.length) bad.push(`axe on the start card: ${first.join(' | ')}`);
  // 2. Play: the open field. ARA's ants go out and packets arrive, in three worlds.
  await p.locator('#hubPlay').click();
  if (await p.locator('#hub').isVisible()) bad.push('Play did not close the start card');
  const seen = [];
  for (const world of ['manet', 'mesh', 'satellite']) {
    const s = await runTo(p, world, 30);
    seen.push(`${world} ${s.delivered} delivered, ${s.ants} ants`);
    if (!(s.delivered > 0 && s.ants > 0)) bad.push(`${world}: ${s.delivered} delivered, ${s.ants} ants in 30 s`);
  }
  // 3. The inspector and the X-ray, on a flow's source.
  const s = await runTo(p, 'manet', 30);
  await p.evaluate(async (n) => (await import('./js/app.js')).playground.selectNode(n), s.src);
  await p.locator('#inspBody .insp-sent').waitFor({ timeout: 5000 }).catch(() => {});
  const insp = await p.locator('#inspBody').innerText();
  if (!/forward ants \(FANT\) \d/.test(insp)) bad.push(`the inspector does not say what the node sent: ${insp.slice(0, 160)}`);
  const legend = await p.locator('#legend li').allInnerTexts();
  if (!/FANT/.test(legend[0] || '') || !/BANT/.test(legend[1] || '')) bad.push(`the legend is ${legend.join(' / ')}`);
  if (!trails) {
    if (!/does not let the page read its routing table yet/.test(insp)) bad.push('the inspector does not say why no routes are shown');
    if (await p.locator('#inspBody table.ph').count()) bad.push('a routes table is shown');
    if (legend.length !== 3) bad.push(`the legend is ${legend.join(' / ')}`);
  } else {
    // The flow's source, watching the flow's destination: its trails as the core reads them now.
    const rows = await p.locator('#inspBody table.ph tbody tr').allInnerTexts();
    const taken = rows.filter((r) => /100\s*%/.test(r)).length;
    if (!rows.length || taken !== 1) bad.push(`the routes table has ${rows.length} rows, ${taken} of them the hop data takes: ${rows.join(' / ')}`);
    if (/does not let the page read/.test(insp)) bad.push('the inspector says no routes are shown');
    if (legend.length !== 5) bad.push(`the legend is ${legend.join(' / ')}`);
    const routes = await p.evaluate(() => window.smokeGame.strongestRoutes(window.smokeGame.world));
    if (!routes.some((r) => r.complete)) bad.push(`no flow has a complete strongest trail: ${JSON.stringify(routes)}`);
  }
  await p.locator('#inspBody button.chip-btn').first().click();
  const xray = await p.evaluate(() => ({
    fields: Array.from(document.querySelectorAll('#inspBody .xray-fields tbody th code'), (e) => e.textContent).join(' '),
    bytes: Array.from(document.querySelectorAll('#inspBody .xray-bytes .xr'), (e) => e.textContent.trim().split(' ').length),
    text: document.getElementById('inspBody').innerText,
  }));
  if (xray.fields !== 'source destination sequence hops ttl') bad.push(`the X-ray's fields are ${xray.fields}`);
  if (xray.bytes.reduce((a, b) => a + b, 0) !== 16 || xray.bytes.length !== 7) bad.push(`the X-ray's byte ranges are ${xray.bytes.join('+')}, not 16 bytes in 7 fields`);
  if (!/(forward|backward) ant \((FANT|BANT)\)/.test(xray.text) || !/decodeAnt/.test(xray.text)) bad.push('the X-ray does not name the ant or ARA\'s codec');
  // 4. axe on the game with the X-ray open.
  const second = await axe(p);
  if (second.length) bad.push(`axe in the game: ${second.join(' | ')}`);
  for (const e of errors) bad.push(`page error: ${e}`);
  if (bad.length) fail(`ARA (${scheme}): ${bad.join(' | ')}`);
  else console.log(`ok: ARA (${scheme}) — its own page in the game's shell; ${seen.join('; ')}; the inspector and the X-ray read ARA's ants; ${trails ? 'the trails are shown' : 'no trails (the pinned core has no const readers)'}; axe clean`);
  await ctx.close();
}

// 4. On a phone: the top bar, no sideways scroll, axe.
for (const width of [320, 390]) {
  const { ctx, p, errors } = await open({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });
  const front = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await p.locator('#hubPlay').tap();
  await p.locator('#menuMore').tap();
  const game = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const result = await axe(p);
  const problems = [...(front > 1 || game > 1 ? [`scrolls sideways by ${front} px on the start card, ${game} px in the game`] : []), ...result, ...errors.map((e) => 'page error: ' + e)];
  if (problems.length) fail(`ARA on a phone at ${width} px: ${problems.join(' | ')}`);
  else console.log(`ok: ARA on a phone at ${width} px — no sideways scroll, axe clean`);
  await ctx.close();
}

// 5. In Portuguese the page's own words are ARA's too.
{
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 900 }, locale: 'pt-BR' });
  const title = await p.title();
  const intro = await p.locator('.hub-lede').innerText();
  if (title !== 'Jogar — ARA — Colony Arena' || !/ARA/.test(intro) || /AntHocNet/.test(intro) || errors.length) fail(`ARA in Portuguese: title ${title}; intro ${intro}; ${errors.join(' | ')}`);
  else console.log('ok: ARA in Portuguese — the title and the start card are ARA\'s');
  await ctx.close();
}

await browser.close();
server.close();
console.log(failed ? `ara smoke: FAIL (${failed})` : 'ara smoke: PASS');
process.exit(failed ? 1 : 0);
