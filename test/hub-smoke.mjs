// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
// Browser smoke for the Colony Arena's own pages (the hub, the pipeline page and
// every project space; AntHocNet's pages have site/anthocnet/test/smoke.mjs). Serves the
// assembled site at / and, in headless Chromium:
//   1. opens the hub, /pipeline/, /projects/, /references/ and every /projects/<id>/ page in day and night, requires no
//      console error and no uncaught exception, and runs axe-core: a serious
//      or critical violation fails;
//   2. checks the colony map has one place per project plus the arena, and
//      that focusing a place by keyboard fills the map card;
//   3. checks the day/night switch flips the theme and the hub has no
//      horizontal scroll at 320 px;
//   3a. every diagram (#33) says that it scrolls where it does, scrolls by keyboard,
//      and links its full-size drawing, a valid SVG;
//   3b. the site's one top bar (#97): the same bar on the hub, a project
//      page, /references/ and /pipeline/ (and, when /AntHocNet/ was built, on
//      the game, a docs page and an API page, which add AntHocNet's row),
//      apart from the current-place marker; night chosen on one page is night
//      on the others, the game included, and a choice kept under the game's
//      old key is carried over; the bar is one row on a phone; AntHocNet's
//      project page and the game point at each other beside the breadcrumb;
//   4. on a project page that has a References section (rendered from the
//      repository's docs/references.bib; none when the bib is empty), checks
//      every entry carries one https link (its doi.org link, else its url);
//   4b. /images/ (data/images.json, tools/images_data.py): one section per
//      package with its pull command, one table row per image with its digest
//      and a copy button, the data's date; without the file, the page says the
//      data is not available;
//   4c. /leaderboard/ (data/leaderboard.json, tools/leaderboard.py): one row per
//      comparison with its verdict and its run's manifest; without the file, the
//      page says the results are not available;
//   4d. /results/ (data/results.json, tools/results_data.py): a chart per
//      comparison and measure, each with its verdict, a dot per seed and its
//      run's manifest; the selectors filter them, and the address keeps the choice;
//   5. checks the generated fields (#104): every project page shows a status;
//      one computed from data/hub.json links the GitHub issues it came from,
//      shows the data's date and lists the repository's epics as its quests;
//      the hub's colony level is the closed sub-issues over all sub-issues in
//      data/hub.json, and the map locks exactly the places whose status is
//      planned. Without data/hub.json every status reads "not available".
//   6. /llms.txt and /llms-full.txt (tools/llms_txt.py, #234) are served as
//      text, open with their title and summary, and link every project page.
//   7. every built /<name>/docs/ (AntHocNet's and each project's), its index and
//      its fidelity sheet, never scrolls sideways at 320, 360 or 390 px (#478).
//   8. the site's search (#35): the bar's Search and the / key open the box,
//      which finds sections of the hub and, when they were built, of every
//      docs/, each at an anchor that exists; by keyboard alone; axe day and
//      night; what is typed goes into no address; /search/ holds the same box
//      and is where the bar's link goes when the box cannot load.
// Usage: node test/hub-smoke.mjs <assembled-site-root>   (tools/build-site.sh's output)
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's own)
// Needs: playwright-core and axe-core resolvable from the working directory
//        (CI installs them from site/anthocnet/test/browser-tools' lockfile).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockTags } from '../site/anthocnet/test/no-tags.mjs';

const require = createRequire(path.join(process.cwd(), 'x.js'));
const { chromium } = require('playwright-core');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const ROOT = path.resolve(process.argv[2] || 'build/site');
const projects = JSON.parse(fs.readFileSync(new URL('../site/hub/projects.json', import.meta.url))).projects;
const hubFile = new URL('../data/hub.json', import.meta.url);
const hubData = fs.existsSync(hubFile) ? JSON.parse(fs.readFileSync(hubFile)) : null;
const imagesFile = new URL('../data/images.json', import.meta.url);
const imagesData = fs.existsSync(imagesFile) ? JSON.parse(fs.readFileSync(imagesFile)) : null;
const boardFile = new URL('../data/leaderboard.json', import.meta.url);
const leaderboard = fs.existsSync(boardFile) ? JSON.parse(fs.readFileSync(boardFile)) : null;
const TYPES = { '.html': 'text/html', '.txt': 'text/plain; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };

// The test server serves only the files of the assembled site: every file
// under ROOT is listed once at start, and a request is a lookup in that list,
// so no request can name a path outside it (`..`, encoded `..`, a sibling
// folder whose name starts with ROOT's; swarm-routing/.github#425).
const FILES = new Map();  // URL path ('/projects/x/index.html') -> file on disk
(function list(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) list(f);
    else if (e.isFile()) FILES.set('/' + path.relative(ROOT, f).split(path.sep).join('/'), f);
  }
})(ROOT);
const srv = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  if (p.endsWith('/')) p += 'index.html';
  const f = FILES.get(p) || FILES.get(p + '/index.html');
  if (!f) {
    const notFound = FILES.get('/404.html');
    res.writeHead(404, { 'content-type': 'text/html' });
    return res.end(notFound ? fs.readFileSync(notFound) : 'not found');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
// Loopback only; with a host, listen() resolves it first, so wait for it.
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${srv.address().port}/`;

let failed = 0;
const fail = (m) => { failed++; console.log(`FAIL: ${m}`); };

// The test server itself serves nothing outside ROOT (swarm-routing/.github#425).
for (const probe of [`/../${path.basename(ROOT)}-other/index.html`, '/%2e%2e/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc%2fpasswd']) {
  const status = await new Promise((ok) => http.get({ host: '127.0.0.1', port: srv.address().port, path: probe }, (r) => { r.resume(); ok(r.statusCode); }).on('error', () => ok(0)));
  if (status !== 404) fail(`test server answered ${status} for ${probe}, expected 404`);
}
const browser = blockTags(await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}));  // no Google Tag Manager request leaves the smoke (#494)

async function open(url, scheme, viewport = { width: 1280, height: 900 }) {
  const page = await browser.newPage({ colorScheme: scheme, viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`exception: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url || '')) errors.push(m.text()); });
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(base + url, { waitUntil: 'load' });
  await page.waitForTimeout(300);
  return { page, errors };
}

async function axe(page) {
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async () => await window.axe.run(document, { resultTypes: ['violations'] }));
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

const urls = ['', 'pipeline/', 'projects/', 'references/', 'images/', 'leaderboard/', 'results/', 'search/', 'pt-BR/', 'pt-BR/pipeline/', 'pt-BR/search/', 'pt-BR/projects/', 'pt-BR/references/', 'pt-BR/images/',
  'pt-BR/leaderboard/', 'pt-BR/results/', 'pt-BR/projects/AntHocNet/', 'pt-BR/projects/org-commons/', 'pt-BR/projects/sim-tools/'].concat(projects.map((p) => `projects/${p.id}/`));
// At a desktop and a phone width (#373): a diagram or a table that fits at
// 1280 px scrolls sideways at 390 px, and rules about scroll containers
// (scrollable-region-focusable) only apply once it does.
for (const [name, viewport] of [['1280 px', { width: 1280, height: 900 }], ['390 px', { width: 390, height: 844 }]]) {
  for (const scheme of ['light', 'dark']) {
    for (const u of urls) {
      const { page, errors } = await open(u, scheme, viewport);
      const bad = await axe(page);
      const at = `${u || '/'} (${scheme}, ${name})`;
      for (const v of bad) fail(`${at}: axe ${v.impact} ${v.id}: ${v.help} [${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}]`);
      for (const e of errors) fail(`${at}: ${e}`);
      if (!bad.length && !errors.length) console.log(`ok: ${at} — axe clean, no errors`);
      await page.close();
    }
  }
}

