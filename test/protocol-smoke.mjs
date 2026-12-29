// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Browser smoke for a protocol's play page (ADR-0002): the game's shell with
// the protocol's own module. What is the protocol's own (its title, its
// control messages' names, its X-ray's fields) is in site/<name>/test/page.mjs;
// the rest is the same for every protocol. Serves the assembled site and, in
// headless Chromium, day and night:
//   1. opens /<Name>/: its own title, the hub's top bar, none of the modes
//      that are AntHocNet's, no failed request and no page error;
//   2. Play, then three worlds: its control messages go out and packets arrive;
//   3. the inspector names what a node sent; the X-ray decodes one message
//      with the protocol's own codec and its byte ranges cover every byte.
//      Routes follow the module (M.trails), which follows the pinned core:
//      while the core cannot be read without changing it the page has no
//      trail controls and the inspector says why; once it can, the page has
//      the overlays, a flow's strongest route and the routes table;
//   4. axe finds nothing serious; on a phone the page never scrolls sideways;
//   5. in Portuguese the page's own words are the protocol's too;
//   6. (served here, not live) offline (#436): after one visit its own service
//      worker holds the page in its own cache (<name>-game-*), and with the
//      network off the page reloads and a world still delivers.
//
// Usage: node test/protocol-smoke.mjs <assembled-site-root> <Name>   (tools/build-site.sh's output; ARA, BeeAdHoc)
//        node test/protocol-smoke.mjs <live-site-url> <Name> [<module-hash>]   (pages.yml's live smoke, #433):
//        the deployed page, after waiting up to 15 min for its engine.js to import <name>.js?v=<module-hash>
//        (the module this build made), so the new deploy is tested and not the CDN's cached old one
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's own)
// Needs: playwright-core and axe-core resolvable from the working directory.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { blockTags } from '../site/anthocnet/test/no-tags.mjs';
import { openPage } from '../site/anthocnet/test/open-page.mjs';

const NAME = process.argv[3];
if (!process.argv[2] || !/^[A-Za-z0-9]+$/.test(NAME || '')) { console.error('usage: protocol-smoke.mjs <site-root> <Name>'); process.exit(2); }
const low = NAME.toLowerCase();
// What this protocol's page must say: site/<name>/test/page.mjs.
const { PAGE } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', low, 'test', 'page.mjs')).href);
// The core's commit its experiment page must name: the pin in protocols.lock (#110).
const pin = fs.readFileSync(new URL('../protocols.lock', import.meta.url), 'utf8').split('\n').map((l) => l.split('#')[0].trim().split(/\s+/)).find((f) => f[0] === NAME);
const CORE = `# core: ${pin?.[1]}@${pin?.[2]}`;
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
// Live (#433): the first argument is the deployed site's URL; nothing is served here.
const LIVE = /^https?:\/\//.test(process.argv[2]);
let server = null, base;
// The module hash in `<name>.js?v=<hash>` within a text (an engine.js, a request URL); '' when there is none.
const moduleHash = (text) => {
  const at = text.indexOf(`${low}.js?v=`);
  if (at < 0) return '';
  const rest = text.slice(at + low.length + 6);
  let n = 0;
  while (n < rest.length && '0123456789abcdef'.includes(rest[n])) n++;
  return rest.slice(0, n);
};
const want = LIVE ? process.argv[4] || '' : '';
if (LIVE) {
  // Only a hex hash and a plain http(s) site URL go further: both end up in the log.
  if (want && !/^[0-9a-f]{6,64}$/.test(want)) { console.error('protocol-smoke.mjs: the module hash must be hex'); process.exit(2); }
  const site = new URL(process.argv[2]);
  if (!/^https?:$/.test(site.protocol) || site.search || site.hash || site.username) { console.error('protocol-smoke.mjs: a plain http(s) site URL'); process.exit(2); }
  base = `${site.origin}${site.pathname.replace(/\/?$/, '/')}${NAME}/`;
  // The new deploy, not the CDN's cached copy of the old one: the live engine.js imports this build's module.
  if (want) {
    const deadline = Date.now() + 15 * 60 * 1000;
    for (;;) {
      const r = await fetch(`${base}js/engine.js?nocache=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
      const seen = r && r.ok ? moduleHash(await r.text()) : '';
      if (seen === want) break;
      if (Date.now() > deadline) {
        // nothing read from the network or the arguments is logged
        console.log(`FAIL: after 15 min the live engine.js still imports ${seen ? 'another' : 'no'} module, not this build's`);
        process.exit(1);
      }
      await new Promise((ok) => setTimeout(ok, 20000));
    }
  }
} else {
  const root = path.resolve(process.argv[2]);
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
    if (p.endsWith('/')) p += 'index.html';
    // Only files inside the site root: resolve, then compare whole path components.
    const f = path.resolve(root, '.' + path.sep + p);
    if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
    // The module comes late, as on the live site: a check that does not wait for the game fails here, not after the deploy (#654).
    setTimeout(() => {
      res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    }, f.endsWith('.wasm') ? 500 : 0);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}/${NAME}/`;
}
const browser = blockTags(await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}));  // no Google Tag Manager request leaves the smoke (#494)

let failed = 0;
const fail = (msg) => { failed++; console.log(`FAIL: ${msg}`); };
const axe = async (p) => {
  await p.addScriptTag({ content: axeSource });
  return p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
};
// The start card is there from the first paint, inert until the game has loaded (#643): ready is a card that works.
const READY = '#hub:not([inert]) #hubPlay';
/** A page that records what went wrong on it. */
async function open(options, url = base, ready = READY) {
  const ctx = await browser.newContext(options);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  // Live: the module the play page itself loads must be the build's; a cached old engine.js is reloaded, not
  // tested. (The experiment page loads the module only when it runs; by then the play page proved the deploy.)
  let loaded = '';
  p.on('request', (r) => { const h = moduleHash(r.url()); if (h) loaded = h; });
  const deadline = Date.now() + 5 * 60 * 1000;
  for (;;) {
    // Live, a page the CDN answered with a 5xx is opened again (#493); one that does not come up without one fails here.
    const r = await openPage(p, url, ready, { attempts: LIVE ? 3 : 1, before: () => { loaded = ''; errors.length = 0; } });
    if (!r.ready) {
      fail(`${NAME}: ${ready} not ready at ${url}: ${[...new Set([...(r.error ? [r.error] : []), ...r.faults, ...errors])].join(' | ') || 'no failed request, no page error'}`);
      console.log(`${low} smoke: FAIL (${failed})`);
      process.exit(1);
    }
    if (!want || ready !== READY || loaded === want) break;
    if (Date.now() > deadline) { errors.push(`the page loads ${low}.js ${loaded || '(none)'}, expected ${want}`); break; }
    await new Promise((ok) => setTimeout(ok, 20000));
  }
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
  // 1. The page is the protocol's, in the game's shell.
  const page = await p.evaluate(() => ({
    title: document.title,
    crumb: document.querySelector('.ahn-crumb')?.innerText.replace(/\s+/g, ' '),
    bar: !!document.querySelector('.ahn-bar') && !document.querySelector('.ahn-row2'),
    left: ['missionWin', 'benchWin', 'kitExport', 'hubCampaign', 'hubMission', 'ovHello'].filter((id) => document.getElementById(id)),
    trailControls: ['ovPheromone', 'ovRoute', 'watch', 'stRoutes'].filter((id) => document.getElementById(id)).length,
    named: /AntHocNet/.test(document.querySelector('main').innerText + document.getElementById('hub').innerText),
    canonical: document.querySelector('link[rel="canonical"]')?.href,
  }));
  if (page.title !== `Play — ${NAME} — Colony Arena`) bad.push(`title is ${page.title}`);
  // The breadcrumb names the three in this order (plain searches: no pattern is built from an argument).
  const crumb = page.crumb || '', at = crumb.indexOf('Colony Arena'), then = at < 0 ? -1 : crumb.indexOf(NAME, at + 12);
  if (then < 0 || crumb.indexOf('Play', then + NAME.length) < 0) bad.push(`breadcrumb is ${page.crumb}`);
  if (!page.bar) bad.push('not the hub\'s top bar');
  if (page.left.length) bad.push(`AntHocNet's own controls are on the page: ${page.left.join(', ')}`);
  // Whether this module reports routes: the pinned core decides, and the page was built to match.
  const trails = await p.evaluate(async () => !!(await import('./js/app.js')).playground.M.trails);
  if (page.trailControls !== (trails ? 4 : 0)) bad.push(`the module ${trails ? 'reports' : 'does not report'} routes, yet ${page.trailControls} of the 4 trail controls are on the page`);
  if (page.named) bad.push('the page names AntHocNet');
  if (page.canonical !== `https://swarm-routing.github.io/${NAME}/`) bad.push(`canonical is ${page.canonical}`);
  const first = await axe(p);
  if (first.length) bad.push(`axe on the start card: ${first.join(' | ')}`);
  // 2. Play: the open field. The protocol's control messages go out and packets arrive, in three worlds.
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
  // A source-routed protocol's source may hold no route for a while (BeeAdHoc's foragers are all under way), and
  // how far past 30 s the page stopped depends on the runner: step the paused world to a time when it holds one.
  if (PAGE.sourceRouted && trails) {
    const held = await p.evaluate((src) => {
      const g = window.smokeGame, w = g.world, end = w.now() + 10;
      const holds = () => { const r = w.inspect(src).routes; for (let k = 0; k < r.length; k += 5) if (r[k] === g.watch) return true; return false; };
      while (!holds() && w.now() < end) w.advanceTo(w.now() + 0.05);
      return holds();
    }, s.src);
    if (!held) bad.push('the flow\'s source holds no route to its destination for 10 s');
  }
  await p.evaluate(async (n) => (await import('./js/app.js')).playground.selectNode(n), s.src);
  await p.locator('#inspBody .insp-sent').waitFor({ timeout: 5000 }).catch(() => {});
  const insp = await p.locator('#inspBody').innerText();
  if (!PAGE.sent.test(insp)) bad.push(`the inspector does not say what the node sent: ${insp.slice(0, 160)}`);
  const legend = await p.locator('#legend li').allInnerTexts();
  if (!PAGE.legend.every((re, k) => re.test(legend[k] || ''))) bad.push(`the legend is ${legend.join(' / ')}`);
  if (!trails) {
    if (!/does not let the page read its routing table yet/.test(insp)) bad.push('the inspector does not say why no routes are shown');
    if (await p.locator('#inspBody table.ph').count()) bad.push('a routes table is shown');
    if (legend.length !== PAGE.legendSize) bad.push(`the legend is ${legend.join(' / ')}`);
  } else {
    // The flow's source, watching the flow's destination: its routes as the core reads them now.
    const rows = await p.locator('#inspBody table.ph tbody tr').allInnerTexts();
    if (/does not let the page read/.test(insp)) bad.push('the inspector says no routes are shown');
    if (legend.length !== PAGE.legendSizeWithTrails) bad.push(`the legend is ${legend.join(' / ')}`);
    // A hop-by-hop protocol: a flow's strongest route is traced end to end. A source-routed one
    // (PAGE.sourceRouted) has no such route, and its overlay switch and counter are off the page.
    const routes = await p.evaluate(() => window.smokeGame.strongestRoutes(window.smokeGame.world));
    const shown = await p.evaluate(() => ['ovRoute', 'stRoutes'].filter((id) => document.getElementById(id)?.checkVisibility()).length);
    if (PAGE.sourceRouted) { if (shown) bad.push('a source-routed protocol shows the strongest-route controls'); }
    // (PAGE.lateTrails: a protocol that learns from traffic has no end-to-end trail this early; its controls must still be there.)
    else if ((!PAGE.lateTrails && !routes.some((r) => r.complete)) || shown !== 2) bad.push(`no flow has a complete strongest route, or its controls are hidden (${shown} of 2 shown): ${JSON.stringify(routes)}`);
    bad.push(...PAGE.routes(rows));
  }
  await p.locator('#inspBody button.chip-btn').first().click();
  const xray = await p.evaluate(() => ({
    fields: Array.from(document.querySelectorAll('#inspBody .xray-fields tbody th code'), (e) => e.textContent).join(' '),
    bytes: Array.from(document.querySelectorAll('#inspBody .xray-bytes .xr'), (e) => e.textContent.trim().split(' ').length),
    // The length the page states ("· 16 bytes"): the byte ranges must add up to it.
    length: Number((document.getElementById('inspBody').innerText.match(/· (\d+) bytes/) || [])[1]),
    text: document.getElementById('inspBody').innerText,
  }));
  const covered = xray.bytes.reduce((a, b) => a + b, 0);
  if (!(covered > 0 && covered === xray.length)) bad.push(`the X-ray's byte ranges are ${xray.bytes.join('+')}, the message has ${xray.length} bytes`);
  bad.push(...PAGE.xray(xray));
  // 4. axe on the game with the X-ray open.
  const second = await axe(p);
  if (second.length) bad.push(`axe in the game: ${second.join(' | ')}`);
  for (const e of errors) bad.push(`page error: ${e}`);
  if (bad.length) fail(`${NAME} (${scheme}): ${bad.join(' | ')}`);
  else console.log(`ok: ${NAME} (${scheme}) — its own page in the game's shell; ${seen.join('; ')}; the inspector and the X-ray read its own messages; ${trails ? 'its routes are shown' : 'no routes (the pinned core has no const readers)'}; axe clean`);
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
  if (problems.length) fail(`${NAME} on a phone at ${width} px: ${problems.join(' | ')}`);
  else console.log(`ok: ${NAME} on a phone at ${width} px — no sideways scroll, axe clean`);
  await ctx.close();
}