{
  const { page } = await open('', 'light');
  // The map is drawn twice, wide and narrow (#282); arena.css shows one, so a reader meets each place once.
  const n = await page.locator('.colony .place:visible').count();
  if (n !== projects.length + 1) fail(`map: ${n} places, expected ${projects.length + 1}`);
  const regions = await page.locator('.colony .region:visible').count();
  if (regions !== 6) fail(`map: ${regions} regions shown, expected 6`);
  await page.locator('.colony .place:visible').first().focus();
  const card = await page.locator('#map-card .mc-t').textContent();
  if (!card || card === 'Hover or tab through the colony.') fail(`map: focusing a place left the card at "${card}"`);
  const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.click('#theme');
  const after = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  if (before === after) fail('theme: the day/night switch did not change the background');
  if (!failed) console.log(`ok: map — ${n} places in ${regions} regions, keyboard focus fills the card ("${card}"); theme switch flips`);
  await page.close();
  // On a phone the narrow drawing replaces the wide one: the same places, two to a row, names large enough to read.
  const ph = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await ph.goto(base + 'index.html');
  const wide = await ph.locator('.colony-wide').isVisible();
  const m = await ph.locator('.colony-narrow .place:visible').count();
  const px = await ph.locator('.colony-narrow .tag-t').first().evaluate((t) => t.getBoundingClientRect().height);
  if (wide || m !== projects.length + 1) fail(`map at 375 px: wide shown ${wide}, ${m} narrow places`);
  else if (px < 11) fail(`map at 375 px: a place name is ${px.toFixed(1)} px tall`);
  else console.log(`ok: map at 375 px — the narrow drawing, ${m} places, names ${px.toFixed(1)} px tall`);
  await ph.close();
  // Every line of a name tag fits its tag, on both drawings, in English and in Portuguese (#663), in a wide font and in
  // a narrow one: the site ships none, so the visitor's decide (as for the bar, #602).
  for (const [at, width, font] of ['', 'pt-BR/'].flatMap((u) => [1280, 390].flatMap((w) => ['DejaVu Sans', 'Liberation Sans'].map((f) => [u, w, f])))) {
    const q = await browser.newPage({ viewport: { width, height: 800 } });
    await q.goto(`${base}${at}index.html`);
    await q.addStyleTag({ content: `:root:root:root { --font: "${font}", sans-serif; }` });
    if (!await q.evaluate((f) => new FontFace('probe', `local("${f}")`).load().then(() => true, () => false), font)) fail(`map tags: no font "${font}" here to measure with`);
    const got = await q.evaluate(() => {
      const lines = [...document.querySelectorAll('.colony .tag text')].filter((t) => t.getClientRects().length);
      const over = lines.filter((t) => {
        const box = t.parentNode.querySelector('rect').getBBox(), b = t.getBBox();
        return b.x < box.x + 2 || b.x + b.width > box.x + box.width - 2 || b.y + b.height > box.y + box.height;
      });
      // What a tag shows is the start of the place's spoken name (WCAG 2.5.3); axe's own rule for it is off by default.
      const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const unsaid = [...document.querySelectorAll('.colony .place')].filter((a) => !plain(a.getAttribute('aria-label'))
        .startsWith(plain([...a.querySelectorAll('.tag text')].map((t) => t.textContent).join(' '))));
      return { lines: lines.length, over: over.map((t) => `"${t.textContent}" ${Math.round(t.getBBox().width)}`), unsaid: unsaid.map((a) => a.dataset.id) };
    });
    if (got.unsaid.length) fail(`map tags on /${at}: not the start of the spoken name: ${got.unsaid.join(', ')}`);
    if (got.lines !== 3 * (projects.length + 1) || got.over.length) fail(`map tags on /${at} at ${width} px in ${font}: ${got.lines} lines, outside their tag: ${got.over.join(', ') || 'none'}`);
    else console.log(`ok: map tags on /${at} at ${width} px in ${font} — ${got.lines} lines, each inside its tag`);
    await q.close();
  }
}
// 3a. The 404 page (#32). Pages serves one 404.html for every missing address,
// as this test's server does: an unknown address gets the site's top bar and
// navigation, a project's name (or a near miss) gets a link to its page, and
// an address under /AntHocNet/ gets the game, docs and API. An address that
// moved is a stub, not the 404: /AntHocNet/learn/ still lands on the game.
{
  const visit = async (url, scheme = 'light', viewport = undefined) => {
    const { page, errors } = await open(url, scheme, viewport);
    // The address itself answers 404: that is the test (one HTTP 404 for it, and
    // the console's one line about it, which names no address). Anything else must load.
    const own = new URL(url, base).href;
    const rest = errors.filter((e) => e !== `HTTP 404: ${own}`);
    const i = rest.findIndex((e) => /^Failed to load resource: .* 404/.test(e));
    if (i >= 0) rest.splice(i, 1);
    return { page, errors: rest };
  };
  const hintOf = (page) => page.evaluate(() => {
    const h = document.getElementById('nf-hint');
    return { shown: !!h && !h.hidden, text: h ? h.textContent : '', links: h ? [...h.querySelectorAll('a')].map((a) => a.getAttribute('href')) : [] };
  });
  const cases = [
    ['no-such-page', []],
    ['deep/er/no-such-page/', []],
    ['POSANT/', ['/projects/POSANT/']],  // a protocol with no page of its own yet (ARA has one: /ARA/)
    ['beeadhoc', ['/projects/BeeAdHoc/']],
    ['projects/ARAA/', ['/projects/ARA/']],
    ['.github/', ['/projects/org-commons/']],
    ['ns3-toolz/', ['/projects/sim-tools/']],
    ['pipline/', ['/pipeline/']],
    ['constructor/', []],            // a name every object inherits is not a project
    ['projects/toString/', []],
    ['AntHocNet/docs/no-such-page/', ['/AntHocNet/', '/AntHocNet/docs/', '/AntHocNet/api/']],
  ];
  let bad = 0;
  for (const [url, want] of cases) {
    const { page, errors } = await visit(url);
    const status = await page.evaluate(() => performance.getEntriesByType('navigation')[0].responseStatus);
    const h1 = await page.locator('main h1').textContent().catch(() => null);
    const bar = await page.locator('.ahn-bar .ahn-brand').getAttribute('href').catch(() => null);
    const hint = await hintOf(page);
    const problems = [...errors];
    if (status !== 404) problems.push(`HTTP ${status}, expected 404`);
    if (h1 !== 'Page not found' || bar !== '/') problems.push(`heading "${h1}", brand link ${bar}`);
    if (hint.links.join(' ') !== want.join(' ') || hint.shown !== want.length > 0) problems.push(`suggests [${hint.links}] (shown ${hint.shown}), expected [${want}]`);
    for (const href of await page.locator('main a[href^="/"], #nf-hint a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
      const p = href.endsWith('/') ? href + 'index.html' : href;
      if (!FILES.has(p) && !(href.startsWith('/AntHocNet/') && !FILES.has('/AntHocNet/index.html'))) problems.push(`links ${href}, which is not in the site`);
    }
    for (const m of problems) fail(`404 for /${url}: ${m}`);
    bad += problems.length;
    await page.close();
  }
  for (const [name, viewport] of [['1280 px', { width: 1280, height: 900 }], ['390 px', { width: 390, height: 844 }]]) {
    for (const scheme of ['light', 'dark']) {
      const { page, errors } = await visit('POSANT/', scheme, viewport);
      const found = await axe(page);
      for (const v of found) fail(`404 (${scheme}, ${name}): axe ${v.impact} ${v.id}: ${v.help} [${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}]`);
      for (const e of errors) fail(`404 (${scheme}, ${name}): ${e}`);
      bad += found.length + errors.length;
      await page.close();
    }
  }
  if (FILES.has('/AntHocNet/learn/index.html')) {
    const { page, errors } = await open('AntHocNet/learn/', 'light');
    const at = new URL(page.url()).pathname;
    // The page replaces its location from a script in its head, sometimes before its own load
    // has ended; Chromium then reports that one request as failed (aborted). Leaving the old
    // address is what is asked for, so that request is no error; any other is.
    const others = errors.filter((e) => e !== `request failed: ${base}AntHocNet/learn/`);
    if (at !== '/AntHocNet/' || others.length) { bad++; fail(`/AntHocNet/learn/ (an old address): ended at ${at} ${others.join(' | ')}`); }
    await page.close();
  }
  if (!bad) console.log(`ok: 404 page — ${cases.length} missing addresses: top bar, hub navigation, the project or place a near miss meant, AntHocNet's places under /AntHocNet/; axe clean day and night at two widths`);
}
// 3b. One top bar, one day/night choice (#97).
{
  const hasGame = fs.existsSync(path.join(ROOT, 'AntHocNet', 'index.html'));
  const has = (rel) => fs.existsSync(path.join(ROOT, rel));
  // What a page's bar is, with what may differ taken out: the current-place
  // marker, AntHocNet's row, and the depth of a link (compared as resolved).
  const barOf = (page) => page.evaluate(() => {
    const bar = document.querySelector('.ahn-bar').cloneNode(true);
    bar.querySelector('.ahn-row2')?.remove();
    bar.classList.remove('ahn-open');
    for (const e of bar.querySelectorAll('[aria-current]')) e.removeAttribute('aria-current');
    for (const a of bar.querySelectorAll('a[href]')) a.setAttribute('href', new URL(a.getAttribute('href'), location.href).pathname.replace(/^.*\/\/[^/]+/, ''));
    bar.querySelector('#theme').textContent = '';
    bar.querySelector('#ahn-menu').setAttribute('aria-expanded', 'false');
    return bar.outerHTML.replace(/>\s+</g, '><');
  });
  const current = (page) => page.evaluate(() => [...document.querySelectorAll('.ahn-bar .ahn-top[aria-current]')]
    .map((a) => `${a.dataset.top}=${a.getAttribute('aria-current')}`).join(','));
  const surfaces = [['', ''], ['projects/', 'projects=page'], ['projects/AntHocNet/', 'projects=page'],
    ['references/', 'refs=page'], ['images/', 'images=page'], ['pipeline/', 'run=page']];
  if (hasGame) surfaces.push(['AntHocNet/#play', 'play=page'], ['AntHocNet/workshop.html', 'play=true']);
  if (has('AntHocNet/docs/places/lab/index.html')) surfaces.push(['AntHocNet/docs/places/lab/', 'play=true']);
  if (has('AntHocNet/api/annotated.html')) surfaces.push(['AntHocNet/api/annotated.html', 'play=true']);
  const ctx = await browser.newContext({ colorScheme: 'light', viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  let want = null, n = 0;
  for (const [u, cur] of surfaces) {
    await page.goto(base + u, { waitUntil: 'load' });
    await page.waitForSelector('.ahn-bar');
    const bar = await barOf(page);
    if (want === null) {
      want = bar;
      const tops = (await page.locator('.ahn-bar .ahn-brand, .ahn-bar .ahn-top').allTextContents()).map((t) => t.trim()).join('|');
      if (tops !== 'Colony\u00a0Arena|Play|Projects|References|Images|How it runs|GitHub') fail(`top bar: ${tops}`);
    } else if (bar !== want) fail(`${u}: its top bar differs from the hub's:\n  ${bar}\n  ${want}`);
    const got = await current(page);
    if (got !== cur) fail(`${u || '/'}: current place "${got}", expected "${cur}"`);
    if (u.startsWith('AntHocNet/') !== !!(await page.locator('.ahn-bar .ahn-row2').count())) fail(`${u || '/'}: AntHocNet's row is ${u.startsWith('AntHocNet/') ? 'missing' : 'on a page outside AntHocNet'}`);
    n++;
  }
  if (!failed) console.log(`ok: one top bar — identical on ${n} pages (${surfaces.map(([u]) => '/' + u).join(', ')}) apart from the current place and AntHocNet's row`);
  // Night chosen on the hub is night on every other page.
  const theme = () => page.evaluate(() => [document.documentElement.dataset.theme || 'system', getComputedStyle(document.body).backgroundColor].join(' '));
  await page.goto(base, { waitUntil: 'load' });
  const day = await theme();
  await page.click('#theme');
  const night = await theme();
  if (!night.startsWith('dark ') || night === day) fail(`theme: the switch on the hub gave "${night}" (day was "${day}")`);
  for (const [u] of surfaces.slice(1)) {
    await page.goto(base + u, { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('theme')?.textContent === '☀', null, { timeout: 10000 }).catch(() => fail(`${u}: the day/night button does not show night`));
    const here = await theme();
    if (here !== night) fail(`theme: night on the hub is "${here}" on ${u}, expected "${night}"`);
  }
  const stored = await page.evaluate(() => [localStorage.getItem('arena-theme'), localStorage.getItem('ahn-theme')].map(String).join(' '));
  if (stored !== 'dark null') fail(`theme: stored as "${stored}", expected one entry, arena-theme=dark`);
  await ctx.close();
  // A returning visitor of the game: its old key alone carries over to the hub.
  const old = await browser.newContext({ colorScheme: 'light' });
  await old.addInitScript(() => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('ahn-theme', 'dark'); sessionStorage.setItem('seeded', '1'); } } catch (e) { /* none */ } });
  const q = await old.newPage();
  await q.goto(base, { waitUntil: 'load' });
  const kept = await q.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem('arena-theme'), localStorage.getItem('ahn-theme')].map(String).join(' '));
  if (kept !== 'dark dark null') fail(`theme: a choice under the game's old key was not carried over (${kept})`);
  await old.close();
  if (!failed) console.log(`ok: one day/night choice — night on the hub is night on ${surfaces.length - 1} other pages${hasGame ? ', the game included' : ''}; the old ahn-theme key is carried over`);
  // The game and AntHocNet's project page point at each other from the same place.
  {
    const { page: pp } = await open('projects/AntHocNet/', 'light');
    const to = await pp.locator('.ahn-crumbbar .ahn-pair').evaluate((a) => new URL(a.getAttribute('href'), location.href).pathname).catch(() => null);
    if (to !== '/AntHocNet/') fail(`projects/AntHocNet/: the link to the game beside the breadcrumb goes to ${to}`);
    await pp.close();
    if (hasGame) {
      const { page: g } = await open('AntHocNet/#play', 'light');
      const back = await g.locator('.ahn-crumbbar .ahn-pair').evaluate((a) => new URL(a.getAttribute('href'), location.href).pathname).catch(() => null);
      if (back !== '/projects/AntHocNet/') fail(`the game: the link to the project page beside the breadcrumb goes to ${back}`);
      await g.close();
    }
    if (!failed) console.log(`ok: AntHocNet's project page links the game beside its breadcrumb${hasGame ? ', and the game links back from the same place' : ''}`);
  }
  // The language (#37): the switch keeps the page and is remembered under the game's key; the home page opens
  // in Portuguese for a visitor who chose it, and any other address as it was asked for.
  {
    const talk = await browser.newContext({ locale: 'pt-BR' });
    const p = await talk.newPage();
    const at = () => p.evaluate(() => `${location.pathname}${location.hash} ${document.documentElement.lang} ${localStorage.getItem('ahn-lang')}`);
    const expect = async (what, want) => {
      await p.waitForFunction((w) => `${location.pathname}${location.hash} ${document.documentElement.lang} ${localStorage.getItem('ahn-lang')}` === w, want, { timeout: 10000 })
        .catch(async () => fail(`language: ${what}: at "${await at()}", expected "${want}"`));
    };
    await p.goto(`${base}pipeline/`, { waitUntil: 'load' });
    await expect('no choice yet', '/pipeline/ en null');
    await p.click('a[data-lang="pt-BR"]');
    await expect('the switch to Portuguese', '/pt-BR/pipeline/ pt-BR pt-BR');
    await p.goto(`${base}#map`, { waitUntil: 'load' });
    await expect('the hub after choosing Portuguese', '/pt-BR/#map pt-BR pt-BR');
    await p.locator('.place').first().focus();
    const card = await p.locator('#map-card').innerText();
    if (!/Lugar/i.test(card) || !card.includes('Pressione Enter')) fail(`language: the map's card on /pt-BR/ says "${card}"`);
    await p.goto(`${base}pt-BR/results/`, { waitUntil: 'load' });
    if (await p.locator('.rs').count()) {
      const said = `${await p.locator('#rs-pick').innerText()} ${await p.locator('#rs-say').innerText()}`;
      if (!/Cenário/.test(said) || !/Atraso no percentil 99/.test(said) || !/Mostrando \d+ de \d+ gráficos/.test(said)) fail(`language: the selectors of /pt-BR/results/ say "${said}"`);
    }
    await p.goto(`${base}pt-BR/`, { waitUntil: 'load' });
    await p.click('a[data-lang="en"]');
    await expect('the switch back to English', '/ en en');
    await p.goto(`${base}pt-BR/`, { waitUntil: 'load' });
    await expect('a Portuguese address after choosing English', '/pt-BR/ pt-BR en');
    await p.evaluate(() => localStorage.setItem('ahn-lang', 'pt-BR'));
    await p.goto(`${base}pipeline/`, { waitUntil: 'load' });
    await expect('an English address after choosing Portuguese', '/pipeline/ en pt-BR');
    await p.goto(`${base}pt-BR/`, { waitUntil: 'load' });
    await p.click('a[data-lang="en"]', { button: 'right' });
    await expect('a right click on the English link', '/pt-BR/ pt-BR pt-BR');
    await p.keyboard.press('Escape');
    const [tab] = await Promise.all([talk.waitForEvent('page'), p.click('a[data-lang="en"]', { button: 'middle' })]);
    await tab.waitForLoadState();
    if (new URL(tab.url()).pathname !== '/') fail(`language: the English link opened in a new tab leads to ${tab.url()}`);
    await talk.close();
    if (!failed) console.log('ok: the language switch keeps the page, and the choice is the game\'s (ahn-lang)');
  }
  // On a phone the bar is one row (the old header was 144 px at 375 px, #30); Menu opens the places.
  for (const u of ['', 'projects/AntHocNet/'].concat(hasGame ? ['AntHocNet/#play'] : [])) {
    const { page: ph } = await open(u, 'light', { width: 375, height: 720 });
    const h = await ph.locator('.ahn-bar').evaluate((e) => Math.round(e.getBoundingClientRect().height));
    if (h > 60) fail(`${u || '/'} at 375 px: the top bar is ${h} px tall, expected one row (at most 60)`);
    await ph.locator('#ahn-menu').focus();  // from the keyboard (#30); the runs below click it
    await ph.keyboard.press('Enter');
    if (!(await ph.locator('.ahn-bar .ahn-top[data-top="refs"]').isVisible())) fail(`${u || '/'} at 375 px: Enter on Menu did not open the places`);
    await ph.keyboard.press('Escape');
    if (await ph.locator('.ahn-bar .ahn-top[data-top="refs"]').isVisible()) fail(`${u || '/'} at 375 px: Escape did not close the menu`);
    else console.log(`ok: ${u || '/'} at 375 px — top bar ${h} px, the places open from Menu and close with Escape`);
    await ph.close();
  }
}
// The Menu button must work whatever happens to shell.js: still loading (its
// response stalled) or never arriving (blocked). theme.js, which folds the bar,
// also opens it.
for (const mode of ['stalled', 'blocked']) {
  const ctx = await browser.newContext({ colorScheme: 'light', viewport: { width: 375, height: 720 } });
  const ph = await ctx.newPage();
  let release;
  const held = new Promise((r) => { release = r; });
  await ph.route('**/shell.js?v=*', async (r) => { if (mode === 'blocked') return r.abort(); await held; return r.continue(); });
  await ph.goto(base, { waitUntil: 'commit' });
  await ph.waitForSelector('#ahn-menu', { state: 'visible' });
  const places = ph.locator('.ahn-bar .ahn-top[data-top="refs"]');
  const before = await places.isVisible();
  await ph.click('#ahn-menu');
  const opened = await places.isVisible();
  await ph.keyboard.press('Escape');
  const closed = !(await places.isVisible());
  if (before || !opened || !closed) fail(`/ at 375 px with shell.js ${mode}: folded ${!before}, Menu opened ${opened}, Escape closed ${closed}`);
  else console.log(`ok: / at 375 px with shell.js ${mode} — the bar is folded and Menu opens and closes it`);
  release();
  await ctx.close();
}
for (const u of urls) {
  const { page } = await open(u, 'light', { width: 320, height: 720 });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over > 0) fail(`${u || '/'} at 320 px: ${over} px of horizontal page scroll`);
  const bar = await page.locator('.ahn-bar').evaluate((e) => e.getBoundingClientRect().height);
  if (bar > 64) fail(`${u || '/'} at 320 px: the top bar is ${bar.toFixed(2)} px tall, expected at most 64 (#30)`);
  if (over <= 0 && bar <= 64) console.log(`ok: ${u || '/'} at 320 px — no horizontal page scroll, top bar ${Math.round(bar)} px`);
  await page.close();
}
// The diagrams (#33): where one is wider than its figure, a word and a faded edge say so, the arrow keys scroll it and
// its end clears the fade; on a desktop there is no cue. Each links the drawing alone, an SVG with its own title.
{
  const drawings = new Map();  // a drawing's address -> its title
  for (const u of urls) {
    let bad = 0, n = 0;
    for (const width of [320, 375, 1280]) {
      const { page } = await open(u, 'light', { width, height: 800 });
      for (const f of await page.locator('figure.fig').all()) {
        n++;
        const box = f.locator('.fig-scroll');
        await box.focus();
        await box.press('ArrowRight');
        const moves = await box.evaluate((e) => new Promise((done) => {
          const end = performance.now() + 2000;
          (function look() { if (e.scrollLeft > 0 || performance.now() > end || e.scrollWidth <= e.clientWidth) done(e.scrollLeft > 0); else requestAnimationFrame(look); })();
        }));
        const r = await f.evaluate((e) => {
          const b = e.querySelector('.fig-scroll'), a = e.querySelector('.fig-full a'), svg = e.querySelector('.diagram');
          b.scrollLeft = b.scrollWidth;
          return { over: b.scrollWidth - b.clientWidth, cue: e.querySelector('.fig-cue').checkVisibility(),
            fade: getComputedStyle(e.querySelector('.fig-box'), '::after').content !== 'none',
            clear: b.getBoundingClientRect().right - svg.getBoundingClientRect().right + Number.parseFloat(getComputedStyle(svg).paddingRight),
            href: a.href, title: svg.querySelector('title').textContent };
        });
        drawings.set(r.href, r.title);
        const wide = r.over > 0;
        if (wide !== (width < 600) || r.cue !== wide || r.fade !== wide || moves !== wide || (wide && r.clear < 28)) {
          bad++;
          fail(`${u || '/'} at ${width} px, ${r.title}: ${r.over} px to scroll, cue ${r.cue}, fade ${r.fade}, arrow key scrolls ${moves}, end ${r.clear} px clear`);
        }
      }
      await page.close();
    }
    if (n && !bad) console.log(`ok: ${u || '/'} — ${n / 3} diagrams: a scroll cue at 320 and 375 px that the arrow keys follow, none at 1280 px`);
  }
  const page = await browser.newPage();
  let bad = 0;
  for (const [href, title] of drawings) {
    const res = await page.goto(href);
    const got = await page.evaluate(() => [document.documentElement.namespaceURI, document.documentElement.querySelector(':scope > title')?.textContent,
      document.documentElement.querySelector(':scope > desc')?.textContent.length > 0, document.querySelector('parsererror') === null].join(' | '));
    const out = await page.evaluate(() => { const v = document.documentElement.viewBox?.baseVal; return [...document.querySelectorAll('text')]
      .filter((t) => { const b = t.getBBox(); return b.x < 0 || b.y < 0 || b.x + b.width > v.width || b.y + b.height > v.height; }).map((t) => t.textContent); });
    if (out.length) { bad++; fail(`${href}: text runs off the drawing: ${out.join(' | ')}`); }
    if (res.status() !== 200 || got !== `http://www.w3.org/2000/svg | ${title} | true | true`) { bad++; fail(`${href}: HTTP ${res.status()}, ${got}`); }
  }
  if (!drawings.size) fail('no diagram links its full-size drawing');
  else if (!bad) console.log(`ok: ${drawings.size} full-size drawings — each an SVG with its title and description, no text off its edge`);
  await page.close();
}
// The menu of every project on a project page (#31): opened from the keyboard, all the projects in it, axe clean, and
// no sideways scroll at 320 px while it is open.
for (const scheme of ['light', 'dark']) {
  const u = 'projects/ARA/';
  const { page } = await open(u, scheme, { width: 320, height: 720 });
  await page.locator('.places > summary').focus();
  await page.keyboard.press('Enter');
  const shown = await page.locator('.places nav a:visible').count();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const bad = (await axe(page)).map((v) => v.id);
  if (shown !== projects.length || over > 0 || bad.length) fail(`${u} (${scheme}) at 320 px: the project menu shows ${shown} of ${projects.length}, ${over} px of sideways scroll, axe: ${bad}`);
  else console.log(`ok: ${u} (${scheme}) at 320 px — Enter opens the menu of all ${shown} projects, axe clean, no sideways scroll`);
  await page.close();
}
// The docs on a phone (#478): every built /<name>/docs/ (AntHocNet's and each project's, #437), its index and its
// fidelity sheet where there is one (the widest tables), never scroll sideways; a wide table scrolls in its own box.
// Found over HTTP, as a visitor would: each project's /<id>/docs/ and its fidelity sheet, where served.
const served = async (u) => (await fetch(base + u).catch(() => null))?.ok === true;
const docsPages = [];
for (const id of projects.map((p) => p.id)) {
  if (await served(`${id}/docs/`)) docsPages.push(`${id}/docs/`, ...((await served(`${id}/docs/fidelity/`)) ? [`${id}/docs/fidelity/`] : []));
}
for (const u of docsPages) {
  const over = [];
  for (const width of [320, 360, 390]) {
    const { page } = await open(u, 'light', { width, height: 720 });
    const px = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (px > 0) over.push(`${px} px at ${width} px`);
    await page.close();
  }
  if (over.length) fail(`${u} scrolls sideways: ${over.join(', ')}`);
  else console.log(`ok: ${u} at 320, 360 and 390 px — no horizontal page scroll`);
}

{
  let pages = 0, entries = 0;
  for (const p of projects) {
    const { page } = await open(`projects/${p.id}/`, 'light');
    if (await page.locator('#refs-t').count()) {
      pages++;
      const hrefs = await page.locator('.refs li').evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll('a')].map((a) => a.getAttribute('href'))));
      if (!hrefs.length) fail(`projects/${p.id}/: a References section with no entry`);
      for (const h of hrefs) {
        entries++;
        if (h.length !== 1 || !/^https:\/\//.test(h[0])) fail(`projects/${p.id}/: a reference without one https link: ${JSON.stringify(h)}`);
      }
    }
    await page.close();
  }
  console.log(`ok: references — ${entries} entries on ${pages} project pages (a page whose bib is empty has none)`);
}

// /images/: what data/images.json says, one row per image.
{
  const { page } = await open('images/', 'light');
  const note = await page.locator('[data-images]').getAttribute('data-images');
  if (imagesData) {
    const rows = imagesData.packages.reduce((n, p) => n + p.images.length, 0);
    const got = await page.locator('.img-t tbody tr').count();
    const secs = await page.locator('section.img-pkg').evaluateAll((ss) => ss.map((s) => s.id));
    const want = imagesData.packages.map((p) => p.name);
    if (note !== imagesData.asOf) fail(`images/: the data's date is ${imagesData.asOf}, the page says ${note}`);
    if (got !== rows) fail(`images/: ${got} image rows, data/images.json has ${rows}`);
    if (secs.join() !== want.join()) fail(`images/: packages ${secs}, expected ${want}`);
    const digests = await page.locator('.img-t button[data-copy]').evaluateAll((bs) => bs.map((b) => b.dataset.copy));
    if (digests.length !== rows || digests.some((d) => !/^ghcr\.io\/swarm-routing\/[\w.-]+@sha256:[0-9a-f]{64}$/.test(d))) fail(`images/: a row without its full digest to copy`);
    if (!failed) console.log(`ok: images — ${want.length} packages, ${rows} images, each with its digest, as of ${note}`);
  } else if (note !== 'none') fail('images/: no data/images.json, yet the page does not say the data is not available');
  await page.close();
}