// 5. In Portuguese the page's own words are the protocol's too.
{
  const { ctx, p, errors } = await open({ viewport: { width: 1300, height: 900 }, locale: 'pt-BR' });
  const title = await p.title();
  const intro = await p.locator('.hub-lede').innerText();
  if (title !== `Jogar — ${NAME} — Colony Arena` || !intro.includes(NAME) || /AntHocNet/.test(intro) || errors.length) fail(`${NAME} in Portuguese: title ${title}; intro ${intro}; ${errors.join(' | ')}`);
  else console.log(`ok: ${NAME} in Portuguese — the title and the start card are its own`);
  await ctx.close();
}

// 6. The experiment page (#432): a short experiment on this page's own core, one tunable it lists, day and night.
for (const scheme of ['light', 'dark']) {
  const { ctx, p, errors } = await open({ viewport: { width: 1280, height: 860 }, colorScheme: scheme }, `${base}experiment.html`, '#expRun');
  // A tunable the module lists (tunables()), and a value it accepts: twice its default, inside its bounds.
  const pick = await p.evaluate(async () => {
    const { engine } = await import('./js/engine.js');
    const w = new (await engine()).World(1, 'manet');
    const all = w.tunables();
    w.delete();
    const x = all.find((t) => !t.options && t.kind !== 'switch' && t.default > 0);
    if (!x) return null;
    const v = Math.min(x.max, x.default * 2);
    return { key: x.key, value: x.kind === 'count' ? Math.round(v) : Number(v.toPrecision(3)), n: all.filter((t) => !t.options).length };
  });
  const bad = [];
  // A value is what the core accepts: zero inside a module field's bounds, never past them; a bench field (no bounds) stays positive.
  const values = await p.evaluate(async () => {
    const { valueOk } = await import('./js/experiment-lib.js');
    const field = { key: 'k', kind: 'number', default: 0.1, min: 0, max: 1000 };
    return [valueOk(field, 0), valueOk(field, 1000), !valueOk(field, -0.5), !valueOk(field, 1001),
      !valueOk({ ...field, kind: 'count', default: 1 }, 1.5), !valueOk({ key: 'b', kind: 'number', default: 1 }, 0)];
  });
  if (!values.every(Boolean)) bad.push(`valueOk: ${JSON.stringify(values)}`);
  if (!pick) bad.push('the module lists no number tunable to change');
  else {
    const link = `experiment.html#w=manet&p=${pick.key}&v=${pick.value}&seeds=1-20&t=10`;
    await p.goto(base + link);
    const done = await p.waitForFunction(() => window.experiment && window.experiment.done, null, { timeout: 90000 }).then(() => true).catch(() => false);
    const csv = done ? await p.evaluate(() => window.experiment.csv()) : null;
    const params = await p.locator('#expParam option').count();
    const title = await p.title();
    if (!done) bad.push('40 worlds did not finish in 90 s');
    if (done && (typeof csv !== 'string' || !csv)) bad.push('a finished experiment exported no CSV');
    const text = typeof csv === 'string' ? csv : '';
    if (done) {
      for (const need of [`# ${NAME} experiment mode`, CORE, `# core module: ${low}.js?v=`, `# parameter: ${pick.key}; default`, '# seeds: 1-20 (20)', `# reproduce: ${link}`]) {
        if (!text.includes(need)) bad.push(`CSV header lacks "${need}"`);
      }
      if (/anthocnet/i.test(text)) bad.push('the CSV names AntHocNet');
      if (text.split('\n').filter((l) => /^(default|changed),/.test(l)).length !== 40) bad.push('the CSV does not have 40 rows');
    }
    if (params !== pick.n) bad.push(`${params} parameters offered, the module lists ${pick.n}`);
    if (title !== `Experiment mode — ${NAME} — Colony Arena`) bad.push(`title "${title}"`);
    if (await p.locator('#expKit, #expCmd').count()) bad.push('the ns-3 kit card, which runs AntHocNet only');
    if ((await p.locator('#expProto').textContent()).trim() !== NAME) bad.push('the protocol it says it runs');
  }
  bad.push(...(await axe(p)).map((r) => 'axe ' + r), ...errors.map((e) => 'page error: ' + e));
  if (bad.length) fail(`${NAME} experiment (${scheme}): ${bad.join(' | ')}`);
  else console.log(`ok: ${NAME} experiment (${scheme}) — ${pick.key} = ${pick.value} on 20 seeds, its own core in the CSV, axe clean`);
  await ctx.close();
}