// /leaderboard/: what data/leaderboard.json says, one row per comparison, each with its run's manifest.
{
  const { page } = await open('leaderboard/', 'light');
  const pin = await page.locator('[data-leaderboard]').getAttribute('data-leaderboard');
  if (leaderboard) {
    // Each row by its id: its own verdict, and the manifest of its own run.
    const got = await page.locator('.lb-t tbody tr').evaluateAll((trs) => trs.map((tr) => [tr.id,
      tr.querySelector('.chip + .img-sub').textContent, tr.querySelector('td:last-child > a').href].join(' ')));
    const want = leaderboard.rows.map((r) => [`${r.family}-${r.reference}-${r.protocol}`, r.verdict,
      `https://github.com/${leaderboard.repo}/blob/${leaderboard.commit}/runs/${r.run}/manifest.json`].join(' '));
    if (pin !== leaderboard.commit) fail(`leaderboard/: the data's commit is ${leaderboard.commit}, the page says ${pin}`);
    const odd = [...got.filter((g) => !want.includes(g)), ...want.filter((w) => !got.includes(w))];
    if (odd.length || got.length !== want.length) fail(`leaderboard/: ${got.length} rows, expected ${want.length}; not in both: ${odd.join('; ')}`);
    if (!failed) console.log(`ok: leaderboard — ${want.length} rows, each with its verdict and its run's manifest, benchmarks at ${pin.slice(0, 7)}`);
  } else if (pin !== 'none') fail('leaderboard/: no data/leaderboard.json, yet the page does not say the results are not available');
  await page.close();
}