// 7. Offline (#436): one visit, then the network off; the page reloads from its own worker's cache and delivers.
if (!LIVE) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base);
  await p.locator(READY).waitFor({ timeout: 15000 });
  const cache = await p.evaluate(async (prefix) => {
    const reg = await navigator.serviceWorker.ready;
    for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
    return reg.active ? (await caches.keys()).find((k) => k.startsWith(prefix)) || '' : '';
  }, `${low}-game-`);
  await ctx.setOffline(true);
  let delivered = 0;
  try {
    await p.reload();
    await p.locator(READY).waitFor({ state: 'attached', timeout: 15000 });
    if (await p.locator('#hubPlay').isVisible()) await p.locator('#hubPlay').click();  // a return visit may skip the card
    delivered = (await runTo(p, 'manet', 30)).delivered;
  } catch (e) {
    errors.push(e.message.split('\n')[0]);
  }
  if (!cache) fail(`${NAME} offline: no ${low}-game-* cache after the first visit`);
  else if (!(delivered > 0) || errors.length) fail(`${NAME} offline: ${delivered} delivered with the network off ${errors.slice(0, 2).join(' | ')}`);
  else console.log(`ok: ${NAME} offline — ${cache} cached; with the network off the page reloads and delivers (${delivered})`);
  await ctx.close();
}

await browser.close();
server?.close();
console.log(failed ? `${low} smoke: FAIL (${failed})` : `${low} smoke: PASS`);
process.exit(failed ? 1 : 0);