// /results/: the seeds behind the leaderboard's rows (#56).
{
  const { page } = await open('results/', 'light');
  const pin = await page.locator('[data-results]').getAttribute('data-results');
  if (leaderboard && pin !== 'none') {
    const all = await page.locator('.rs').evaluateAll((as) => as.map((a) => ({
      key: [a.dataset.family, a.dataset.a, a.dataset.b].join(), verdict: a.querySelector('.rs-v').textContent,
      dots: a.querySelectorAll('.rs-dot').length, rows: a.querySelectorAll('tbody tr').length, run: a.querySelector('.note a').href, shown: !a.hidden })));
    if (pin !== leaderboard.commit) fail(`results/: at ${pin}, the leaderboard at ${leaderboard.commit}`);
    if (all.length !== 3 * leaderboard.rows.length) fail(`results/: ${all.length} charts, expected three per leaderboard row`);
    for (const r of leaderboard.rows) {
      const mine = all.filter((c) => c.key === [r.family, r.protocol, r.reference].join());
      if (mine.length !== 3 || mine.some((c) => c.verdict !== r.verdict || c.dots < 1 || c.dots > r.n || c.rows !== r.n
        || !c.run.endsWith(`/blob/${pin}/runs/${r.run}/manifest.json`))) fail(`results/: ${r.family} ${r.protocol}: ${JSON.stringify(mine)}`);
    }
    if (all.length) {
      const first = all.filter((c) => c.shown).length;
      if (!first || first === all.length) fail(`results/: ${first} of ${all.length} charts shown at first`);
      const { family, protocol } = leaderboard.rows.at(-1);
      await page.selectOption('#rs-pick select[name=family]', family);
      await page.selectOption('#rs-pick select[name=metric]', 'nrl');
      await page.selectOption('#rs-pick select[name=a]', protocol);
      const shown = () => page.locator('.rs:visible').evaluateAll((as) => as.map((a) => [a.dataset.family, a.dataset.metric, a.dataset.a].join()).join(' '));
      const want = [family, 'nrl', protocol].join();
      if (await shown() !== want) fail(`results/: chose ${want}, shown ${await shown()}`);
      await page.reload();
      if (await shown() !== want) fail(`results/: the address does not keep the choice: ${page.url()}`);
      // a link to one chart shows it; a choice made there is kept too, not undone by the link
      const other = await page.locator(`.rs[data-metric="pdr"][data-family="${family}"][data-a="${protocol}"]`).first().getAttribute('id');
      await page.goto(`${base}results/#${other}`);
      await page.reload();
      if (!(await page.locator(`#${other}`).isVisible())) fail(`results/#${other}: the linked chart is hidden`);
      await page.selectOption('#rs-pick select[name=metric]', 'nrl');
      await page.reload();
      if (await shown() !== want) fail(`results/: a choice made on a chart's link is lost on a reload: ${page.url()}`);
    }
    if (!failed) console.log(`ok: results — ${all.length} charts, a dot per seed, each with its verdict and its run's manifest; the selectors filter them`);
  } else if (leaderboard) fail('results/: data/leaderboard.json is there, yet the page has no results (python3 tools/results_data.py)');
  await page.close();
}

// The generated fields: status, quests, the colony level, the data's date.
{
  const { page } = await open('', 'light');
  const level = (await page.locator('.xp-v').textContent()).replace(/\s+/g, ' ').trim();
  if (hubData) {
    const epics = Object.values(hubData.repos).flatMap((r) => r.epics);
    const want = `${epics.reduce((n, e) => n + e.completed, 0)}/ ${epics.reduce((n, e) => n + e.total, 0)} sub-issues closed`;
    if (level !== want) fail(`hub: the colony level reads "${level}", data/hub.json says "${want}"`);
    const dates = await page.locator('time[data-asof]').evaluateAll((ts) => ts.map((t) => t.getAttribute('datetime')));
    if (!dates.length || dates.some((d) => d !== hubData.asOf)) fail(`hub: the data's date is ${hubData.asOf}, the page shows ${JSON.stringify(dates)}`);
  } else if (!/^–$/.test(level)) fail(`hub: no data/hub.json, yet the colony level reads "${level}"`);
  const locked = await page.locator('.colony .place[data-status="planned"]').count();  // both drawings
  const padlocks = await page.locator('.colony .padlock').count();
  if (locked !== padlocks) fail(`map: ${padlocks} padlocks for ${locked} planned places`);
  await page.close();
  let known = 0;
  for (const p of projects) {
    const { page } = await open(`projects/${p.id}/`, 'light');
    const st = await page.locator('p.status').getAttribute('data-status').catch(() => null);
    const has = hubData && hubData.repos[p.repo.split('/')[1]];
    if (!st) fail(`projects/${p.id}/: no status`);
    else if (!has) {
      if (st !== 'unknown' || !/not available/i.test(await page.locator('p.status').textContent())) fail(`projects/${p.id}/: no data for it, yet its status is ${st}`);
    } else {
      known++;
      if (st === 'unknown') fail(`projects/${p.id}/: data/hub.json has ${p.repo}, yet its status is not available`);
      const src = await page.locator('p.status a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      if (!src.some((h) => h.startsWith(`https://github.com/${p.repo}/issues`))) fail(`projects/${p.id}/: the status does not link ${p.repo}'s issues`);
      if ((await page.locator('p.status time[data-asof]').getAttribute('datetime').catch(() => null)) !== hubData.asOf) fail(`projects/${p.id}/: the status does not show the data's date`);
      const quests = await page.locator('#quests .quests li a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      const want = has.epics.map((e) => e.url);
      if (quests.length !== want.length || want.some((u) => !quests.includes(u))) fail(`projects/${p.id}/: ${quests.length} quests, ${want.length} epics in data/hub.json`);
    }
    await page.close();
  }
  console.log(`ok: status — ${known} of ${projects.length} project pages computed from data/hub.json${hubData ? ` (${hubData.asOf})` : ' (none: every status reads "not available")'}; colony level "${level}"; ${padlocks} padlocks`);
}

// The old address of a project page (/arena/<id>/, until #102) lands on the new one, and so do a renamed
// repository's old ids (`was`, the renames of 2026-11-22): /projects/<was>/ and /arena/<was>/.
const olds = [['arena/', 'projects/'], [`arena/${projects[0].id}/`, `projects/${projects[0].id}/`]].concat(
  projects.flatMap((p) => (p.was || []).flatMap((w) => [[`projects/${w}/`, `projects/${p.id}/`], [`arena/${w}/`, `projects/${p.id}/`]])));
if (olds.length < 2 + 2 * 3) fail(`only ${olds.length - 2} old addresses of renamed projects to check`);
for (const [old, to] of olds) {
  const { page } = await open(old, 'light');
  await page.waitForURL((u) => !u.pathname.endsWith('/' + old), { timeout: 5000 }).catch(() => {});
  const at = new URL(page.url()).pathname;
  const want = '/' + to;
  if (!at.endsWith(want)) fail(`${old}: did not redirect to ${want} (at ${at})`);
  else console.log(`ok: ${old} redirects to ${want}`);
  await page.close();
}

// How to cite: where a project page has the block, its text names a version or a DOI, and Copy works.
{
  let blocks = 0;
  for (const p of projects) {
    const { page } = await open(`projects/${p.id}/`, 'light');
    if (await page.locator('#cite-t').count()) {
      blocks++;
      const outs = await page.locator('.cite-out').allTextContents();
      if (outs.length !== 2 || !outs[1].startsWith('@')) fail(`projects/${p.id}/: the cite block needs a text and a BibTeX citation`);
      const dois = await page.locator('#cite a.doi').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      for (const d of dois) if (!/^https:\/\/doi\.org\/10\./.test(d)) fail(`projects/${p.id}/: a DOI link that is not a doi.org link: ${d}`);
      const tag = await page.locator('meta[name="citation_doi"]').evaluateAll((ms) => ms.map((m) => `https://doi.org/${m.content}`));
      if (tag.join() !== (dois[0] || '')) fail(`projects/${p.id}/: citation_doi is ${tag.join() || 'missing'}, the cite block says ${dois[0]}`);
      const b = page.locator('#cite [data-copy]').first();
      if ((await b.getAttribute('data-copy')) !== outs[0]) fail(`projects/${p.id}/: the copy button does not carry the citation shown`);
    }
    await page.close();
  }
  console.log(`ok: cite — ${blocks} project pages say how to cite the project (a repository without a CITATION.cff has no block)`);
}

// llms.txt and llms-full.txt (#234): served as text, a title and a summary first, every project page linked.
for (const name of ['llms.txt', 'llms-full.txt']) {
  const r = await fetch(base + name);
  const text = r.ok ? await r.text() : '';
  const lines = text.split('\n').filter((x) => x.trim());
  if (!r.ok) fail(`${name}: HTTP ${r.status}`);
  else if (!(r.headers.get('content-type') || '').startsWith('text/plain')) fail(`${name}: served as ${r.headers.get('content-type')}`);
  else if (!lines[0]?.startsWith('# ') || !lines[1]?.startsWith('> ')) fail(`${name}: does not open with a title and a summary`);
  else {
    const missing = projects.filter((p) => !text.includes(`](https://swarm-routing.github.io/projects/${p.id}/)`));
    if (missing.length) fail(`${name}: no link to ${missing.map((p) => p.id).join(', ')}`);
    else console.log(`ok: ${name} — a title, a summary and all ${projects.length} project pages`);
  }
}

// No page scrolls sideways, and the folded bar is one row, at 320 px and around the widths where the layout changes
// (#602). The site ships no font, so the visitor's decide how wide the bar is: a wide and a narrow one. The game's bar is
// also read in Portuguese, the longest.
{
  const kinds = ['', 'projects/ARA/', 'AntHocNet/', 'AntHocNet/experiment.html', 'AntHocNet/docs/', 'AntHocNet/api/', 'ARA/', 'ARA/docs/', 'ARA/api/', 'duel/', 'duel/compare/',
    'pt-BR/', 'pt-BR/projects/sim-tools/', 'pt-BR/duel/', 'pt-BR/duel/compare/']
    .filter((u) => fs.existsSync(path.join(ROOT, u, u.endsWith('.html') ? '' : 'index.html')));
  for (const font of ['DejaVu Sans', 'Liberation Sans']) for (const [u, locale] of kinds.map((k) => [k, 'en-US']).concat(kinds.includes('AntHocNet/') ? [['AntHocNet/', 'pt-BR'], ['AntHocNet/experiment.html', 'pt-BR']] : [])) {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 720 }, locale, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    await p.goto(base + u);
    await p.addStyleTag({ content: `:root:root:root { --font: "${font}", sans-serif; --font-display: "${font}", sans-serif; }` });
    // A font that is not there would leave the fallback measured under its name.
    const there = await p.evaluate((f) => new FontFace('probe', `local("${f}")`).load().then(() => true, () => false), font);
    if (!there) {
      if (process.env.CI) fail(`${font} is not installed: the page widths were not measured with it`);
      else console.log(`skipped: /${u} with ${font}, which is not installed (CI has it)`);
      await ctx.close();
      continue;
    }
    if (locale === 'pt-BR') await p.waitForFunction(() => document.documentElement.lang === 'pt-BR');
    const bad = [];
    for (const width of [320, 720, 721, 768, 910, 911]) {
      await p.setViewportSize({ width, height: 720 });
      const [over, row] = await p.evaluate(() => [document.documentElement.scrollWidth - document.documentElement.clientWidth, document.querySelector('.ahn-bar .ahn-row').getBoundingClientRect().height]);
      if (over > 0 || row > 60) bad.push(`${width} px: ${over} px of sideways scroll, the bar's row ${Math.round(row)} px tall`);
    }
    if (bad.length) fail(`/${u} (${locale}, ${font}): ${bad.join('; ')}`);
    else console.log(`ok: /${u} (${locale}, ${font}) — no sideways scroll and a one-row bar from 320 to 911 px`);
    await ctx.close();
  }
}

// 8. The site's search (#35).
{
  const books = [...FILES.keys()].filter((f) => /^\/[^/]+\/docs\/search\/search_index\.json$/.test(f)).length;
  const results = (page) => page.evaluate(() => [...document.querySelectorAll('#find-list [role="group"]')].map((g) => ({
    name: g.getAttribute('aria-label'), at: [...g.querySelectorAll('[role="option"]')].map((o) => o.href) })));
  const settled = async (page, q) => {  // every docs index answers when it arrives
    await page.waitForLoadState('networkidle');
    await page.waitForFunction((t) => document.querySelector('#find-q').value === t && document.querySelector('#find-list [role="option"]'), q, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
    return results(page);
  };
  const { page, errors } = await open('', 'light');
  await page.keyboard.press('/');
  await page.locator('dialog #find-q').waitFor({ timeout: 5000 }).catch(() => fail('search: the / key opened no box'));
  for (const q of ['pheromone', 'wire format', 'ns3-dev', 'c++']) {
    await page.locator('#find-q').fill(q);
    const groups = await settled(page, q);
    const hub = groups[0]?.name === 'Colony Arena' ? groups[0].at.length : 0;
    const dead = [];
    for (const at of groups.flatMap((g) => g.at)) {
      const u = new URL(at);
      const f = FILES.get(decodeURIComponent(u.pathname).replace(/\/$/, '/index.html'));
      if (!f) dead.push(at);
      else if (u.hash && !fs.readFileSync(f, 'utf8').includes(`id="${decodeURIComponent(u.hash.slice(1))}"`)) dead.push(at);
    }
    const first = (await page.locator('#find-0').textContent()).toLowerCase();
    if (!first.includes(q)) fail(`search "${q}": the first result does not show the words: ${first.slice(0, 160)}`);
    if (!hub || (books && groups.length < 2) || dead.length) fail(`search "${q}": ${hub} hub results, ${groups.length} groups with ${books} docs built; dead: ${dead.join(', ') || 'none'}`);
    else console.log(`ok: search "${q}" — ${groups.map((g) => `${g.name} ${g.at.length}`).join(', ')}, every address there`);
  }
  await page.locator('#find-q').fill('<family>');  // the hub's index is text: this is a word of it, not a tag
  await settled(page, '<family>');
  if (!(await page.locator('#find-0').textContent().catch(() => '')).includes('<family>')) fail('search "<family>": the result does not show it');
  await page.locator('#find-q').fill('zzqqxx');
  await page.waitForFunction(() => /Nothing/.test(document.querySelector('.find-say').textContent), null, { timeout: 5000 }).catch(() => fail('search: no word when nothing matches'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');  // the first may only clear the field
  if (await page.locator('dialog[open]').count()) fail('search: Escape does not close the box');
  // By keyboard alone, from the bar's Search: type, two down, one up, Enter.
  await page.locator('.ahn-find').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement.id === 'find-q', null, { timeout: 5000 }).catch(() => fail('search: Enter on the bar\'s Search does not put the focus in the box'));
  await page.keyboard.type('byte-identical');
  await settled(page, 'byte-identical');
  for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp']) await page.keyboard.press(k);
  const chosen = await page.evaluate(() => { const o = document.getElementById(document.activeElement.getAttribute('aria-activedescendant')); return o && o.getAttribute('aria-selected') === 'true' && o.id === 'find-0' && o.href; });
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => u.href === chosen, { timeout: 5000 }).catch(() => {});
  if (!chosen || page.url() !== chosen) fail(`search by keyboard: chose ${chosen}, went to ${page.url()}`);
  else console.log(`ok: search by keyboard — opened ${chosen.replace(base, '/')}`);
  if (errors.length) fail(`search: ${errors.join('; ')}`);
  await page.close();

  for (const [name, viewport] of [['1280 px', { width: 1280, height: 900 }], ['320 px', { width: 320, height: 640 }]]) for (const scheme of ['light', 'dark']) {
    for (const [u, act] of [['projects/ARA/', (p) => p.locator('.ahn-find').click()], ['search/', async () => {}]]) {
      const { page: p } = await open(u, scheme, viewport);
      await act(p);
      await p.locator('#find-q').fill('wire format');
      const n = (await settled(p, 'wire format')).length;
      await p.keyboard.press('ArrowDown');
      const bad = await axe(p);
      const over = await p.evaluate(() => { const r = document.querySelector('.find').getBoundingClientRect(); return document.documentElement.scrollWidth > document.documentElement.clientWidth || r.left < 0 || r.right > innerWidth; });
      if (!n || bad.length || over) fail(`search on /${u} (${scheme}, ${name}): ${n} groups, ${over ? 'wider than the screen, ' : ''}axe: ${bad.map((v) => v.id).join(', ') || 'clean'}`);
      else console.log(`ok: search on /${u} (${scheme}, ${name}) — ${n} groups, axe clean`);
      await p.close();
    }
  }
  // The box cannot load: the link still leads to /search/.
  const p = await browser.newPage();
  await p.route('**/arena/find.js', (r) => r.abort());
  await p.goto(base);
  await p.locator('.ahn-find').click();
  await p.waitForURL('**/search/', { timeout: 5000 }).catch(() => fail(`search: without its script the link leads to ${p.url()}`));
  // Not even there: the page's own links stay.
  await p.route('**/arena/find.js?*', (r) => r.abort());
  await p.reload();
  if (!(await p.locator('#find-page a[href="../projects/"]').isVisible())) fail('search: /search/ without its script shows no links');
  else console.log('ok: search — /search/ without its script lists where to go');
  await p.unroute('**/arena/find.js?*');
  await p.route('**/search.json', (r) => r.abort());
  await p.reload();
  await p.locator('#find-q').waitFor();
  await p.locator('#find-page a[href="../projects/"]').waitFor({ timeout: 5000 })
    .then(() => console.log('ok: search — /search/ without its index lists where to go'), () => fail('search: /search/ without its index shows no links'));
  await p.unroute('**/search.json');
  // One docs index does not load: the box says which.
  if (FILES.has('/ARA/docs/search/search_index.json')) {
    await p.route('**/ARA/docs/search/search_index.json', (r) => r.abort());
    await p.goto(`${base}search/`);
    await p.locator('#find-q').fill('pheromone');
    await p.waitForFunction(() => /result.*Not searched.*ARA/.test(document.querySelector('.find-say').textContent), null, { timeout: 5000 })
      .then(() => console.log('ok: search — names the docs whose index did not load'), () => fail('search: does not say that an index is missing'));
    await p.unroute('**/ARA/docs/search/search_index.json');
  }
  // What is typed goes into no address, which the analytics tag reads, no request and no dataLayer.
  await p.unroute('**/arena/find.js');
  const sent = [];
  p.on('request', (r) => { if (/pheromone/i.test(`${r.url()} ${r.postData() || ''}`)) sent.push(r.url()); });
  for (const u of ['search/', '', 'pt-BR/search/']) {
    await p.goto(base + u);
    await p.evaluate(() => { window.went = []; for (const f of ['pushState', 'replaceState']) { const was = history[f]; history[f] = function (...a) { window.went.push(String(a[2])); return was.apply(this, a); }; } });
    if (!u) await p.locator('.ahn-find').click();
    await p.locator('#find-q').pressSequentially('pheromone');
    const n = (await settled(p, 'pheromone')).length;
    if (await p.locator('#find-list [role="group"]:not([lang="en"])').count()) fail(`search on /${u}: results, always English, without lang="en"`);
    const { went, layer } = await p.evaluate(() => ({ went: window.went, layer: JSON.stringify((window.dataLayer || []).map((x) => (x.length === undefined ? x : [...x]))) }));
    if (!n || p.url() !== base + u || went.length || sent.length || /pheromone/i.test(layer)) fail(`search on /${u}: ${n} groups; what was typed left the box: ${[p.url(), ...went, ...sent, layer].join(' ')}`);
    else console.log(`ok: search on /${u} — what is typed is in no address, request or dataLayer`);
  }
  // The same for AntHocNet's own docs search, when nothing matches and when Enter comes before its index;
  // Escape after that Enter takes it back.
  if (FILES.has('/AntHocNet/docs/index.html')) for (const [word, late, escape] of [['zzqqxx', false], ['pheromone', true], ['pheromone', true, true]]) {
    const at = [];
    const seen = (r) => { if (r.url().includes(word)) at.push(r.url()); };
    p.on('request', seen);
    await p.goto(`${base}AntHocNet/docs/`);
    const first = late && !escape ? await p.evaluate(async (w) => {
      const { search } = await import('/AntHocNet/docs/assets/ahn/shell.js?first');  // its own copy: the page's has no index yet
      const { root } = document.querySelector('.ahn-search').dataset;
      return new URL(`${root}docs/${(await search(root, w))[0].location}`, location.href).href;
    }, word) : p.url();
    let release;  // the index waits for the keys, however slow the runner is
    const pressed = new Promise((ok) => { release = ok; });
    if (late) await p.route('**/search_index.json', async (r) => { await pressed; await r.continue(); });
    await p.locator('#ahn-q').pressSequentially(word);
    if (!late) await p.locator('.ahn-results small').first().waitFor();
    await p.keyboard.press('Enter');
    if (escape) await p.keyboard.press('Escape');
    release();
    // Where nothing may open, ask the page's own copy the same: its pending search is answered first. (A page that leaves breaks this off.)
    const ended = late && !escape ? p.waitForURL(first, { timeout: 10000 }) : p.evaluate(async (w) => {
      const { search } = await import('/AntHocNet/docs/assets/ahn/shell.js');
      await search(document.querySelector('.ahn-search').dataset.root, w);
      await new Promise((ok) => setTimeout(ok, 300));
    }, word);
    const done = await ended.then(() => true, () => false);
    const shown = escape && await p.locator('.ahn-results').isVisible();
    if (!done || at.length || p.url() !== first || shown) fail(`docs search "${word}"${late ? ' before its index' : ''}${escape ? ', then Escape' : ''}: at ${p.url()}, not ${first}${shown ? ', the results open' : ''}${done ? '' : escape || !late ? ', a page was opening' : ', it did not open in 10 s'}; sent: ${at.join(' ') || 'nothing'}`);
    else console.log(`ok: docs search "${word}"${escape ? ' before its index, then Escape: stays' : late ? ' before its index, opened the first result' : ', no result'} — in no address or request`);
    p.off('request', seen);
    if (late) await p.unroute('**/search_index.json');
  }
  await p.close();
  // The game and the docs have the same bar: Search opens the box over them too.
  for (const u of ['AntHocNet/#manet?seed=1', 'AntHocNet/docs/', 'ARA/', 'ARA/docs/'].filter((v) => FILES.has(`/${v.split('#')[0]}index.html`))) {
    const g = await browser.newPage();
    await g.goto(base + u);
    await g.waitForTimeout(800);
    await g.locator('.ahn-find').click();
    await g.locator('dialog #find-q').fill('pheromone');
    if (!(await settled(g, 'pheromone')).length) fail(`search on /${u}: no results`);
    else console.log(`ok: search on /${u}`);
    await g.close();
  }
}

// Google Tag Manager (#494): the loader runs on the hub, after the consent mode default (#499),
// and its request never leaves the smoke.
{
  const p = await browser.newPage();
  const sent = [];
  p.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) sent.push(r.url()); });
  await p.goto(base);
  const gtm = await p.evaluate(() => ({
    pushed: (window.dataLayer || []).some((e) => e && e.event === 'gtm.js'),
    consent: (window.dataLayer || []).findIndex((e) => e && e[0] === 'consent' && e[1] === 'default'),
    loader: (window.dataLayer || []).findIndex((e) => e && e.event === 'gtm.js'),
    src: [...document.scripts].map((s) => s.src).filter((s) => s.startsWith('data:')).length,
  }));
  if (!gtm.pushed || !gtm.src) fail(`gtm: the loader did not run on the hub: ${JSON.stringify(gtm)}`);
  else if (gtm.consent < 0 || gtm.consent > gtm.loader) fail(`gtm: no consent default before the loader: ${JSON.stringify(gtm)}`);
  else if (sent.length) fail(`gtm: requests left the smoke: ${sent.join(', ')}`);
  else console.log('ok: gtm — the consent default, then the loader ran on the hub, its script stubbed, no request left the smoke');
  await p.close();
}

await browser.close();
srv.close();
console.log(failed ? `hub smoke: FAIL (${failed})` : 'hub smoke: PASS');
process.exit(failed ? 1 : 0);
