// Browser smoke for the learn site (#548). Serves an assembled site and, in
// headless Chromium:
//   1. opens every world, runs it, and requires no console errors and at
//      least one backward ant and one delivered packet in the event stream;
//   2. plays mission 2 ("Send the scouts") to completion with scripted input,
//      and again in Portuguese (2b, #622); the tuning bench (2c, #638); the X-ray on touch (2d, #637); the ns-3 export (2e, #640);
//      Experiment mode (2f, #99: a small experiment from its link fills the table, twice the same CSV, a seed's dot keeps its tooltip, axe day and night;
//      2g: a core that fails to load is reported and the next run recovers);
//   3. runs axe-core on the front page as a first visit sees it (the hub up
//      over the default world) and beside a running world; any violation fails;
//   3b. the site shell (#626): the hub's buttons and #play, the one top bar
//      on every docs page (axe on each one, from mkdocs' sitemap, day and
//      night), the game, a docs page and the Workshop on a phone,
//      with its five places, and -- when the docs and API are assembled in
//      (web/build-pages.sh) -- the bar, the Try-it rail and axe on a docs
//      page and an API page, day and night; axe on one API page per Doxygen
//      template (#645); and old URLs landing on their new page with the query
//      and hash intact (#648);
//   4. checks the default world is mixed (some phones walk, some stand still)
//      and that every satellite moves along its orbit;
//   5. goes offline after one visit and requires the game to reload and
//      deliver from the service worker's cache (#624).
//
// Usage: node web/test/smoke.mjs <assembled-site-root>   (web/build-site.sh's output)
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's pre-installed one)
// Needs: playwright-core and axe-core resolvable from the working directory
//        (CI installs both, pinned, with npm in a scratch directory).
import http from 'node:http';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockTags } from './no-tags.mjs';

if (!process.argv[2]) { console.error('usage: smoke.mjs <site-root>'); process.exit(2); }
const root = path.resolve(process.argv[2]);  // absolute, so a relative argument works everywhere below
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const siteRoot = root;
let gone = '';  // a path whose requests get no answer (5c)
let prelude = '';  // what sw.js is served with in front (5c)
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (p === gone) { req.destroy(); return; }
  if (p.endsWith('/')) p += 'index.html';
  // Serve only files inside the site root: resolve, then compare whole path
  // components, so neither `..` nor a sibling folder whose name starts with
  // the root's (`<root>-other`) can be reached.
  const f = path.resolve(siteRoot, '.' + path.sep + p);
  if (!f.startsWith(siteRoot + path.sep)) { res.writeHead(404); res.end(); return; }  // before any fs call
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  if (prelude && p === '/sw.js') res.write(prelude);
  fs.createReadStream(f).pipe(res);
});
// Loopback only; with a host, listen() resolves it first, so wait for it.
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;

// CHROMIUM wins; else the pre-installed dev-container browser if present;
// else whatever `playwright install chromium` put in Playwright's cache (CI).
const preinstalled = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const executablePath = process.env.CHROMIUM || (fs.existsSync(preinstalled) ? preinstalled : undefined);
const browser = blockTags(await chromium.launch({ executablePath }));  // no Google Tag Manager request leaves the smoke (#494)
let failed = 0;
const fail = (msg) => { console.log('FAIL: ' + msg); failed++; };

/** Opens every url in one colour scheme: the top bar, one breadcrumb, no page
    error (but `notOurs`), axe (serious/critical). */
async function sweep(urls, scheme, what, notOurs) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
  let problems = [];
  p.on('pageerror', (e) => { if (!notOurs?.test(e.message)) problems.push('page error: ' + e.message); });
  await p.addInitScript({ content: axeSource });
  let bad = 0;
  for (const u of urls) {
    problems = [];
    await p.goto(base + u, { waitUntil: 'load' });
    if (!await p.locator('.ahn-bar').count()) problems.push('no top bar');
    if (await p.locator('.ahn-crumb [aria-current="page"]').count() !== 1) problems.push('no breadcrumb');
    problems.push(...await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; '))));
    if (problems.length) { bad++; fail(`${u} (${scheme}): ${problems.join(' | ')}`); }
  }
  await p.close();
  if (!bad) console.log(`ok: ${what} (${scheme}) — top bar, breadcrumb, no page errors, axe clean`);
}

// Every docs page (#626): from mkdocs' sitemap, each one loads without a
// page error, carries the top bar, and passes axe (serious/critical), day
// and night (the night palette is a separate set of colours to get wrong).
// It runs beside the checks below, which mostly wait for a world, and the end
// of this file waits for it (#47). One page at a time: a page costs the
// browser almost two seconds of CPU, and two or four at a time were slower.
const docsSweep = (async () => {
  if (!fs.existsSync(path.join(root, 'docs', 'index.html'))) return;  // the game alone (web/build-site.sh)
  const xml = fs.readFileSync(path.join(root, 'docs', 'sitemap.xml'), 'utf8');
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname.replace(/^\/AntHocNet\//, ''));
  // Material loads mermaid from a CDN; whether the CDN answered is not
  // what this checks (and CI must not fail on a CDN hiccup).
  for (const scheme of ['light', 'dark']) await sweep(urls, scheme, `all ${urls.length} docs pages`, /^Invalid script: https?:\/\//);
})().catch((e) => fail('docs pages: ' + e.message));

async function page(hash) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base + hash);
  return { p, errors };
}

/** Wait until the page has loaded its world. The clock cannot tell: the static page already reads "t 0:00.00", and
 *  load() sets the world's own speed, so a speed set before it is lost and nothing may happen in the window (#24). */
const loaded = (p) => p.evaluate(async () => {
  const { playground } = await import('./js/app.js');
  for (let i = 0; !playground.world && i < 300; i++) await new Promise((r) => setTimeout(r, 50));
  return !!playground.world;
});
/** Links on the page that leave this build for the deployed site (#113). */
const strays = (p) => p.evaluate(() => [...document.querySelectorAll('a[href^="https://swarm-routing.github.io/"]')].map((a) => a.href));

// 1. Every world runs and the core does its job in it.
for (const world of ['line', 'manet', 'town', 'mesh', 'fanet', 'vanet', 'satellite']) {
  const { p, errors } = await page(`#${world}?seed=1`);
  if (!await loaded(p)) fail(`${world}: the world is not up after 15 s`);
  // Count kinds from the event stream: subscribe through the playground hook.
  const counts = await p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    const c = { backward: 0, deliver: 0 };
    playground.on((e) => {
      if (e.kind === 1 && e.b === 18) c.backward++;
      if (e.kind === 4) c.deliver++;
    });
    playground.setSpeed(20);
    await new Promise((r) => setTimeout(r, 6000));
    return c;
  });
  if (world === 'line') {  // the game's own links to the site's other pages stay in this build, once i18n has written them
    const out = await strays(p);
    if (out.length) fail(`the game links the deployed site instead of this build: ${out.join(' ')}`);
  }
  if (errors.length) fail(`${world}: console errors: ${errors.join(' | ')}`);
  if (counts.backward < 1) fail(`${world}: no backward ant in 6 s at 20x`);
  if (counts.deliver < 1) fail(`${world}: no delivered packet in 6 s at 20x`);
  if (!errors.length && counts.backward && counts.deliver) {
    console.log(`ok: ${world} — ${counts.backward} backward ants, ${counts.deliver} deliveries, no console errors`);
  }
  await p.close();
}

// 1a. With the keyboard alone: `]` selects a node, Enter picks it as the flow's source, then as its destination (#17).
{
  const { p, errors } = await page('#line?seed=1');
  await loaded(p);
  const flows = () => p.evaluate(async () => (await import('./js/app.js')).playground.flows.map((f) => [f.src, f.dst]));
  const before = (await flows()).length;
  await p.locator('[data-tool="flow"]').focus();
  await p.keyboard.press('Enter');
  await p.locator('#map').focus();
  for (const key of [']', 'Enter', ']', ']', 'Enter']) await p.keyboard.press(key);
  const after = await flows();
  const made = after.slice(before);
  if (errors.length || made.length !== 1 || made[0][0] !== 0 || made[0][1] !== 2) fail(`keyboard flow: made ${JSON.stringify(made)}, expected [[0,2]]; ${errors.join(' | ')}`);
  else console.log('ok: keyboard flow — ], Enter, ], ], Enter makes a flow from node 0 to node 2');
  await p.close();
}

// 1b. ADR-0019: a world changes the scenario, never the protocol defaults.
{
  const { p } = await page('#manet?seed=1');
  await p.waitForFunction(() => document.getElementById('clock')?.textContent.includes('t 0:0'), null, { timeout: 15000 });
  const configs = await p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    // The static page already reads "t 0:00.00", so the clock wait above can
    // return before the engine is up: wait for the core itself.
    for (let i = 0; !playground.M && i < 300; i++) await new Promise((r) => setTimeout(r, 50));
    const keys = ['betaData', 'betaAnts', 'alpha', 'helloInterval', 'proactiveInterval', 'enableProactive', 'enableMultipath', 'enableRepair'];
    const out = {};
    for (const world of playground.M.scenarios()) {
      const w = new playground.M.World(1, world);
      const now = Object.fromEntries(w.tunables().map((x) => [x.key, x.value]));
      out[world] = keys.map((k) => `${k}=${now[k]}`).join(' ');
      w.delete();
    }
    return out;
  });
  const distinct = new Set(Object.values(configs));
  if (distinct.size !== 1) fail(`worlds differ in protocol config: ${JSON.stringify(configs)}`);
  else console.log(`ok: all ${Object.keys(configs).length} worlds run the same protocol defaults (${[...distinct][0]})`);
  await p.close();
}

// 2. Play mission 2 to the end.
{
  const { p, errors } = await page('#line?seed=1');
  await p.getByRole('button', { name: /1\.2 · Send the scouts/ }).click();
  await p.getByRole('button', { name: '5', exact: true }).click({ timeout: 15000 });
  await p.getByText('Done.').waitFor({ timeout: 60000 });
  const stars = await p.locator('#missionBody .stars').first().getAttribute('aria-label');
  if (errors.length) fail(`mission 2: console errors: ${errors.join(' | ')}`);
  else console.log(`ok: mission 2 completed (${stars})`);
  await p.close();
}

// 2b. Portuguese (#622): a viewer who picked pt-BR gets the page in it --
//     <html lang>, the chrome, a world that delivers, a mission played to the
//     end in Portuguese -- and axe finds nothing serious there either.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => { try { localStorage.setItem('ahn-lang', 'pt-BR'); } catch { /* none */ } });
  await p.goto(base + '#line?seed=1');
  // The clock's text is in the static page; the mission list is drawn by boot.
  await p.locator('#missionBody .missions button').first().waitFor({ timeout: 15000 });
  const lang = await p.evaluate(() => document.documentElement.lang);
  const tools = (await p.locator('.toolbox .titlebar').first().textContent()).trim();
  if (lang !== 'pt-BR' || tools !== 'Ferramentas') fail(`pt-BR: lang=${lang}, tools title "${tools}"`);
  await p.getByRole('button', { name: /1\.2 · Mande as batedoras/ }).click();
  await p.getByRole('button', { name: '5', exact: true }).click({ timeout: 15000 });
  await p.getByText('Pronto.').waitFor({ timeout: 60000 }).catch(() => fail('pt-BR: mission 2 did not finish'));
  const debrief = (await p.locator('#missionBody').textContent()) || '';
  if (!/Foram 5 saltos/.test(debrief)) fail(`pt-BR: mission debrief not in Portuguese: ${debrief.slice(0, 120)}`);
  await p.addScriptTag({ content: axeSource });
  const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('; ')}`));
  if (result.length) fail(`axe (pt-BR): ${result.join(' | ')}`);
  if (errors.length) fail(`pt-BR: page errors: ${errors.join(' | ')}`);
  if (!result.length && !errors.length && lang === 'pt-BR') console.log('ok: pt-BR — chrome, mission 2 played to the end, axe clean');
  await p.close();
}

// 2c. The tuning bench (#638): every exposed field shows its doc, default,
//     provenance and attribute; moving one restarts the world with a ghost
//     beside it and writes the ns-3 line; axe is clean with the bench open.
{
  const { p, errors } = await page('#mesh?seed=2');
  await p.waitForFunction(() => document.getElementById('clock')?.textContent.includes('t 0:0'), null, { timeout: 15000 });
  await p.locator('#benchWin summary').click();
  const rows = await p.locator('#benchBody .bench-row').count();
  const attrs = await p.locator('#benchBody .bench-row p code').count();
  if (rows < 8 || attrs < rows) fail(`bench: ${rows} rows, ${attrs} attributes`);
  await p.locator('#bench-betaData').evaluate((el) => { el.value = '10'; el.dispatchEvent(new Event('change')); });
  await p.locator('.speeds button').last().click();
  await p.waitForFunction(() => document.querySelectorAll('#benchBody .bench-stats tbody tr').length === 2, null, { timeout: 15000 })
    .catch(() => fail('bench: the ghost comparison never appeared'));
  const line = (await p.locator('#benchBody .bench-line').textContent()).trim();
  if (line !== '--ns3::anthocnet::RoutingProtocol::BetaData=10') fail(`bench: ns-3 line "${line}"`);
  await p.addScriptTag({ content: axeSource });
  const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('; ')}`));
  if (result.length) fail(`axe (bench open): ${result.join(' | ')}`);
  if (errors.length) fail(`bench: console errors: ${errors.join(' | ')}`);
  if (!result.length && !errors.length && line.endsWith('BetaData=10')) console.log(`ok: tuning bench — ${rows} fields, ghost running, line "${line}", axe clean`);
  await p.close();
}

// 2d. The X-ray (#637), on a touch screen: select a node from the keyboard,
//     tap one of its recent ants -- the world pauses and the Query window
//     shows the ant's fields and its bytes, coloured per field -- axe clean.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, hasTouch: true });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base + '#line?seed=1');
  await p.locator('#missionBody .missions button').first().waitFor({ timeout: 15000 });
  await p.locator('.speeds button').last().click();
  await p.waitForTimeout(3000);
  await p.locator('#map').focus();
  await p.keyboard.press(']');
  const chip = p.locator('#inspBody button.chip-btn').first();
  await chip.waitFor({ timeout: 15000 }).catch(() => fail('x-ray: no recent ants listed for node 0'));
  // The window is drawn anew several times a second while the world runs: a slow press on an ant still opens it, and
  // an ant focused from the keyboard keeps its focus; Back returns to the list, also from the keyboard.
  const opened = () => p.locator('#inspBody .xray-bytes').waitFor({ timeout: 2000 }).then(() => true, () => false);
  await p.evaluate(() => document.getElementById('inspBody').scrollIntoView({ block: 'center' }));
  // Measured in the page: boundingBox() is null when the window is drawn anew between its two steps (6 % of calls).
  const at = await p.evaluate(() => { const r = document.querySelector('#inspBody button.chip-btn').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await p.mouse.move(...at);
  await p.mouse.down();
  await p.waitForTimeout(1000);
  await p.mouse.up();
  const slow = await opened();
  if (slow) await p.locator('#inspBody > div > button').last().press('Enter');
  const back = await chip.waitFor({ timeout: 2000 }).then(() => true, () => false);
  await p.locator('.speeds button').last().click();
  await p.locator('#map').focus();
  for (let n = 0; n < 40 && !(await p.evaluate(() => document.activeElement.matches('#inspBody .chip-btn'))); n++) await p.keyboard.press('Tab');
  await p.waitForTimeout(1000);
  await p.keyboard.press('Enter');
  const keyed = await opened();
  if (keyed) await p.locator('#inspBody > div > button').last().click();
  if (!slow || !back || !keyed) fail(`x-ray: a slow press opens an ant ${slow}, Back returns ${back}, Tab and Enter open one ${keyed}`);
  else console.log('ok: x-ray — a slow press and the keyboard open an ant while the world runs');
  await p.locator('.speeds button').last().click();
  await chip.waitFor({ timeout: 5000 });
  await chip.tap();
  const spans = await p.locator('#inspBody .xray-bytes .xr').count().catch(() => 0);
  const fields = await p.locator('#inspBody .xray-fields tbody tr').count().catch(() => 0);
  const paused = await p.locator('.speeds button[data-speed="0"]').getAttribute('aria-pressed');
  if (spans < 9 || fields < 9 || paused !== 'true') fail(`x-ray: ${spans} byte ranges, ${fields} fields, paused=${paused}`);
  await p.addScriptTag({ content: axeSource });
  const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('; ')}`));
  if (result.length) fail(`axe (x-ray): ${result.join(' | ')}`);
  if (errors.length) fail(`x-ray: page errors: ${errors.join(' | ')}`);
  if (spans >= 9 && !result.length && !errors.length) console.log(`ok: x-ray — tap paused the world, ${fields} fields, ${spans} byte ranges, axe clean`);
  await p.close();
}

// 2d'. The inspector's note follows the chance, not the pheromone (#406). With
//      betaData = 1000 and hopTimeSec = 10 (both inside the core's bounds) the
//      power underflows: the core holds pheromone and gives every hop a chance
//      of zero. The table still lists the hops, at 0 %, under the note that
//      there is no route; with the defaults the same node reads "strongest".
{
  const { p, errors } = await page('#manet?seed=1');
  await p.locator('#missionBody .missions button').first().waitFor({ timeout: 15000 });
  const read = (config) => p.evaluate(async (config) => {
    const { playground: g } = await import('./js/app.js');
    const { entries } = await import('./js/protocol.js');
    await g.load('manet', 1, { config });
    g.setSpeed(0);
    g.world.advanceTo(30);
    // A node holding regular pheromone toward some destination, read through inspect() as the page reads it.
    for (let n = 0; n < g.world.nodeCount(); n++) {
      const held = entries(g.world.inspect(n)).filter((e) => e.weight >= 0 && e.value > 0);
      if (!held.length) continue;
      const d = held[0].dest;
      g.setWatch(d);
      g.selectNode(n);
      // The inspector is drawn by the frame loop: two frames, so one has run since the selection.
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const body = document.getElementById('inspBody');
      return {
        rows: body.querySelectorAll('table.ph tbody tr').length,
        chances: held.filter((e) => e.dest === d).map((e) => e.weight),
        note: body.querySelector('table.ph + p')?.textContent || '',
      };
    }
    return null;
  }, config);
  const zero = await read({ betaData: 1000, hopTimeSec: 10 });
  const usual = await read({});
  const none = /No pheromone toward this destination yet/, dist = /The strongest trail wins almost always/;
  const bad = [];
  if (!zero || !usual) bad.push('no node holds pheromone after 30 s');
  else {
    if (!(zero.rows > 0 && zero.chances.every((c) => c === 0))) bad.push(`with the underflowing power: ${zero.rows} rows, chances ${zero.chances.join(' ')}`);
    if (!none.test(zero.note) || dist.test(zero.note)) bad.push(`every chance is zero, yet the note is "${zero.note.slice(0, 80)}"`);
    if (!(usual.rows > 0 && usual.chances.some((c) => c > 0)) || !dist.test(usual.note)) bad.push(`with the defaults: ${usual.rows} rows, chances ${usual.chances.join(' ')}, note "${usual.note.slice(0, 80)}"`);
  }
  for (const e of errors) bad.push(`page error: ${e}`);
  if (bad.length) fail(`inspector note: ${bad.join(' | ')}`);
  else console.log(`ok: inspector note — ${zero.rows} hops at 0 % read "no route"; with the defaults the same table reads "strongest trail"`);
  await p.close();
}

/** The names in a (stored) zip, from its local headers. */
function zipNames(file) {
  const bytes = fs.readFileSync(file), names = [];
  for (let i = bytes.indexOf('PK\x03\x04'); i >= 0; i = bytes.indexOf('PK\x03\x04', i + 4)) names.push(bytes.subarray(i + 30, i + 30 + bytes.readUInt16LE(i + 26)).toString());
  return names;
}

// 2e. Take it to ns-3 (#640): after a few seconds of a world, "Export to
//     ns-3" downloads a zip holding the four kit files, built in the page.
{
  const { p, errors } = await page('#manet?seed=1');
  await p.locator('#missionBody .missions button').first().waitFor({ timeout: 15000 });
  await p.locator('.speeds button').last().click();
  await p.waitForTimeout(4000);
  const [download] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.locator('#kitExport').click()]);
  const file = await download.path();
  const names = zipNames(file);
  const want = ['mobility.ns_movements', 'flows.txt', 'run.sh', 'README.md'];
  const ok = want.every((n) => names.some((x) => x.endsWith('/' + n)));
  if (!ok || !download.suggestedFilename().endsWith('.zip')) fail(`export: ${download.suggestedFilename()} holds ${names.join(', ')}`);
  if (errors.length) fail(`export: console errors: ${errors.join(' | ')}`);
  if (ok && !errors.length) console.log(`ok: export — ${download.suggestedFilename()} with ${names.length} files`);
  await p.close();
}

// 2f. Experiment mode (#99): a link is a whole experiment. 2 values x 20 seeds
//     (and the default on the same seeds) run in the Worker; every seed's cell
//     fills, the table has a row per value with a verdict in words, the CSV
//     names what it must and is byte-identical when the link is opened again,
//     the ns-3 command carries the chosen value; axe clean, day and night.
{
  const link = 'experiment.html#w=manet&p=helloInterval&v=0.5,2&seeds=1-20&t=30';
  // The core's commit is the pin in protocols.lock (#110). AntHocNet's own CI has no lock and stamps no page: the CSV says so.
  const lock = new URL('../../../protocols.lock', import.meta.url);
  const pin = fs.existsSync(lock) && fs.readFileSync(lock, 'utf8').split('\n').map((l) => l.split('#')[0].trim().split(/\s+/)).find((f) => f[0] === 'AntHocNet');
  const CORE = pin ? `# core: ${pin[1]}@${pin[2]}${pin[3] === '-' ? '' : ` (${pin[3]})`}, ` : '# core: commit unknown';
  let first = null;
  for (const scheme of ['light', 'dark']) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + link);
    const done = await p.waitForFunction(() => window.experiment && window.experiment.done, null, { timeout: 60000 }).then(() => true).catch(() => false);
    if (!done) { fail(`experiment (${scheme}): 60 worlds did not finish in 60 s`); await p.close(); continue; }
    await p.waitForFunction(() => !document.getElementById('expKit').disabled, null, { timeout: 15000 }).catch(() => fail(`experiment (${scheme}): no ns-3 kit`));
    const cellsOn = await p.locator('#expProgress i.on').count();
    await p.locator('#expTableBox summary').click();
    const rows = await p.locator('#expTable tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent.trim())));
    const csv = await p.evaluate(() => window.experiment.csv());
    const cmd = await p.locator('#expCmd').textContent();
    const dots = await p.locator('#expPlot circle.exp-dot').count();
    const verdicts = await p.locator('#expPlot .exp-verdict').count();
    // A seed's dot keeps its own tooltip: the column's hover area lies under it.
    // (A dot under the mean marker or another dot is covered by design.)
    const hit = await p.evaluate(() => [...document.querySelectorAll('#expPlot circle.exp-dot')].filter((d) => {
      const r = d.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top && top.classList.contains('exp-dot');
    }).length);
    const overMean = await p.evaluate(() => {
      const r = document.querySelector('#expPlot .exp-hit').getBoundingClientRect();
      return document.elementFromPoint(r.x + 3, r.y + 3).classList.contains('exp-hit');
    });
    const problems = [];
    if (hit < dots / 2) problems.push(`only ${hit} of ${dots} seed dots can be pointed at`);
    if (!overMean) problems.push('the column has no hover area for its mean');
    if (cellsOn !== 60) problems.push(`${cellsOn} of 60 progress cells filled`);
    if (rows.length !== 2 || rows.some((r) => r[1] !== '20' || !/(better|worse|within noise)$/.test(r[7]) || !/^[+−]?\d/.test(r[4]))) problems.push(`table ${JSON.stringify(rows)}`);
    // "within noise" exactly when the interval the table shows contains zero.
    for (const r of rows) {
      const [lo, hi] = [r[5], r[6]].map((x) => Number(x.replace('−', '-')));
      if ((lo <= 0 && hi >= 0) !== r[7].endsWith('within noise')) problems.push(`verdict "${r[7]}" for [${r[5]}, ${r[6]}]`);
    }
    if (dots !== 40 || verdicts < 4) problems.push(`chart: ${dots} dots, ${verdicts} verdict lines`);
    for (const need of ['# world: manet', '# seeds: 1-20 (20)', CORE, '# core module: anthocnet.js?v=', '# site build: ', 'Teaching radio', '# reproduce: experiment.html#w=manet&p=helloInterval&v=0.5,2&seeds=1-20&t=30']) {
      if (!csv || !csv.includes(need)) problems.push(`CSV header lacks "${need}"`);
    }
    if (csv && csv.split('\n').filter((l) => /^(default|changed),/.test(l)).length !== 60) problems.push('CSV does not have 60 rows');
    if (first !== null && csv !== first) problems.push('the same link gave a different CSV the second time');
    first = first ?? csv;
    // The ns-3 kit is the same comparison (#111): both arms, every seed's scene.
    for (const need of ['seq 1 20', 'arm default ""', 'arm changed "--ns3::anthocnet::RoutingProtocol::HelloInterval=500ms"', 'ns3-tool compare']) if (!cmd.includes(need)) problems.push(`the ns-3 commands lack "${need}"`);
    const [kit] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.locator('#expKit').click()]);
    const inKit = zipNames(await kit.path());
    const lost = ['run.sh', 'README.md', ...Array.from({ length: 20 }, (_, k) => [`run-${k + 1}/mobility.ns_movements`, `run-${k + 1}/flows.txt`]).flat()].filter((n) => !inKit.some((x) => x.endsWith('/' + n)));
    if (lost.length) problems.push(`the ns-3 kit ${kit.suggestedFilename()} lacks ${lost.join(', ')}`);
    await p.addScriptTag({ content: axeSource });
    const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
    problems.push(...result.map((r) => 'axe ' + r), ...errors.map((e) => 'page error: ' + e));
    if (problems.length) fail(`experiment (${scheme}): ${problems.join(' | ')}`);
    else console.log(`ok: experiment (${scheme}) — 2 values x 20 seeds from the link, table ${rows.map((r) => `${r[0]}: ${r[4]} ${r[7]}`).join('; ')}${scheme === 'dark' ? '; CSV byte-identical to the first run' : ''}, sha256 ${createHash('sha256').update(csv).digest('hex')} (the same on any machine for one build); axe clean`);
    await p.close();
  }
}
// 2f'. A page left open across a deploy (#110): its Worker gets another build's
//      engine.js. The run is refused with the reason, and no CSV is offered.
//      Service workers are blocked for the same reason as in 2g.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await p.goto(base + 'experiment.html');
  await p.waitForFunction(() => window.experiment);
  await p.route('**/js/engine.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/^export const BUILD = '[0-9a-f]*';$/m, "export const BUILD = 'feedfeedfeed';") });
  });
  await p.evaluate(() => { location.hash = 'w=manet&p=helloInterval&v=0.5&seeds=1-20&t=10'; });
  const told = await p.waitForFunction(() => window.experiment && /updated after you opened/.test(document.getElementById('expStatus').textContent), null, { timeout: 30000 }).then(() => true).catch(() => false);
  const left = await p.evaluate(() => ({ csv: !document.getElementById('expCsv').disabled, done: !!window.experiment?.done, on: document.querySelectorAll('#expProgress i.on').length }));
  if (!told || left.csv || left.done || left.on) fail(`experiment: a Worker of another build was not refused: told ${told}, ${JSON.stringify(left)}`);
  else console.log('ok: experiment — a Worker of another build is refused, with the reason and no CSV');
  await p.unrouteAll({ behavior: 'ignoreErrors' });  // the refusal asks for the files again
  await ctx.close();
}
// 2f''. The page opened just after a deploy, with an older kit.js, bench.js, protocol.js and tunables.js still
//      in the HTTP cache (Pages keeps files 10 minutes): they lack the names the new files import. The page
//      starts, says so and asks for a reload (review of #577).
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await p.route(/\/js\/(kit|bench|protocol|tunables)\.js$/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/^export const BUILD = .*$/m, '').replace(/^export (?=const PAIRED_RUN|function (pairedScript|buildPairedKit)\b)/gm, '') });
  });
  await p.goto(base + 'experiment.html#w=manet&p=helloInterval&v=0.5&seeds=1-20&t=10');
  const told = await p.waitForFunction(() => window.experiment && /updated after you opened/.test(document.getElementById('expStatus').textContent), null, { timeout: 30000 }).then(() => true).catch(() => false);
  if (!told || await p.evaluate(() => !document.getElementById('expCsv').disabled || !!window.experiment.done)) fail(`experiment: a page with older files in the cache: told ${told}`);
  else console.log('ok: experiment — a page with older files still in the cache starts and asks for a reload');
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}
// 2f'''. The kit fails after a finished run, the site is deployed, and the kit is asked for again: only the
//       kit is refused, the results and the CSV stay (review of #572).
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await p.addInitScript(() => { const W = window.Worker; window.Worker = class extends W { constructor(...a) { super(...a); window.lastWorker = this; } }; });
  await p.goto(base + 'experiment.html#w=manet&p=helloInterval&v=0.5&seeds=1-20&t=10');
  await p.waitForFunction(() => window.experiment?.done && !document.getElementById('expKit').disabled, null, { timeout: 60000 });
  const before = await p.evaluate(() => window.experiment.csv());
  await p.evaluate(() => window.lastWorker.dispatchEvent(new ErrorEvent('error', { message: 'smoke' })));
  await p.route('**/js/engine.js', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/^export const BUILD = '[0-9a-f]*';$/m, "export const BUILD = 'feedfeedfeed';") });
  });
  await p.locator('#expKit').click();
  const told = await p.waitForFunction(() => /the kit was not made/.test(document.getElementById('expKitSay').textContent), null, { timeout: 30000 }).then(() => true).catch(() => false);
  const kept = await p.evaluate(() => ({ csv: window.experiment.csv(), button: !document.getElementById('expCsv').disabled }));
  if (!told || !kept.button || kept.csv !== before) fail(`experiment: a refused kit retry: told ${told}, CSV button ${kept.button}, CSV kept ${kept.csv === before}`);
  else console.log('ok: experiment — a kit retry on another build is refused alone, the results and the CSV stay');
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}
// 2f''''. The kit's first scene fails: the kit can still be asked for, and the value cannot change while it is
//        recorded, so the file saved is the one asked for (review of #577).
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await p.addInitScript(() => {
    const W = window.Worker;
    window.workers = 0;
    window.Worker = class extends W {
      constructor(...a) { super(...a); window.workers++; }
      postMessage(m) {
        if (m.type === 'kit' && !window.kitFailed) { window.kitFailed = true; this.dispatchEvent(new ErrorEvent('error', { message: 'smoke' })); } else super.postMessage(m);
      }
    };
  });
  await p.goto(base + 'experiment.html#w=manet&p=helloInterval&v=0.5,2&seeds=1-20&t=10');
  await p.waitForFunction(() => window.experiment?.done && window.kitFailed, null, { timeout: 60000 });
  const open = await p.evaluate(() => ({ kit: !document.getElementById('expKit').disabled, csv: !document.getElementById('expCsv').disabled }));
  if (!open.kit || !open.csv) fail(`experiment: after the first scene failed: kit button ${open.kit}, CSV button ${open.csv}`);
  else {
    await p.locator('#expTake').selectOption('2');
    const [file, held] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }),
      p.evaluate(() => { document.getElementById('expKit').click(); return document.getElementById('expTake').disabled; })]);
    const free = await p.evaluate(() => !document.getElementById('expTake').disabled);
    if (!held || !free || !/helloInterval-2-/.test(file.suggestedFilename())) fail(`experiment kit: value held while recording ${held}, free after ${free}, saved ${file.suggestedFilename()}`);
    else console.log('ok: experiment — a kit whose first scene failed can be asked for again, for the value chosen');
    // A new experiment ends the recording of the last one's scenes instead of waiting behind them.
    await p.evaluate(() => { location.hash = 'w=manet&p=helloInterval&v=0.5&seeds=1-100&t=10'; });
    await p.waitForFunction(() => window.experiment.done && !document.getElementById('expKit').disabled && /seq 1 100/.test(document.getElementById('expCmd').textContent), null, { timeout: 120000 });
    const before = await p.evaluate(() => { document.getElementById('expKit').click(); return window.workers; });
    await p.evaluate(() => { location.hash = 'w=manet&p=helloInterval&v=2&seeds=1-20&t=10'; });
    await p.waitForFunction(() => window.experiment.done && /seq 1 20\b/.test(document.getElementById('expCmd').textContent), null, { timeout: 60000 });
    const after = await p.evaluate(() => window.workers);
    if (after !== before + 1) fail(`experiment: a new run during a kit's recording: ${after - before} new Workers, expected 1`);
    else console.log('ok: experiment — a new run does not wait for the last one\'s scenes');
  }
  await p.close();
}
// 2f". A shared link says when what runs it has changed, though the core's commit has not (review of #572).
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await p.goto(base + 'experiment.html');
  await p.waitForFunction(() => window.experiment);
  const note = async (run) => {
    await p.evaluate((h) => { location.hash = h; }, `w=manet&p=helloInterval&v=0.5&seeds=1-20&t=10${run ? `&run=${run}` : ''}`);
    await p.waitForFunction(() => window.experiment.done, null, { timeout: 60000 });
    return p.locator('#expCoreNote').evaluate((e) => (e.hidden ? '' : e.textContent));
  };
  const other = await note('feedfeedfeed');
  const own = await p.evaluate(() => document.querySelector('meta[name="swarm-run-build"]')?.content.split(' ')[0] || '');
  await p.goto('about:blank'); await p.goto(base + 'experiment.html'); await p.waitForFunction(() => window.experiment);
  const same = await note(own);
  if (!/the core is the same/.test(other) || same) fail(`experiment link: note for another run code "${other}", for this one "${same}"`);
  else console.log('ok: experiment link — says when the code that runs it has changed, silent when it has not');
  await p.close();
}
// 2g. Experiment mode recovers: the core fails to load once (the .wasm request
//     is refused), the page says so, and the next Run starts a fresh Worker
//     and finishes. A Worker whose core load failed is never used again.
//     Service workers are blocked here: the page registers sw.js, which
//     precaches anthocnet.wasm and claims the page, and a request it answers
//     from its cache never reaches the route below, so whether the refusal
//     happened would depend on that race (it failed one merge-queue run).
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  let block = true;
  await p.route('**/*.wasm*', (r) => (block ? r.abort() : r.continue()));
  await p.goto(base + 'experiment.html#w=manet&p=helloInterval&v=0.5,2&seeds=1-20&t=30');
  const told = await p.waitForFunction(() => window.experiment && /RuntimeError|NetworkError|wasm/i.test(document.getElementById('expStatus').textContent), null, { timeout: 30000 }).then(() => true).catch(() => false);
  block = false;
  if (told) await p.click('#expRun');
  const done = told && await p.waitForFunction(() => window.experiment.done, null, { timeout: 60000 }).then(() => true).catch(() => false);
  if (!told) fail('experiment retry: a core that cannot load is not reported');
  else if (!done) fail('experiment retry: the run after a failed core load did not finish');
  else console.log('ok: experiment retry — a refused core load is reported, the next run finishes on a fresh Worker');
  await ctx.close();
}

// axe at every impact, and the 24 px target size of WCAG 2.2 (off by default in axe): for the
// game's own pages. The docs and API are their generators' markup; they are held to serious.
const axeAll = async (p) => {
  await p.addScriptTag({ content: axeSource });
  return p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'], rules: { 'target-size': { enabled: true } } })).violations
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('; ')}`));
};

// 2h. A world changed in free play (#588): its address opens the same world elsewhere, "Experiment with this
//      world" takes it to Experiment mode, and a link that does not hold one is refused with the reason.
{
  const { p, errors } = await page('#manet?seed=3');
  const problems = [];
  const reach = async (q) => await loaded(q) && q.evaluate(async () => { window.playground = (await import('./js/app.js')).playground; window.playground.setSpeed(0); });
  await reach(p);
  const key = async (...ks) => { for (const k of ks) await p.keyboard.press(k); };
  await p.evaluate(() => window.playground.selectNode(7));
  await p.locator('#map').focus();
  await key('ArrowLeft', 'ArrowLeft', 'o');
  await p.locator('#tools [data-tool="build"]').click();
  await p.mouse.click(...await p.evaluate(() => {
    const [x, y] = window.playground.renderer.project(520, 480), r = document.getElementById('view').getBoundingClientRect();
    return [r.x + x, r.y + y];
  }));
  await p.evaluate(() => window.playground.addFlow(30, 4));
  const state = (q) => q.evaluate(() => { const w = window.playground.world; return JSON.stringify([w.nodeCount(), Array.from(w.positions()).filter((_, i) => i >= 120 || Math.floor(i / 4) === 7), Array.from(w.flowSpecs())]); });
  const hash = await p.evaluate(() => location.hash), here = await state(p);
  if (!/^#manet\?seed=3&x=1_m[\d.]+,7,[\d.]+,[\d.]+_d[\d.]+,7_b[\d.]+,[\d.]+,[\d.]+_f[\d.]+,30,4$/.test(hash)) problems.push(`address ${hash}`);
  const { p: q, errors: e2 } = await page(hash);
  await reach(q);
  // Places are kept to 0.1 m and times to 0.01 s; what moves goes on, so only the devices touched are compared.
  const near = (a, b) => JSON.stringify(a, (_, v) => (typeof v === 'number' ? 0 : v)) === JSON.stringify(b, (_, v) => (typeof v === 'number' ? 0 : v))
    && a.flat(9).every((v, i) => Math.abs(v - b.flat(9)[i]) <= 0.06);
  const there = await state(q);
  if (!near(JSON.parse(here), JSON.parse(there))) problems.push(`opened elsewhere: ${there} for ${here}`);
  if (await q.evaluate(() => location.hash) !== hash) problems.push('the opened link lost its changes');
  await q.close();
  await p.locator('#toExperiment').click();
  await p.waitForFunction(() => window.experiment && !document.getElementById('expChanges').hidden, null, { timeout: 30000 }).catch(() => problems.push('Experiment mode does not say the world was changed'));
  await p.locator('#expTime').fill('10');
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });  // no fade: axe reads the colours at once
    const found = await axeAll(p);
    if (found.length) problems.push(`axe ${scheme}: ${found.join('; ')}`);
  }
  await p.locator('#expRun').click();
  await p.waitForFunction(() => window.experiment.done, null, { timeout: 60000 }).catch(() => problems.push('the changed world did not run'));
  const csv = await p.evaluate(() => window.experiment.csv());
  if (!csv?.includes(`changes: ${hash.split('&x=')[1]}\n`) || !csv.includes('# seeds: 3-22 (20)')) problems.push(`CSV header: ${csv?.slice(0, 500)}`);
  // The same link again, on a fresh page: the same bytes.
  const link = p.url();
  await p.goto('about:blank'); await p.goto(link);
  await p.waitForFunction(() => window.experiment?.done, null, { timeout: 60000 }).catch(() => problems.push('the link of a changed world did not run'));
  if (await p.evaluate(() => window.experiment.csv()) !== csv) problems.push('the same link gave a different CSV');
  for (const [x, says] of [['1_d1,99', 'do not fit'], ['7_d1,3', 'newer version'], ['1' + '_d1,3'.repeat(90), 'at most 80 changes, in the first 590 s and 1600 characters']]) {
    await p.goto('about:blank'); await p.goto(`${base}experiment.html#w=mesh&p=helloInterval&v=0.5&seeds=1-20&t=10&x=${x}`);
    await p.waitForFunction((s) => window.experiment && document.getElementById('expStatus').textContent.includes(s), says, { timeout: 30000 }).catch(() => problems.push(`Experiment mode does not refuse x=${x.slice(0, 12)}`));
    if (await p.evaluate(() => window.experiment.done || document.getElementById('expWorld').value !== 'mesh')) problems.push(`x=${x.slice(0, 12)} ran, or lost its world`);
    await p.goto('about:blank'); await p.goto(`${base}#mesh?seed=2&x=${x}`);
    await p.waitForFunction((s) => document.getElementById('toast').textContent.includes(s), says, { timeout: 30000 }).catch(() => problems.push(`the game does not refuse x=${x.slice(0, 12)}`));
    if (await p.evaluate(() => location.hash) !== '#mesh?seed=2') problems.push(`x=${x.slice(0, 12)} stayed in the address`);
  }
  // The changes are read wherever they stand in the address, and never made in a world the link does not name.
  for (const [at, says, left] of [['#mesh?x=7_d1,3', 'newer version', '#mesh?seed=1'], ['#mesh?seed=z&x=7_d1,3', 'newer version', '#mesh?seed=1'], ['#nowhere?seed=1&x=1_b0,5,5', 'do not fit', '#manet?seed=1']]) {
    await p.goto('about:blank'); await p.goto(base + at);
    await p.waitForFunction((s) => document.getElementById('toast').textContent.includes(s), says, { timeout: 30000 }).catch(() => problems.push(`the game does not refuse ${at}`));
    const now = await p.evaluate(() => location.hash);
    if (now !== left) problems.push(`${at} left ${now}`);
  }
  // A second finger while a device is dragged: the device stays where it was dragged to, and the link says so.
  await p.goto('about:blank'); await p.goto(`${base}#manet?seed=3`);
  await reach(p);
  await p.locator('#tools [data-tool="move"]').click();
  await p.evaluate(() => {
    const { world, renderer } = window.playground, view = document.getElementById('view'), r = view.getBoundingClientRect(), pos = world.positions();
    view.setPointerCapture = () => {};  // these pointers are not real ones
    const [x, y] = renderer.project(pos[28], pos[29]);
    const send = (type, id, dx) => view.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: r.x + x + dx, clientY: r.y + y, button: 0, bubbles: true }));
    send('pointerdown', 1, 0); send('pointermove', 1, 25); send('pointerdown', 2, 80); send('pointerup', 2, 80); send('pointerup', 1, 25);
  });
  const pinched = await p.evaluate(() => location.hash);
  if (!/&x=1_m[\d.]+,\d+,[\d.]+,[\d.]+$/.test(pinched)) problems.push(`a drag ended by a second finger is not in the link: ${pinched}`);
  // On an open Experiment page, a refused link shows its own world with no changes, not the experiment before it.
  await p.goto('about:blank'); await p.goto(`${base}experiment.html#w=manet&seeds=1-20&t=20&x=1_d1,3`);
  await p.waitForFunction(() => window.experiment && !document.getElementById('expChanges').hidden, null, { timeout: 30000 }).catch(() => problems.push('no changes on the form'));
  await p.evaluate(() => { location.hash = '#w=mesh&seeds=1-20&t=20&x=7_d1,3'; });
  await p.waitForFunction(() => document.getElementById('expStatus').textContent.includes('newer version'), null, { timeout: 30000 }).catch(() => problems.push('an open Experiment page does not refuse a link'));
  if (await p.evaluate(() => document.getElementById('expWorld').value !== 'mesh' || !document.getElementById('expChanges').hidden)) problems.push('a refused link left the experiment before it on the form');
  // A world with no changes has no last change to be longer than.
  await p.locator('#expTime').fill('');
  await p.evaluate(() => document.getElementById('expForm').dispatchEvent(new Event('submit', { cancelable: true })));
  const noTime = await p.locator('#expStatus').textContent();
  if (!noTime.includes('600')) problems.push(`an unchanged world with no time: ${noTime}`);
  // A run, a refused link, the run's own link again: the run's world is back on the form and runs.
  await p.goto('about:blank'); await p.goto(`${base}experiment.html#w=manet&p=helloInterval&v=0.5&seeds=1-20&t=10`);
  await p.waitForFunction(() => window.experiment?.done, null, { timeout: 60000 }).catch(() => problems.push('a plain link did not run'));
  const ran = await p.evaluate(() => location.hash);
  await p.evaluate(() => { location.hash = '#w=mesh&seeds=1-20&t=20&x=7_d1,3'; });
  await p.waitForFunction(() => document.getElementById('expWorld').value === 'mesh', null, { timeout: 30000 }).catch(() => problems.push('a refused link did not show its world'));
  await p.evaluate((h) => { location.hash = h; }, ran);
  await p.waitForFunction(() => document.getElementById('expWorld').value === 'manet' && window.experiment.done, null, { timeout: 60000 }).catch(() => problems.push('a run\'s link after a refused one does not bring the run back'));
  problems.push(...[...errors, ...e2].map((e) => 'page error: ' + e));
  if (problems.length) fail(`changed world: ${problems.join(' | ')}`);
  else console.log('ok: changed world — its link opens it elsewhere, runs on 20 seeds with the same CSV twice; three broken links refused with a reason');
  await p.close();
}

// 2x. Feedback and the narrator (#95): a delivery, a loss and a device going down each draw a mark at their node;
//     every line of The Daily Pheromone is a wording of an event that happened, at most one per kind in 4 s; under
//     reduced motion a mark stands where it is and nothing flies.
for (const reducedMotion of ['no-preference', 'reduce']) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${base}#manet?seed=1`);
  if (!await loaded(p)) errors.push('the world is not up after 15 s');
  const r = await p.evaluate(async () => {
    const { playground: g } = await import('./js/app.js');
    const { Ev, DropReason, AntType, Dir } = await import('./js/engine.js');
    const { t, num } = await import('./js/i18n.js');
    const all = (kind, vars) => [t(`app.news.${kind}`, vars)].flat();
    const news = document.getElementById('news'), lines = [];
    const proven = new Map(); // a line as shown (its text node: the same words again are a new one) -> its event kind
    // The page tells an event, then hands it to these listeners: only a line new at this very event is proven by it.
    let seen = news.firstChild, shown = null;
    const expect = (kind, vars) => { if (shown && all(kind, vars).includes(shown.data)) proven.set(shown, kind); };
    g.on((e) => {
      const n = e.node;
      shown = news.firstChild === seen ? null : news.firstChild;
      seen = news.firstChild;
      if (e.kind === Ev.TxAnt && e.a === AntType.LinkFail && e.peer < 0) expect('linkfail', { n });
      if (e.kind === Ev.Deliver) { expect('firstDelivery', { id: e.a, n, ms: num(e.v * 1000) }); expect('delivered', { n: num(g.stats.delivered) }); }
      if (e.kind === Ev.Drop) expect('drop', { n, why: t(DropReason[e.peer] || 'engine.drop.other') });
      if (e.kind === Ev.TxFail) expect('txfail', { n, p: e.peer });
      if (e.kind === Ev.NodeDown) expect('down', { n });
      if (e.kind === Ev.NodeUp) expect('up', { n });
    });
    new MutationObserver((list) => { for (const m of list) for (const node of m.addedNodes) lines.push([performance.now(), node]); }).observe(news, { childList: true });
    for (const id of ['logHello', 'logData', 'logAnts', 'logRoutes']) document.getElementById(id).checked = id === 'logRoutes';
    const logged = [];  // the page keeps only the latest entries of its log
    new MutationObserver((list) => { for (const m of list) for (const li of m.addedNodes) logged.push([performance.now(), li.textContent]); }).observe(document.getElementById('log'), { childList: true });
    const R = g.renderer, marks = {}, misplaced = [];
    const draw = R.drawMark;
    R.drawMark = function (at, m) {
      marks[m.fx] = (marks[m.fx] || 0) + 1;
      const want = this.antenna(g.world.positions(), m.node);
      if (Math.hypot(at[0] - want[0], at[1] - want[1]) > 1) misplaced.push(m.fx);
      return draw.call(this, at, m);
    };
    g.setSpeed(10);
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    await wait(5000);
    g.world.setNodeUp(3, false); await wait(4500);
    g.world.setNodeUp(3, true); await wait(4500);
    // Each packet event must be told, not only the ones the run happened to have: the world stands still, one event of
    // each kind joins its log, and the clock the narrator reads jumps past the 4 s it keeps between two lines.
    g.setSpeed(0); await wait(500);
    const now = performance.now.bind(performance), silent = [];
    let ahead = 0;
    performance.now = () => now() + ahead;
    const tell = async (kind, code, node, peer, a = 0, b = 0) => {
      ahead += 4100;
      const from = lines.length, drain = g.world.drainEvents;
      g.world.drainEvents = function () { g.world.drainEvents = drain; return [...drain.call(this), g.world.now(), code, node, peer, a, b, 0.01]; };
      await wait(150);
      if (kind && !lines.slice(from).some(([, line]) => proven.get(line) === kind)) silent.push(kind);
    };
    await tell('firstDelivery', Ev.Deliver, 5, 4, 77);
    g.stats.delivered = 249; await tell('delivered', Ev.Deliver, 5, 4, 77);
    await tell('drop', Ev.Drop, 6, 1);
    await tell('txfail', Ev.TxFail, 7, 8);
    await tell('linkfail', Ev.TxAnt, 9, -1, AntType.LinkFail, Dir.Forward);
    // Hellos of the same node, one per wording, are no news: a line here would be a wrong one below.
    for (let i = 0; i < 3; i++) await tell(null, Ev.TxAnt, 9, -1, AntType.Hello, Dir.Forward);
    // A route toward a flow's destination, learnt and forgotten: a mark each, no line.
    const dst = g.flows[0].dst, [at, via] = [...g.world.positions().keys()].filter((n) => n !== dst && n !== 3);
    for (const code of [Ev.RouteAdd, Ev.RouteDel]) await tell(null, code, at, via, dst);
    // A route switch: logged in the same breath, with the same flow and the same whole path.
    for (const [at, entry] of logged) {
      const m = /Flow (\d+)'s strongest trail switched: now (n\d+(?: → n\d+)*) \((\d+) hops\)/.exec(entry);
      const same = m && all('routeSwitch', { id: m[1], path: m[2], hops: m[3] });
      if (same) for (const [t0, line] of lines) if (Math.abs(t0 - at) < 100 && same.includes(line.data)) proven.set(line, 'routeSwitch');
    }
    // What one mark draws, early and late in its life.
    const shapes = (fx, progress) => {
      const real = R.ctx, out = [];
      R.ctx = new Proxy({}, { get: (_, k) => (...a) => { if (['arc', 'ellipse', 'fillText'].includes(k)) out.push([k, ...a.map((x) => (typeof x === 'number' ? Math.round(x * 10) : x))]); }, set: () => true });
      draw.call(R, [100, 100], { fx, node: 0, progress }); R.ctx = real;
      return JSON.stringify(out);
    };
    const still = {}, signs = {};
    for (const fx of ['pop', 'spill', 'snap', 'down', 'up', 'found', 'lost']) {
      still[fx] = shapes(fx, 0.1) === shapes(fx, 0.7);
      signs[fx] = JSON.parse(shapes(fx, 0.1)).find(([k]) => k === 'fillText')?.[1] || '';
    }
    const told = lines.map(([at, line]) => [at, line.data, proven.get(line)]);
    const wrong = told.filter(([, , kind]) => !kind).map((x) => x[1]);
    const fast = told.filter(([at, , kind], i) => kind && told.slice(0, i).some(([a, , k]) => k === kind && at - a < 3900)).map((x) => x[1]);
    return { marks, misplaced, still, signs, wrong, fast, silent, kinds: [...new Set(told.map((x) => x[2]))], live: news.getAttribute('aria-live') };
  });
  const problems = errors.slice();
  for (const fx of ['pop', 'spill', 'snap', 'down', 'up', 'found', 'lost']) if (!r.marks[fx]) problems.push(`no "${fx}" mark was drawn`);
  if (r.misplaced.length) problems.push(`marks away from their node: ${[...new Set(r.misplaced)]}`);
  const signs = Object.values(r.signs);  // told apart without the colour, at rest too
  if (signs.includes('') || new Set(signs).size !== signs.length) problems.push(`marks without a sign of their own: ${JSON.stringify(r.signs)}`);
  const moving = Object.keys(r.still).filter((fx) => !r.still[fx]);
  if (reducedMotion === 'reduce' ? moving.length : moving.length !== 7) problems.push(`marks that move: ${moving.join(', ') || 'none'}`);
  if (r.wrong.length) problems.push(`lines that report nothing that happened: ${r.wrong.join(' | ')}`);
  if (r.fast.length) problems.push(`a kind told twice in 4 s: ${r.fast.join(' | ')}`);
  if (r.silent.length) problems.push(`events the narrator did not tell: ${r.silent.join(', ')}`);
  if (!r.kinds.includes('down') ||!r.kinds.includes('up')) problems.push(`the narrator told only ${r.kinds.join(', ')}`);
  if (r.live !== 'polite') problems.push('the ticker is not a polite live region');
  if (problems.length) fail(`narrator (${reducedMotion}): ${problems.join('; ')}`);
  else console.log(`ok: narrator (${reducedMotion}) — marks at their nodes (${Object.entries(r.marks).map(([k, n]) => `${k} ${n}`).join(', ')} draws), every line an event of the run (${r.kinds.filter(Boolean).join(', ')})`);
  await p.close();
}

// 3. Accessibility: axe finds nothing on the front page or beside a running world (day and night).
for (const scheme of ['light', 'dark']) {
  for (const [name, hash] of [['front page', ''], ['a running world', '#manet?seed=1']]) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
    await p.goto(base + hash);
    await p.waitForTimeout(2500);
    if (!hash && await p.locator('#hub').isHidden()) fail(`front page (${scheme}): hub not shown on a first visit`);
    const result = await axeAll(p);
    if (result.length) fail(`axe, ${name} (${scheme}): ${result.join(' | ')}`);
    else console.log(`ok: axe, ${name} (${scheme}) — no violations`);
    await p.close();
  }
}

// 3a. The page stays still while it loads (#643): the start card is there from the first paint, inert until
//     the game is ready, and a game that cannot start takes it away. CLS below 0.1 is "good" (web.dev/articles/cls).
for (const [name, options] of [['phone', { viewport: { width: 412, height: 823 }, isMobile: true, hasTouch: true }],
  ['phone, pt-BR', { viewport: { width: 412, height: 823 }, isMobile: true, hasTouch: true, locale: 'pt-BR' }],
  ['desktop', { viewport: { width: 1350, height: 940 } }]]) {
  const ctx = await browser.newContext({ ...options, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  let release;
  const held = new Promise((ok) => { release = ok; });
  await p.route(/\.wasm(\?|$)/, async (route) => { await held; await route.continue(); });
  await p.addInitScript(() => {
    window.__shift = 0;
    new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value; }).observe({ type: 'layout-shift', buffered: true });
  });
  await p.goto(base, { waitUntil: 'commit' });
  await p.locator('#hubPlay').waitFor({ timeout: 10000 }).catch(() => fail(`loading (${name}): no start card before the core has loaded`));
  await p.waitForTimeout(500);  // painted, and still waiting for the core
  if (!await p.evaluate(() => document.getElementById('hub').inert)) fail(`loading (${name}): the start card's buttons look ready before they are`);
  release();
  await p.waitForFunction(() => document.activeElement?.id === 'hubPlay', null, { timeout: 15000 }).catch(() => fail(`loading (${name}): the start card never became ready`));
  await p.waitForTimeout(1000);
  const { shift, booting } = await p.evaluate(() => ({ shift: window.__shift, booting: document.body.classList.contains('booting') }));
  if (booting) fail(`loading (${name}): the panels stay hidden`);
  if (shift >= 0.1) fail(`loading (${name}): the page shifts by ${shift.toFixed(3)} while it loads`);
  else console.log(`ok: loading (${name}) — start card from the first paint, layout shift ${shift.toFixed(3)}`);
  await ctx.close();
}
for (const [what, file, message, locale, saved] of [
  ['a core', /\.wasm(\?|$)/, 'Could not start the WebAssembly core', 'en-US'],
  ['a script app.js imports', /\/js\/iso\.js(\?|$)/, 'The game did not load', 'en-US'],
  ['a script (a Portuguese browser)', /\/js\/iso\.js(\?|$)/, 'O jogo não carregou', 'pt-BR'],
  ['a script (Portuguese browser, English chosen)', /\/js\/iso\.js(\?|$)/, 'The game did not load', 'pt-BR', 'en'],
]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block', locale });
  const p = await ctx.newPage();
  if (saved) await p.addInitScript((l) => localStorage.setItem('ahn-lang', l), saved);
  await p.route(file, (route) => route.abort());
  await p.goto(base);
  const told = await p.waitForFunction((m) => document.getElementById('news').innerText.includes(m), message, { timeout: 15000 }).then(() => true, () => false);
  const left = await p.evaluate(() => [document.getElementById('hub').hidden || 'the start card', !document.body.classList.contains('booting') || 'hidden panels'].filter((x) => x !== true));
  if (!told) fail(`loading: no message when ${what} does not load`);
  if (left.length) fail(`loading: ${what} that does not load leaves ${left.join(' and ')}`);
  if (told && !left.length) console.log(`ok: loading — ${what} that does not load takes the start card away from the message`);
  await ctx.close();
}

// 3b. The site shell (#626/#627/#628/#629/#632).
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base);
  // The site's one top bar (#97): the brand is the Colony Arena hub, the first
  // level is the site's places, and AntHocNet's own places are its second row.
  // (Until #97 the bar was AntHocNet's alone: Play|Field guide|Lab|Workshop|Archive.)
  const texts = async (sel) => (await p.locator(sel).allTextContents()).map((t) => t.trim()).join('|');
  if (await texts('.ahn-bar .ahn-brand') !== 'Colony\u00a0Arena') fail(`top bar brand: ${await texts('.ahn-bar .ahn-brand')}`);
  if (await texts('.ahn-bar .ahn-top') !== 'Play|Projects|References|Images|How it runs|GitHub') fail(`top bar, first level: ${await texts('.ahn-bar .ahn-top')}`);
  if (await texts('.ahn-bar .ahn-row2 .ahn-place') !== 'Field guide|Lab|Workshop|Archive') fail(`top bar, AntHocNet's row: ${await texts('.ahn-bar .ahn-row2 .ahn-place')}`);
  // From the game, the hub, the projects and the references are one click away, each with a text label.
  const hrefs = await p.locator('.ahn-bar .ahn-brand, .ahn-bar .ahn-top').evaluateAll((as) => as.map((a) => a.getAttribute('href')).join('|'));
  if (hrefs !== '/|./|/projects/|/references/|/images/|/pipeline/|https://github.com/swarm-routing') fail(`top bar links: ${hrefs}`);
  if (await p.locator('.ahn-bar .ahn-top[data-top="play"]').getAttribute('aria-current') !== 'page') fail('top bar: Play is not the current place on the game');
  // The game is a page of the site: its trail starts at the hub, and it and
  // AntHocNet's project page point at each other from the end of that row.
  const trail = (await p.locator('.pagehead .ahn-crumb li').allTextContents()).map((t) => t.trim()).join(' › ');
  if (trail !== 'Colony Arena › AntHocNet › Play') fail(`game breadcrumb: "${trail}"`);
  if (await p.locator('.pagehead .ahn-pair').getAttribute('href') !== '/projects/AntHocNet/') fail('game: no link to the project page beside the breadcrumb');
  if (!/Colony Arena/.test(await p.title())) fail(`game title does not name the site: ${await p.title()}`);
  // The start card (#93): one Play button, focused, and one click from a first visit to a running level.
  if (await p.locator('#hub .hub-card').count() !== 1) fail('hub: the start card should be the only card');
  // The card works once the core has loaded, so wait for the focus rather than read it at once.
  await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'hubPlay', null, { timeout: 10000 })
    .catch(() => fail('hub: focus does not start on Play'));
  const teach = await p.locator('#hub [data-i18n-html="ui.hub.teach"]').evaluate((e) => ({ h: e.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(e).lineHeight) || 20 }));
  if (teach.h > teach.lh * 2.5) fail(`hub: the teaching sentence breaks into ${Math.round(teach.h / teach.lh)} lines at 1280 px`);
  // Hello rings are off by default (#372), on in the level that teaches hellos, and off again after it.
  const hellos = () => p.locator('#ovHello').isChecked();
  if (await hellos()) fail('overlays: hellos should be off by default');
  if (!await p.locator('#ovPheromone').isChecked()) fail('overlays: pheromone should be on by default');
  // The world runs behind the card, and stands still there for a visitor who asked for less motion (#93).
  const moved = (q) => q.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    const t0 = playground.world.now(); await new Promise((ok) => setTimeout(ok, 800));
    return playground.world.now() - t0;
  });
  const titles = () => p.getByRole('heading', { level: 1 }).count();
  if (await titles() !== 1) fail(`hub: ${await titles()} first-level headings with the start card open`);
  if (!(await moved(p) > 0)) fail('hub: the world does not run behind the start card');
  {
    const q = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
    await q.goto(base);
    await q.waitForFunction(() => document.activeElement && document.activeElement.id === 'hubPlay', null, { timeout: 10000 });
    if (await moved(q) !== 0) fail('hub: reduced motion should pause the world behind the start card');
    // A phone shows the settings beside the card: another seed or world waits as well (review of #582).
    await q.setViewportSize({ width: 390, height: 800 });
    for (const [id, value] of [['seed', '5'], ['world', 'mesh']]) {
      await q.evaluate(([id, value]) => { const e = document.getElementById(id); e.value = value; e.dispatchEvent(new Event('change')); }, [id, value]);
      await q.waitForFunction((v) => location.hash.includes(v), value);
      if (await moved(q) !== 0) fail(`hub: under reduced motion, another ${id} should wait behind the start card`);
    }
    // A Pause chosen beside the card is the visitor's: closing the card keeps it (#584).
    await q.locator('.speeds [data-speed="0"]').click();
    await q.getByRole('button', { name: 'Free play' }).click();
    if (await moved(q) !== 0) fail('hub: under reduced motion, a chosen Pause should stay when the start card closes');
    await q.goto(base);
    await q.locator('#hubPlay').waitFor();
    await q.getByRole('button', { name: 'Free play' }).click();
    if (!(await moved(q) > 0)) fail('hub: under reduced motion, Free play should start the world');
    await q.close();
  }
  await p.locator('#hubPlay').click();
  await p.waitForFunction(() => /1\.1/.test(document.getElementById('worldTitle')?.textContent || ''), null, { timeout: 8000 })
    .catch(() => fail('hub: Play did not start level 1.1 in one click'));
  if (await p.locator('#hub').isVisible()) fail('hub: Play did not close it');
  if (!await hellos()) fail('overlays: level 1.1 teaches hellos and should show them');
  await p.evaluate(async () => { const { playground } = await import('./js/app.js'); await playground.campaign.freePlay(); });
  if (await hellos()) fail('overlays: hellos should go back to off after level 1.1');
  await p.goto(base);
  await p.getByRole('button', { name: 'Free play' }).click();
  if (await p.locator('#hub').isVisible()) fail('hub: Free play did not close it');
  if (!await p.evaluate(() => { const [c, d] = ['#missionBody #starTotal', '#missionBody .missions'].map((q) => document.querySelector(q)); return c && d && !!(c.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING); })) fail('panel: the campaign should come before the drills');
  if (await titles() !== 1) fail(`hub: ${await titles()} first-level headings with the start card closed`);
  await p.goto(base + '#play');
  await p.waitForTimeout(500);
  if (await p.locator('#hub').isVisible()) fail('hub: #play should open the game directly');
  // The bar's Play, on the game's own page, closes the start card without a reload.
  await p.goto(base);
  await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'hubPlay', null, { timeout: 10000 }).catch(() => {});
  await p.evaluate(() => { window.__sameDocument = true; });
  await p.locator('.ahn-bar .ahn-top[data-top="play"]').click();
  await p.waitForTimeout(300);
  if (await p.locator('#hub').isVisible() || !(await p.evaluate(() => window.__sameDocument === true))) fail('top bar: Play on the game page should close the start card in place');
  if (errors.length) fail(`shell: console errors: ${errors.join(' | ')}`);
  else console.log('ok: hub opens on a first visit with one start card, Play starts level 1.1 in one click, Free play closes it, #play skips it; the site\'s top bar (Colony Arena, four places, GitHub) with AntHocNet\'s row, breadcrumb Colony Arena › AntHocNet › Play');
  await p.close();
}
// 3c. One day/night choice for the whole site (#97): night chosen on the game
// is night on the Workshop page, stored once; a choice kept under the game's
// old key is carried over; a phone gets the bar as one row with a menu.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const night = () => p.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor].join(' '));
  await p.goto(base + '#play');
  await p.waitForFunction(() => document.getElementById('theme')?.textContent === '☾', null, { timeout: 10000 }).catch(() => fail('theme: the game did not start in day'));
  const day = await night();
  await p.click('#theme');
  const game = await night();
  const stored = await p.evaluate(() => [localStorage.getItem('arena-theme'), localStorage.getItem('ahn-theme')].map(String).join(' '));
  await p.goto(base + 'workshop.html');
  const shop = await night();
  if (!game.startsWith('dark ') || game === day) fail(`theme: the switch on the game gave "${game}" (day was "${day}")`);
  if (shop !== game) fail(`theme: night on the game is "${shop}" on the Workshop page, expected "${game}"`);
  if (stored !== 'dark null') fail(`theme: stored as "${stored}", expected one entry, arena-theme=dark`);
  await ctx.close();
  // A returning visitor: the game's old key alone.
  const old = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  await old.addInitScript(() => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('ahn-theme', 'dark'); sessionStorage.setItem('seeded', '1'); } } catch { /* none */ } });
  const q = await old.newPage();
  await q.goto(base + 'workshop.html');
  const kept = await q.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem('arena-theme'), localStorage.getItem('ahn-theme')].map(String).join(' '));
  if (kept !== 'dark dark null') fail(`theme: a choice under the old key was not carried over (${kept})`);
  await old.close();
  // Phone: one row (the hub's old header was 144 px at 375 px, #30), the places behind Menu.
  const ph = await browser.newPage({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true });
  await ph.goto(base + '#play');
  await ph.waitForTimeout(400);
  const h0 = await ph.locator('.ahn-bar').evaluate((e) => Math.round(e.getBoundingClientRect().height));
  if (h0 > 60) fail(`phone: the top bar is ${h0} px tall at 375 px, expected one row (at most 60)`);
  if (await ph.locator('.ahn-bar .ahn-top').first().isVisible()) fail('phone: the places should be behind the Menu button');
  await ph.click('#ahn-menu');
  const open = await ph.locator('#ahn-menu').getAttribute('aria-expanded');
  if (open !== 'true' || !(await ph.locator('.ahn-bar .ahn-top[data-top="projects"]').isVisible()) || !(await ph.locator('.ahn-bar .ahn-place[data-place="lab"]').isVisible()))
    fail('phone: Menu did not open the site\'s places and AntHocNet\'s row');
  await ph.close();
  // The Menu works before, and without, the page's translations: the bar folds
  // as soon as theme.js runs, so the button must not wait for i18n/en.json.
  const nol = await browser.newPage({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true });
  await nol.route('**/i18n/*.json', (r) => r.abort());
  await nol.goto(base + '#play');
  await nol.waitForTimeout(400);
  await nol.click('#ahn-menu');
  if ((await nol.locator('#ahn-menu').getAttribute('aria-expanded')) !== 'true' || !(await nol.locator('.ahn-bar .ahn-top[data-top="projects"]').isVisible()))
    fail('phone: with the translations unreachable, Menu did not open the bar');
  else console.log('ok: phone Menu opens the bar with the translations unreachable');
  await nol.close();
  if (errors.length) fail(`theme: console errors: ${errors.join(' | ')}`);
  else console.log(`ok: one theme choice — night on the game is night on the Workshop page (arena-theme), the old ahn-theme key is carried over; phone bar ${h0} px, places behind Menu`);
}
if (fs.existsSync(path.join(root, 'docs', 'index.html'))) {
  const surfaces = [
    ['docs page', 'docs/benchmarks/scenarios/vanet/', 'lab', 'Colony Arena › AntHocNet › Lab › Scenarios › Scenario: vanet'],
    ['place page', 'docs/places/workshop/', 'shop', 'Colony Arena › AntHocNet › Workshop'],
    ['API page', 'api/classanthocnet_1_1core_1_1PheromoneTable.html', 'shop',
      'Colony Arena › AntHocNet › Workshop › API reference › anthocnet::core::PheromoneTable Class Reference'],
  ];
  for (const scheme of ['light', 'dark']) {
    for (const [name, url, place, trail] of surfaces) {
      const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(base + url);
      await p.waitForTimeout(400);
      const current = await p.locator('.ahn-bar .ahn-place[aria-current="page"]').getAttribute('data-place').catch(() => null);
      if (current !== place) fail(`${name}: active place ${current}, expected ${place}`);
      // The same bar as the game's (#97): the site's first level, with Play marked as this page's section.
      const tops = (await p.locator('.ahn-bar .ahn-top').allTextContents()).map((t) => t.trim()).join('|');
      if (tops !== 'Play|Projects|References|Images|How it runs|GitHub') fail(`${name}: top bar, first level: ${tops}`);
      if (await p.locator('.ahn-bar .ahn-top[data-top="play"]').getAttribute('aria-current') !== 'true') fail(`${name}: Play is not marked as this page's section`);
      // The breadcrumb (#652): the trail from the site root, the page last.
      const got = (await p.locator('.ahn-crumb li').allTextContents()).map((t) => t.trim()).join(' › ');
      if (got !== trail) fail(`${name}: breadcrumb "${got}", expected "${trail}"`);
      if (name === 'docs page') {
        const href = await p.locator('.ahn-try a').first().getAttribute('href');
        if (!href || !href.endsWith('#vanet?seed=1')) fail(`docs page: Try-it link ${href}`);
      }
      await p.addScriptTag({ content: axeSource });
      const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('; ')}`));
      if (result.length) fail(`axe ${name} (${scheme}): ${result.join(' | ')}`);
      if (errors.length) fail(`${name} (${scheme}): page errors: ${errors.join(' | ')}`);
      if (!result.length && !errors.length) console.log(`ok: ${name} (${scheme}) — top bar on ${place}, axe clean`);
      await p.close();
    }
  }
  // The in-game reader (#630): '?' opens the world's Field guide page over the
  // running world; the clock keeps advancing; a docs link stays in the reader;
  // search from the bar opens a hit in the reader; axe passes with it open.
  {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + '#vanet?seed=1');
    await p.waitForFunction(() => document.getElementById('clock')?.textContent.includes('t 0:0'), null, { timeout: 15000 });
    await p.locator('#map').focus();
    await p.keyboard.press('?');
    await p.locator('#reader h1').first().waitFor({ timeout: 10000 });
    const h1 = (await p.locator('#reader h1').first().textContent()).trim();
    const t0 = await p.evaluate(async () => (await import('./js/app.js')).playground.world.now());
    await p.waitForTimeout(1500);
    const t1 = await p.evaluate(async () => (await import('./js/app.js')).playground.world.now());
    if (!(t1 > t0)) fail(`reader: the world stopped while reading (${t0} -> ${t1})`);
    // A link to another docs page (not an anchor on this one).
    const link = p.locator('#readerBody a[href*="/docs/"]:not([data-anchor])').filter({ hasNotText: /^$/ })
      .and(p.locator(`#readerBody a:not([href^="${await p.locator('#readerOut').getAttribute('href')}"])`)).first();
    if (await link.count()) {
      const before = await p.locator('#readerOut').getAttribute('href');
      await link.click();
      await p.waitForFunction((b) => document.getElementById('readerOut').href !== b, before, { timeout: 10000 });
      if (!(await p.locator('#reader').isVisible())) fail('reader: a docs link left the reader');
    }
    await p.addScriptTag({ content: axeSource });
    const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
    if (result.length) fail(`axe with the reader open: ${result.join(' | ')}`);
    await p.keyboard.press('Escape');
    await p.fill('#ahn-q', 'repair ant');
    await p.locator('#ahn-results a').first().waitFor({ timeout: 5000 });
    await p.locator('#ahn-results a').first().click();
    await p.locator('#reader h1').first().waitFor({ timeout: 10000 });
    if (!p.url().includes('#vanet')) fail(`reader: search left the game (${p.url()})`);
    if (errors.length) fail(`reader: page errors: ${errors.join(' | ')}`);
    else if (!result.length) console.log(`ok: reader — "?" opened "${h1}" over a running world (t ${t0.toFixed(1)} -> ${t1.toFixed(1)} s), links and search stay in the game, axe clean`);
    await p.close();
  }
  // The Workshop (#634): the Nest draws every chamber, a chamber shows its
  // classes from the API index, the quest ticks steps from pasted doctor output.
  for (const scheme of ['light', 'dark']) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + 'workshop.html');
    await p.waitForFunction(() => /t \d+:\d\d/.test(document.getElementById('nestLive').textContent), null, { timeout: 15000 });
    const chambers = await p.locator('#nest .chamber').count();
    await p.waitForFunction(() => fetch('api/api-index.json').then((r) => r.ok));
    await p.locator('#nest .chamber[data-id="store"]').click();
    await p.locator('#chamberBody .ws-classes a', { hasText: 'PheromoneTable' }).waitFor();
    const href = await p.locator('#chamberBody .ws-classes a', { hasText: 'PheromoneTable' }).getAttribute('href');
    await p.fill('#questPaste', '##DOCTOR## v=1 ns3=3.49 cmake=3.28.3 cxx=g++-13.3.0 python=3.11.15 contrib=writable module=installed baselines=aomdv:ok,gpsr:ok,oracle:ok built=yes verdict=ok');
    await p.click('#questCheck');
    const score = (await p.locator('#questScore').textContent()).trim();
    if (chambers !== 8) fail(`workshop: ${chambers} chambers drawn, expected 8`);
    if (!href || !href.endsWith('classanthocnet_1_1core_1_1PheromoneTable.html')) fail(`workshop: PheromoneTable link ${href}`);
    if (score !== '4 / 5') fail(`workshop: quest score ${score} after a full doctor line, expected 4 / 5`);
    const current = await p.locator('.ahn-bar .ahn-place[aria-current="page"]').getAttribute('data-place').catch(() => null);
    if (current !== 'shop') fail(`workshop: active place ${current}`);
    await p.addScriptTag({ content: axeSource });
    const result = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
    if (result.length) fail(`axe workshop (${scheme}): ${result.join(' | ')}`);
    if (errors.length) fail(`workshop (${scheme}): page errors: ${errors.join(' | ')}`);
    if (!result.length && !errors.length) console.log(`ok: workshop (${scheme}) — ${chambers} chambers, PheromoneTable from the API index, quest ${score}, axe clean`);
    await p.close();
  }
  // On a phone (#627; Menu up to 860 px, #602): the game, a docs page and the
  // Workshop keep the top bar, never scroll sideways, and pass axe.
  for (const [name, url] of [['game', '#play'], ['running world', '#manet?seed=1'], ['docs page', 'docs/benchmarks/scenarios/vanet/'], ['workshop', 'workshop.html'], ['experiment', 'experiment.html']]) {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + url);
    await p.waitForTimeout(600);
    const bar = await p.locator('.ahn-bar').isVisible().catch(() => false);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const result = (await axeAll(p)).filter((r) => name !== 'docs page' || /\((serious|critical)\)/.test(r) && !r.startsWith('target-size'));
    const own = errors.filter((e) => !/^Invalid script: https?:\/\//.test(e));
    const problems = [...(bar ? [] : ['no visible top bar']), ...(over > 1 ? [`scrolls sideways by ${over} px`] : []), ...result, ...own.map((e) => 'page error: ' + e)];
    if (problems.length) fail(`phone ${name}: ${problems.join(' | ')}`);
    else console.log(`ok: phone ${name} — top bar, no sideways scroll, axe clean`);
    await p.close();
  }
  // A sample of API reference pages, one per Doxygen template (#645).
  // web/shell/api.css restyles Doxygen's output, so a template it misses
  // regresses without the one class page above noticing.
  const apiSample = ['api/index.html', 'api/annotated.html', 'api/classes.html', 'api/files.html', 'api/namespaces.html',
    'api/classanthocnet_1_1core_1_1AntRouterLogic.html', 'api/structanthocnet_1_1core_1_1AntMessage.html',
    'api/structanthocnet_1_1core_1_1ClassicMetric.html',
    'api/ant__message__codec_8h.html', 'api/ant__message__codec_8h_source.html'];
  for (const scheme of ['light', 'dark']) await sweep(apiSample, scheme, `${apiSample.length} API templates`);
  // Old URLs (#648): the stubs web/site-redirects.sh writes must land on the
  // new page with the query and the hash intact, so deep links in papers,
  // issues and Zenodo records keep pointing at the same place.
  for (const [from, wantPath, wantSearch, wantHash] of [
    ['learn/#vanet?seed=3', '/', '', '#vanet?seed=3'],
    ['benchmarks/grid/?from=paper#what-it-varies', '/docs/benchmarks/grid/', '?from=paper', '#what-it-varies'],
    ['adr/', '/docs/adr/', '', ''],
  ]) {
    const p = await browser.newPage();
    await p.goto(base + from);
    await p.waitForURL((u) => u.pathname === wantPath, { timeout: 10000 }).catch(() => {});
    const u = new URL(p.url());
    if (u.pathname !== wantPath || u.search !== wantSearch || u.hash !== wantHash) {
      fail(`redirect ${from}: landed on ${u.pathname}${u.search}${u.hash}, expected ${wantPath}${wantSearch}${wantHash}`);
    } else {
      console.log(`ok: redirect ${from} -> ${wantPath}${wantSearch}${wantHash}`);
    }
    await p.close();
  }
  // Search from the bar finds a page and shows its place.
  const p = await browser.newPage();
  await p.goto(base + 'docs/');
  await p.fill('#ahn-q', 'pheromone evaporation');
  await p.locator('#ahn-results a').first().waitFor({ timeout: 5000 });
  console.log(`ok: search — first hit "${(await p.locator('#ahn-results a').first().textContent()).trim().slice(0, 60)}"`);
  await p.close();
} else {
  console.log('skip: docs/API not assembled (web/build-site.sh only); web/build-pages.sh adds them');
}

// What the card that ends a level reads (#101). The site's build always writes it
// (tools/evidence.py); AntHocNet's own build of the game has none, and its card shows neither.
const evidence = await fetch(base + 'evidence.json').then((r) => (r.ok ? r.json() : null));
// A result as evidence.py writes it, with invented values: the card is tested whether or not a released run exists.
const INVENTED = { run: '2000-01-01-invented', date: '2000-01-01', n: 7, reference: 'aodv', ns3: '0.0', commit: '0'.repeat(40), release: 'v0.0.0',
  image: `sha256:${'0'.repeat(64)}`, metrics: { pdr: ['+1.50', '-0.25', '+3.00'], delay99: ['-1234.50', '-2000.00', '-469.00'], nrl: ['-0.00', '-0.10', '+0.00'] } };
// 3c. The campaign (#566/#567/#569): the chapter map, a briefing, the Plan
//     phase with the device dock, a run, and the debrief -- level 1.2 played to
//     the end through the UI, with axe (serious/critical) on every screen, day
//     and night.
// 5a. ns-3 replay (#641): the page plays a recorded trace, or says the run is
//     not recorded yet; either way no page error and axe finds nothing serious.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript({ content: axeSource });
  await p.goto(base + 'replay.html#manet');
  await p.waitForFunction(() => /(?:^t )|not been recorded/.test(document.getElementById('rpStats').textContent
    + document.getElementById('rpAbout').textContent), null, { timeout: 15000 }).catch(() => {});
  const stats = (await p.locator('#rpStats').textContent()).trim();
  const about = (await p.locator('#rpAbout').textContent()).trim();
  const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id));
  if (v.length) fail(`replay: axe ${v.join(' | ')}`);
  if (errors.length) fail(`replay: page errors: ${errors.join(' | ')}`);
  else if (!stats.startsWith('t ') && !about.includes('not been recorded')) fail(`replay: neither playing nor "not recorded" (${about.slice(0, 80)})`);
  else if (!v.length) console.log(`ok: replay — ${stats.startsWith('t ') ? 'playing the recorded manet run' : 'no trace yet, says so'}; axe clean`);
  // The map follows the day/night button: the sky in its corner is the page's own again.
  if (stats.startsWith('t ')) {
    const corner = () => p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.getElementById('rpView');
      done([...c.getContext('2d').getImageData(2, 2, 1, 1).data].slice(0, 3));
    }))));
    const day = await corner();
    await p.locator('#theme').click();
    const night = await corner();
    const sum = (c) => c.reduce((a, b) => a + b, 0);
    if (sum(night) < sum(day) / 2) console.log('ok: replay — the map turns to night with the page');
    else fail(`replay: the map keeps the day's colours at night (${day} then ${night})`);
    // The network chosen last is the one shown, also when the one chosen before it comes later.
    let release;
    const held = new Promise((ok) => { release = ok; });
    await p.route('**/replay/fanet.jsonl', async (r) => { await held; await r.continue(); });
    await p.route('**/replay/mesh.jsonl', (r) => r.fulfill({ body: '{"kind":"header","v":1' }));
    const page = () => p.evaluate(() => document.querySelector('#rpAbout a')?.getAttribute('href') || document.getElementById('rpAbout').textContent);
    await p.locator('#rpCell').selectOption('fanet');
    await p.locator('#rpCell').selectOption('vanet');
    await p.locator('#rpAbout a[href*="vanet"]').waitFor({ timeout: 15000 }).catch(() => {});
    const late = p.waitForResponse('**/replay/fanet.jsonl').then((r) => r.finished());
    release();
    await late;
    await p.waitForTimeout(500);
    const last = await page();
    // A recording cut short is said to be unreadable; the page does not go on loading.
    await p.locator('#rpCell').selectOption('mesh');
    await p.waitForFunction(() => /could not be read/.test(document.getElementById('rpAbout').textContent), null, { timeout: 5000 }).catch(() => {});
    const cut = await page();
    if (!last.includes('vanet') || !cut.includes('could not be read') || errors.length) fail(`replay: chose fanet, then vanet: shows ${last}; a damaged recording: ${cut}; page errors: ${errors.join(' | ') || 'none'}`);
    else console.log('ok: replay — the network chosen last is shown, a damaged recording says so');
  }
  await p.close();
}

for (const scheme of ['light', 'dark']) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme, serviceWorkers: 'block' });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  if (evidence) await p.route('**/evidence.json', (r) => r.fulfill({ json: { ...evidence, cells: { ...evidence.cells, 'grid-rwp': INVENTED } } }));
  await p.addInitScript(() => { try { localStorage.setItem('ahn-campaign-v1', JSON.stringify({ '1.1': 3 })); } catch { /* none */ } });
  await p.addInitScript({ content: axeSource });
  const axe = async (what) => {
    const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id + ': ' + x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
    if (v.length) fail(`campaign ${what} (${scheme}): ${v.join(' | ')}`);
    return v.length;
  };
  await p.goto(base + '#campaign');
  await p.locator('#campaign .chip-btn', { hasText: 'Across the street' }).waitFor({ timeout: 15000 });
  let bad = await axe('map');
  if (await p.locator('#campaign .chip-btn', { hasText: 'Follow the scent' }).isEnabled()) fail(`campaign (${scheme}): 1.3 should be locked until 1.2 is cleared`);
  await p.locator('#campaign .chip-btn', { hasText: 'Across the street' }).click();
  await p.locator('#campaign button', { hasText: 'Plan' }).waitFor();
  bad += await axe('briefing');
  await p.locator('#campaign button', { hasText: 'Plan' }).click();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor();
  await p.locator('#dock .dock-btn').first().click();
  bad += await axe('plan phase');
  // Place the laptop where the par solution does (a pixel click depends on the view).
  await p.evaluate(async () => { const { playground } = await import('./js/app.js'); playground.onPlace(250, 150); });
  await p.locator('#hud button', { hasText: 'Run' }).click();
  await p.evaluate(async () => { const { playground } = await import('./js/app.js'); playground.setSpeed(20); });
  await p.locator('#campTitle', { hasText: 'cleared' }).waitFor({ timeout: 30000 }).catch(() => fail(`campaign (${scheme}): level 1.2 did not clear`));
  if (evidence) {
    // The card shows evidence.json's numbers (INVENTED's here), and each says where it is from (#101).
    await p.locator('#campaign .evidence h3').first().waitFor({ timeout: 10000 }).catch(() => {});
    const card = await p.locator('#campaign').textContent();
    const links = await p.locator('#campaign .evidence a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    const lost = ['delivered: +1.50 points (−0.25 to +3.00)', '−1,234.50 ms (−2,000.00 to −469.00)', 'packet: −0.00 (−0.10 to +0.00)', '7 seeds',
      'ns-3 0.0, AntHocNet v0.0.0 (commit 0000000)'].filter((w) => !card.includes(w));
    const from = [`https://github.com/${evidence.repo}/blob/${evidence.commit}/runs/${INVENTED.run}/manifest.json`, evidence.refs.DDG04.href].filter((h) => !links.includes(h));
    if (lost.length || from.length) { bad++; fail(`campaign (${scheme}): the level-end card lacks ${[...lost, ...from].join(', ')}`); }
    if (!await p.locator('#campaign a[href="experiment.html#w=manet&seeds=1-20"]').count()) { bad++; fail(`campaign (${scheme}): the level-end card has no way to Experiment mode`); }
    const kit = p.waitForEvent('download', { timeout: 10000 }).catch(() => null);
    await p.locator('#campaign button', { hasText: 'Take this scene to ns-3' }).click();
    if (!/ns3\.zip$/.test((await kit)?.suggestedFilename() || '')) { bad++; fail(`campaign (${scheme}): the level-end card saves no ns-3 kit`); }
  }
  bad += await axe('debrief');
  const stars = await p.evaluate(() => (JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}').levels || {})['1.2'] || 0);
  if (!stars) fail(`campaign (${scheme}): no stars recorded for 1.2`);
  if (errors.length) fail(`campaign (${scheme}): page errors: ${errors.join(' | ')}`);
  else if (!bad && stars) console.log(`ok: campaign (${scheme}) — map, briefing, plan, run, debrief; 1.2 cleared with ${stars} stars; axe clean`);
  await p.close();
}

// 5a. One progress system (#96): one star total; stored progress from the
//     build before is kept; researcher mode opens every level and is stored;
//     a level link opens a locked level on a fresh profile.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const before = failed;
  // A fresh profile, a link to a level four chapters in: its briefing, and it starts.
  await p.goto(base + '#level=5.3');
  await p.locator('#campTitle', { hasText: 'Level 5.3' }).waitFor({ timeout: 15000 }).catch(() => fail('level link: #level=5.3 did not open the briefing on a fresh profile'));
  if (await p.locator('#hub').isVisible()) fail('level link: the start card covers the briefing');
  if (!await p.locator('#campaign button', { hasText: 'Satellites: the failed link' }).count()) fail('level link: the 5.3 briefing does not offer its drill as practice');
  await p.locator('#campaign button', { hasText: 'Plan' }).click();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor({ timeout: 15000 }).catch(() => fail('level link: level 5.3 did not start'));
  // The lock order is as before with researcher mode off; the switch opens every level.
  await p.goto(base + '#campaign');
  await p.locator('#campaign .chip-btn').first().waitFor({ timeout: 15000 });
  const open = () => p.locator('#campaign .chip-btn:enabled').count();
  const all = await p.locator('#campaign .chip-btn').count();
  if (await open() !== 1) fail(`researcher mode off, fresh profile: ${await open()} levels open, expected 1.1 only`);
  await p.getByLabel(/Researcher mode: every level open/).check();
  if (await open() !== all) fail(`researcher mode on: ${await open()} of ${all} levels open`);
  if (!await p.evaluate(() => document.activeElement?.id === 'researcherMode')) fail('researcher mode: focus left the switch');
  await p.reload();
  await p.locator('#campaign .chip-btn').first().waitFor({ timeout: 15000 });
  if (!await p.getByLabel(/Researcher mode/).isChecked() || await open() !== all) fail('researcher mode is not kept across a reload');
  await p.locator('#campaign .chip-btn[aria-label^="Level 7.1,"]').click();
  await p.locator('#campaign button', { hasText: 'Plan' }).click();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor({ timeout: 15000 }).catch(() => fail('researcher mode: level 7.1 did not start'));
  await p.goto(base + '#campaign');
  await p.reload();
  await p.locator('#campaign .chip-btn').first().waitFor({ timeout: 15000 });
  await p.getByLabel(/Researcher mode/).uncheck();
  if (await open() !== 1) fail('researcher mode off again: the lock order did not come back');
  // Stored progress from the build before: its two entries, read on the next load.
  await p.evaluate(() => {
    localStorage.setItem('ahn-campaign-v1', JSON.stringify({ '1.1': 3, '1.2': 2 }));
    localStorage.setItem('ahn-missions-v1', JSON.stringify({ hello: 3, scouts: 2, 'mesh-quiet': 3 }));
  });
  await p.reload();
  await p.locator('#campaign .chip-btn').first().waitFor({ timeout: 15000 });
  const mapText = (await p.locator('#campaign').textContent()) || '';
  const panel = (await p.locator('#missionBody').textContent()) || '';
  const kept = await p.evaluate(() => JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}'));
  if (JSON.stringify([kept.levels, kept.practice]) !== JSON.stringify([{ '1.1': 3, '1.2': 2 }, { hello: 3, scouts: 2, 'mesh-quiet': 3 }])) fail(`old progress not kept: ${JSON.stringify(kept)}`);
  if (await open() !== 3) fail(`old progress: ${await open()} levels open, expected 1.1 to 1.3`);
  // One total on the page: the map and the panel show the campaign's, and no other.
  const totals = [...new Set((mapText + ' ' + panel).match(/\d+ \/ \d+ stars/g) || [])];
  if (totals.length !== 1 || totals[0] !== `5 / ${all * 3} stars`) fail(`expected the one star total 5 / ${all * 3} stars, found ${JSON.stringify(totals)}`);
  if (await p.locator('#missionBody .stars[aria-label="best try: 3 of 3"]').count() !== 2) fail('old drill scores are not shown as best tries');
  if (errors.length) fail(`progress: page errors: ${errors.join(' | ')}`);
  else if (failed === before) console.log(`ok: progress — #level=5.3 opens and starts on a fresh profile; researcher mode opens all ${all} levels, is kept, and off restores the lock; old stored progress kept; one star total (5 / ${all * 3})`);
  await ctx.close();
}

// 5b. Upgrades (#579): the screen lists every upgrade, earned ones open; a
//     briefing offers an earned upgrade as a toggle that is remembered.
for (const scheme of ['light', 'dark']) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const cleared = Object.fromEntries(['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1', '2.2', '2.3', '2.4', '3.1', '3.2', '3.3'].map((id) => [id, 3]));
  await p.addInitScript((c) => { try { localStorage.setItem('ahn-campaign-v1', JSON.stringify(c)); } catch { /* none */ } }, cleared);
  await p.addInitScript({ content: axeSource });
  await p.goto(base + '#campaign');
  await p.locator('#campaign button', { hasText: 'Upgrades' }).click();
  await p.locator('#campaign .upgrades li').first().waitFor({ timeout: 15000 });
  const cards = await p.locator('#campaign .upgrades li').count();
  const earned = await p.locator('#campaign .upgrades li', { hasText: 'earned' }).count();
  const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
    .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id));
  if (v.length) fail(`upgrades screen (${scheme}): axe ${v.join(' | ')}`);
  await p.locator('#campaign button', { hasText: '← Map' }).click();
  await p.locator('#campaign .chip-btn[aria-label^="Level 3.4,"]').click();
  const box = p.locator('#up-lookahead');
  await box.check();
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('ahn-upgrades-v1') || '{}')['3.4'] || []);
  if (cards !== 3 || earned !== 1) fail(`upgrades screen: ${cards} cards, ${earned} earned (want 3, 1)`);
  else if (!saved.includes('lookahead')) fail(`upgrades: the briefing toggle was not saved (${JSON.stringify(saved)})`);
  else if (errors.length) fail(`upgrades: page errors: ${errors.join(' | ')}`);
  else if (!v.length) console.log('ok: upgrades (' + scheme + ') — 3 cards, lookahead earned by 3.3, toggled on in the 3.4 briefing, axe clean');
  await p.close();
}

// 5c. Chapter 6 (#583): with chapters 1-5 and 6.1-6.2 cleared, the Fire front
//     boss is played through the UI -- two masts on the high ground, the fire
//     front drawn as it advances -- and clears, with no page error.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const ids = ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1', '2.2', '2.3', '2.4', '3.1', '3.2', '3.3', '3.4',
    '4.1', '4.2', '4.3', '4.4', '5.1', '5.2', '5.3', '5.4', '5.5', '6.1', '6.2'];
  const cleared = Object.fromEntries(ids.map((id) => [id, 3]));
  await p.addInitScript((c) => { try { localStorage.setItem('ahn-campaign-v1', JSON.stringify(c)); } catch { /* none */ } }, cleared);
  await p.goto(base + '#campaign');
  await p.locator('#campaign .chip-btn[aria-label^="Level 6.3,"]').click({ timeout: 15000 });
  await p.locator('#campaign button', { hasText: 'Plan' }).click();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor();
  for (const [x, y] of [[400, 520], [700, 520]]) {
    // The dock keeps a device armed after a placement; a second click would disarm it.
    if (!await p.evaluate(async () => typeof (await import('./js/app.js')).playground.onPlace === 'function')) await p.locator('#dock .dock-btn').first().click();
    await p.evaluate(async ([px, py]) => { const { playground } = await import('./js/app.js'); playground.onPlace(px, py); }, [x, y]);
  }
  await p.locator('#hud button', { hasText: 'Run' }).click();
  await p.evaluate(async () => { const { playground } = await import('./js/app.js'); playground.setSpeed(20); });
  // Read the front once the run passes 40 s (an async predicate would not do
  // for waitForFunction: its Promise is truthy at once).
  let fire = [];
  for (let i = 0; i < 300; i++) {
    const at = await p.evaluate(async () => { const { playground } = await import('./js/app.js'); return [playground.world.now(), Array.from(playground.world.jamZones())]; });
    if (at[0] > 40) { fire = at[1]; break; }
    await p.waitForTimeout(100);
  }
  await p.locator('#campTitle', { hasText: 'cleared' }).waitFor({ timeout: 60000 }).catch(() => fail('campaign 6.3: Fire front did not clear'));
  if (evidence) {
    // No recorded run measures this network: the card says so, with no number, and still names the paper (#101).
    await p.locator('#campaign .evidence h3').first().waitFor({ timeout: 10000 }).catch(() => {});
    const card = await p.locator('#campaign .evidence').textContent(), measured = card.split('Where the mechanism')[0];
    if (!measured.includes('No recorded run') || /\d/.test(measured.replace('ns-3', '')) || !await p.locator(`#campaign .evidence a[href="${evidence.refs.DDG04.href}"]`).count()) fail(`campaign 6.3: the card of a network nobody measured: ${card.slice(0, 300)}`);
    else console.log('ok: level-end card — a network with no recorded run shows no number');
  }
  const stars = await p.evaluate(() => (JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}').levels || {})['6.3'] || 0);
  if (fire[0] !== 4) fail(`campaign 6.3: expected the fire front as one 4-corner zone, got ${JSON.stringify(fire.slice(0, 3))}`);
  else if (errors.length) fail(`campaign 6.3: page errors: ${errors.join(' | ')}`);
  else if (stars) console.log(`ok: campaign 6.3 — Fire front played through the UI, the front drawn at y ${Math.round(fire[6])} m by 40 s; cleared with ${stars} stars`);
  await p.close();
}

// 5d. Chapter 7 (#584): Jammed, played through the UI -- three masts on the
//     north ridge -- clears while the jammer covers the valley floor.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const ids = ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1', '2.2', '2.3', '2.4', '3.1', '3.2', '3.3', '3.4',
    '4.1', '4.2', '4.3', '4.4', '5.1', '5.2', '5.3', '5.4', '5.5', '7.1'];
  await p.addInitScript((c) => { try { localStorage.setItem('ahn-campaign-v1', JSON.stringify(c)); } catch { /* none */ } },
    Object.fromEntries(ids.map((id) => [id, 3])));
  await p.goto(base + '#campaign');
  await p.locator('#campaign .chip-btn[aria-label^="Level 7.2,"]').click({ timeout: 15000 });
  await p.locator('#campaign button', { hasText: 'Plan' }).click();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor();
  for (const x of [300, 600, 900]) {
    if (!await p.evaluate(async () => typeof (await import('./js/app.js')).playground.onPlace === 'function')) await p.locator('#dock .dock-btn').first().click();
    await p.evaluate(async (px) => { const { playground } = await import('./js/app.js'); playground.onPlace(px, 100); }, x);
  }
  await p.locator('#hud button', { hasText: 'Run' }).click();
  await p.evaluate(async () => { const { playground } = await import('./js/app.js'); playground.setSpeed(20); });
  await p.locator('#campTitle', { hasText: 'cleared' }).waitFor({ timeout: 60000 }).catch(() => fail('campaign 7.2: Jammed did not clear'));
  const stars = await p.evaluate(() => (JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}').levels || {})['7.2'] || 0);
  if (errors.length) fail(`campaign 7.2: page errors: ${errors.join(' | ')}`);
  else if (stars) console.log(`ok: campaign 7.2 — Jammed played through the UI, masts on the ridge; cleared with ${stars} stars`);
  await p.close();
}

// 5e. Chapter 8 (#585): One network, the finale, played through the UI on the
//     globe -- the HAPS slot fills the chain's gap -- and clears.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const ids = ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1', '2.2', '2.3', '2.4', '3.1', '3.2', '3.3', '3.4',
    '4.1', '4.2', '4.3', '4.4', '5.1', '5.2', '5.3', '5.4', '5.5', '8.1', '8.2'];
  await p.addInitScript((c) => { try { localStorage.setItem('ahn-campaign-v1', JSON.stringify(c)); } catch { /* none */ } },
    Object.fromEntries(ids.map((id) => [id, 3])));
  await p.goto(base + '#campaign');
  await p.locator('#campaign .chip-btn[aria-label^="Level 8.3,"]').click({ timeout: 15000 });
  await p.locator('#campaign button', { hasText: 'Plan' }).click();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor();
  await p.locator('#dock .dock-btn', { hasText: 'HAPS' }).click();  // a fixed site: placed at once
  const globe = await p.evaluate(async () => { const { playground } = await import('./js/app.js'); return playground.world.channel(); });
  await p.locator('#hud button', { hasText: 'Run' }).click();
  await p.evaluate(async () => { const { playground } = await import('./js/app.js'); playground.setSpeed(20); });
  await p.locator('#campTitle', { hasText: 'cleared' }).waitFor({ timeout: 60000 }).catch(() => fail('campaign 8.3: One network did not clear'));
  const stars = await p.evaluate(() => (JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}').levels || {})['8.3'] || 0);
  if (globe !== 3) fail(`campaign 8.3: expected the mixed channel (3), got ${globe}`);
  else if (errors.length) fail(`campaign 8.3: page errors: ${errors.join(' | ')}`);
  else if (stars) console.log(`ok: campaign 8.3 — One network played through the UI on the mixed channel, the HAPS gap filled; cleared with ${stars} stars`);
  await p.close();
}

// 5f. One level of chapters 2, 3, 4 and 5 played to the end through the UI
//     (#21's criterion, #378), day and night: the level's own par solution,
//     placed from the dock and answered in the HUD's quiz, then run; axe on
//     the running HUD (the quiz included) and on the debrief.
for (const id of ['2.3', '3.3', '4.1', '5.1']) {
  for (const scheme of ['light', 'dark']) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript({ content: axeSource });
    await p.addInitScript((upTo) => {
      // Every level before this one cleared, so its chip is open.
      const all = ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1', '2.2', '2.3', '2.4', '3.1', '3.2', '3.3', '3.4',
        '4.1', '4.2', '4.3', '4.4', '5.1'];
      try { localStorage.setItem('ahn-campaign-v1', JSON.stringify(Object.fromEntries(all.slice(0, all.indexOf(upTo)).map((l) => [l, 3])))); } catch { /* none */ }
    }, id);
    const what = `campaign ${id} (${scheme})`;
    let bad = 0;
    const axe = async (where) => {
      const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
        .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id + ': ' + x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
      if (v.length) { bad++; fail(`${what}, ${where}: ${v.join(' | ')}`); }
    };
    try {
      await p.goto(base + '#campaign');
      await p.locator(`#campaign .chip-btn[aria-label^="Level ${id},"]`).click({ timeout: 15000 });
      await p.locator('#campaign button', { hasText: 'Plan' }).click();
      await p.locator('#hud button', { hasText: 'Run' }).waitFor();
      const level = await p.evaluate(async (lid) => {
        const l = (await import('./js/campaign/levels.js')).levelById(lid);
        return { par: l.par, palette: l.palette.map((x) => x.class) };
      }, id);
      for (const step of level.par) {
        if ('answer' in step) {
          // Scan while the quiz is on screen: answering rebuilds the HUD without it.
          await p.locator('#hud .quiz button').nth(step.answer).waitFor();
          await axe('the quiz');
          await p.locator('#hud .quiz button').nth(step.answer).click();
          continue;
        }
        const slot = p.locator('#dock .dock-btn').nth(level.palette.indexOf(step.class));
        if (await slot.getAttribute('aria-pressed') !== 'true') await slot.click();
        await p.evaluate(async ([x, y]) => { (await import('./js/app.js')).playground.onPlace(x, y); }, [step.x, step.y]);
      }
      await p.locator('#hud button', { hasText: 'Run' }).click();
      await axe('the running HUD');
      await p.evaluate(async () => { (await import('./js/app.js')).playground.setSpeed(20); });
      await p.locator('#campTitle', { hasText: 'cleared' }).waitFor({ timeout: 90000 });
      await axe('the debrief');
      const stars = await p.evaluate((lid) => (JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}').levels || {})[lid] || 0, id);
      if (!stars) fail(`${what}: no stars recorded`);
      else if (errors.length) fail(`${what}: page errors: ${errors.join(' | ')}`);
      else if (!bad) console.log(`ok: ${what} — par solution played through the UI to the debrief; cleared with ${stars} stars; axe clean`);
    } catch (e) {
      fail(`${what}: did not play to the end: ${String(e.message).split('\n')[0]}`);
    }
    await p.close();
  }
}

// 5g. The game on a phone (#98), 390x800, touch only, day and night: a first
//     visit, Play, and level 1.1 to its debrief with taps alone. When the level
//     starts the field is at least 60 % of the screen's height, and every
//     tool, the pause button, Run and the next goal are on the screen without
//     scrolling, each at least 44 px; the rest of the HUD and of the controls
//     opens from one button each. axe on the level and on the debrief. Then
//     no sideways scroll, and a field as wide as the screen, from 320 to 720 px.
for (const scheme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, colorScheme: scheme });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript({ content: axeSource });
  const axe = async (what) => {
    const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
      .filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id + ': ' + x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('; ')));
    for (const x of v) fail(`phone level, ${what} (${scheme}): axe ${x}`);
    await p.evaluate(() => window.scrollTo(0, 0));  // axe scrolls what it measures into view and leaves the page there
    return v.length;
  };
  let bad = 0;
  const no = (m) => { bad++; fail(`phone level (${scheme}): ${m}`); };
  await p.goto(base);
  await p.locator('#hubPlay').waitFor({ timeout: 15000 });
  if (await p.locator('#tools').isVisible()) no('the tool bar shows over the start card');
  await p.locator('#hubPlay').tap();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor({ timeout: 10000 }).catch(() => no('Play did not open level 1.1'));
  // What is on the screen, unscrolled: [selector, what it is, at least 44 px?].
  const need = [['#tools [data-tool="inspect"]', 'Inspect', true], ['#tools [data-tool="move"]', 'Move', true], ['#tools [data-tool="build"]', 'Build', true],
    ['#tools [data-tool="bulldoze"]', 'Bulldoze', true], ['#tools [data-tool="flow"]', 'Flow', true], ['.speeds [data-speed="0"]', 'pause', true],
    ['#hud .primary', 'Run', true], ['#hud .hud-more', 'the HUD\'s "more" button', true], ['#menuMore', 'World and settings', true],
    ['#hud .goals li.next', 'the next goal', false]];
  const seen = await p.evaluate((need) => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    return {
      scrollY: window.scrollY, vh: window.innerHeight, vw: window.innerWidth, map: box(document.getElementById('map')),
      items: need.map(([sel]) => { const e = document.querySelector(sel); return e && e.getClientRects().length ? box(e) : null; }),
      goals: [...document.querySelectorAll('#hud .goals li')].filter((li) => li.getClientRects().length).length,
      names: [...document.querySelectorAll('#tools .tool')].map((b) => b.getAttribute('aria-label') || b.title || b.textContent.trim()),
    };
  }, need);
  if (seen.scrollY !== 0) no(`the page is scrolled by ${seen.scrollY} px when the level starts`);
  if (seen.map.h < 0.6 * seen.vh) no(`the field is ${Math.round(seen.map.h)} px of ${seen.vh} px, under 60 %`);
  if (seen.map.w < seen.vw - 24) no(`the field is ${Math.round(seen.map.w)} px wide on a ${seen.vw} px screen`);
  need.forEach(([, what, target], i) => {
    const b = seen.items[i];
    if (!b) return no(`${what} is not shown`);
    if (b.y < 0 || b.y + b.h > seen.vh + 0.5 || b.x < 0 || b.x + b.w > seen.vw + 0.5) no(`${what} is off the screen (y ${Math.round(b.y)} to ${Math.round(b.y + b.h)})`);
    if (target && (b.w < 43.5 || b.h < 43.5)) no(`${what} is ${Math.round(b.w)}x${Math.round(b.h)} px, a touch target is at least 44`);
  });
  if (seen.goals !== 1) no(`${seen.goals} goals shown before the HUD is opened, expected the next one only`);
  if (seen.names.some((n) => !n)) no(`a tool has no accessible name: ${JSON.stringify(seen.names)}`);
  bad += await axe('plan');
  // The rest opens on a tap, and closes again.
  await p.locator('#hud .hud-more').tap();
  if (await p.locator('#hud .goals li:visible').count() < 2 || !await p.locator('#hud button', { hasText: 'Retry' }).isVisible()) no('"more" did not show every goal and Retry');
  if (await p.locator('#hud .hud-more').getAttribute('aria-expanded') !== 'true') no('"more" does not say it is expanded');
  bad += await axe('HUD open');
  await p.locator('#hud .hud-more').tap();
  if (await p.locator('#world').isVisible()) no('World shows before "World and settings" is opened');
  // Touch on the field, as real touch events (CDP): a tap inspects, two
  // fingers zoom, a drag on the ground pans, and with Move a drag carries a
  // device. Level 1.1 is won by carrying phone 1 into range of phone 0, so the
  // level is finished with touch alone. Where a device is on the screen is
  // read from the renderer; what is done to it is the touch.
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id })) });
  const swipe = async (from, to, steps = 8) => {
    await touch('touchStart', [from]);
    for (let k = 1; k <= steps; k++) await touch('touchMove', [[from[0] + (to[0] - from[0]) * k / steps, from[1] + (to[1] - from[1]) * k / steps]]);
    await touch('touchEnd', []);
  };
  const at = (x, y) => p.evaluate(async ([x, y]) => {
    const { playground } = await import('./js/app.js');
    const r = document.getElementById('view').getBoundingClientRect();
    const [px, py] = playground.renderer.project(x, y, 0);
    return [r.left + px, r.top + py];
  }, [x, y]);
  const state = () => p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    const pos = playground.world.positions();
    return { zoom: playground.renderer.zoom, origin: playground.renderer.project(0, 0, 0), x1: pos[4], y1: pos[5], insp: document.getElementById('inspBody').textContent.trim().length };
  });
  const s0 = await state();
  const phone1 = await at(310, 125);
  await touch('touchStart', [phone1]);
  await touch('touchEnd', []);
  const s1 = await state();
  if (!s1.insp || s1.insp === s0.insp) no('a tap on a device did not fill the inspector');
  const mid = await at(200, 200);
  await touch('touchStart', [[mid[0] - 30, mid[1]], [mid[0] + 30, mid[1]]]);
  for (let k = 1; k <= 6; k++) await touch('touchMove', [[mid[0] - 30 - 8 * k, mid[1]], [mid[0] + 30 + 8 * k, mid[1]]]);
  await touch('touchEnd', []);
  const s2 = await state();
  if (!(s2.zoom > s1.zoom * 1.2)) no(`two fingers moving apart did not zoom in (zoom ${s1.zoom} to ${s2.zoom})`);
  await swipe(mid, [mid[0] + 40, mid[1] - 30]);  // the zoom kept this point of the ground under the fingers; no device is there
  const s3 = await state();
  if (Math.hypot(s3.origin[0] - s2.origin[0], s3.origin[1] - s2.origin[1]) < 10) no('a drag on the ground did not pan the field');
  await p.locator('#center').scrollIntoViewIfNeeded();
  await p.locator('#center').tap();
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.locator('#tools [data-tool="move"]').tap();
  await swipe(await at(310, 125), await at(190, 125), 12);
  const s4 = await state();
  if (Math.abs(s4.x1 - 190) > 25 || Math.abs(s4.y1 - 125) > 25) no(`dragging phone 1 with Move left it at (${Math.round(s4.x1)}, ${Math.round(s4.y1)}), expected near (190, 125)`);
  await p.locator('#hud .primary').tap();
  await p.locator('#menuMore').tap();
  if (!await p.locator('#world').isVisible() || !await p.locator('#lang').isVisible() || await p.locator('#menuMore').getAttribute('aria-expanded') !== 'true') no('"World and settings" did not open World and Language');
  bad += await axe('controls open');
  await p.locator('.speeds [data-speed="5"]').tap();
  await p.locator('#menuMore').tap();
  await p.locator('#campTitle', { hasText: 'cleared' }).waitFor({ timeout: 60000 }).catch(() => no('level 1.1 did not clear with taps alone'));
  bad += await axe('debrief');
  const stars = await p.evaluate(() => (JSON.parse(localStorage.getItem('ahn-progress-v2') || '{}').levels || {})['1.1'] || 0);
  if (!stars) no('no stars recorded for 1.1');
  for (const e of errors) no(`page error: ${e}`);
  if (!bad) console.log(`ok: phone level (${scheme}) — 390x800, touch only: Play, tap to inspect, two fingers to zoom, a drag to pan, a phone carried with Move, 1.1 cleared with ${stars} stars; the field is ${Math.round(100 * seen.map.h / seen.vh)} % of the screen; five tools, pause, Run and the next goal on screen, 44 px; axe clean`);
  await ctx.close();
}
for (const width of [320, 360, 430, 720]) {  // 720: still the phone layout (it ends at 760 px)
  const p = await browser.newPage({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });
  await p.goto(base);
  await p.locator('#hubPlay').waitFor({ timeout: 15000 });
  const front = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await p.locator('#hubPlay').tap();
  await p.locator('#hud button', { hasText: 'Run' }).waitFor({ timeout: 10000 }).catch(() => {});
  await p.locator('#menuMore').tap();
  await p.locator('#hud .hud-more').tap();
  const level = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  // The field fills the width: no side column is left beside it.
  const beside = await p.evaluate(() => Math.round(window.innerWidth - document.querySelector('.map').getBoundingClientRect().width));
  if (front > 1 || level > 1) fail(`phone at ${width} px: scrolls sideways by ${front} px on the start card, ${level} px in a level with everything open`);
  else if (beside > 40) fail(`phone at ${width} px: the field leaves ${beside} px of the width beside it`);
  else console.log(`ok: phone at ${width} px — no sideways scroll on the start card or in a level with the controls and the HUD open; the field fills the width`);
  await p.close();
}

// 4. The default ad hoc world mixes walking and standing phones (#542 follow-up).
{
  const { p, errors } = await page('#manet?seed=1');
  await loaded(p);
  const moved = await p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    playground.setSpeed(0);
    const w = playground.world;
    const a = Array.from(w.positions());
    w.advanceTo(w.now() + 20);
    const b = Array.from(w.positions());
    let walk = 0, still = 0;
    for (let i = 0; i < a.length / 4; i++) (Math.hypot(a[4 * i] - b[4 * i], a[4 * i + 1] - b[4 * i + 1]) > 1e-9 ? walk++ : still++);
    return { walk, still };
  });
  if (errors.length) fail(`mixed mobility: console errors: ${errors.join(' | ')}`);
  if (!moved.walk || moved.still < 10) fail(`manet: expected walkers and >= 10 still phones, got ${JSON.stringify(moved)}`);
  else console.log(`ok: manet — ${moved.walk} phones moved in 20 s, ${moved.still} stood still`);
  await p.close();
}
{
  const { p, errors } = await page('#satellite?seed=1');
  await loaded(p);
  const orbit = await p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    playground.setSpeed(0);
    const w = playground.world;
    const a = Array.from(w.positions());
    w.advanceTo(w.now() + 10);
    const b = Array.from(w.positions());
    let moved = 0, n = a.length / 4, rMin = Infinity, rMax = 0;
    const cx = w.areaX() / 2, cy = w.areaY() / 2;
    for (let i = 0; i < n; i++) {
      if (Math.hypot(a[4 * i] - b[4 * i], a[4 * i + 1] - b[4 * i + 1], a[4 * i + 2] - b[4 * i + 2]) > 1e5) moved++;
      const r = Math.hypot(b[4 * i] - cx, b[4 * i + 1] - cy, b[4 * i + 2]);
      rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
    }
    return { n, moved, rMin, rMax };
  });
  if (errors.length) fail(`orbits: console errors: ${errors.join(' | ')}`);
  // Chords of the circle sit a little inside it: allow 0.1 % below the radius.
  if (orbit.moved !== orbit.n || orbit.rMax > 7.5711e6 || orbit.rMin < 7.563e6) fail(`satellite: expected all on 7571 km orbits and moving, got ${JSON.stringify(orbit)}`);
  else console.log(`ok: satellite — all ${orbit.n} moved >100 km in 10 s on their 7571 km orbits`);
  await p.close();
}

// 5. Offline (#624): after one visit the service worker has the game shell, so
//    with the network off the game reloads and a world still delivers, and the
//    Workshop opens.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base + '#manet?seed=1');
  const build = await p.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    return reg.active ? keys.find((k) => k.startsWith('ahn-game-')) || '' : '';
  });
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForFunction(() => document.getElementById('clock')?.textContent.includes('t 0:0'), null, { timeout: 15000 })
    .catch(() => fail('offline: the game did not start with the network off'));
  const delivered = await p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    let n = 0;
    playground.on((e) => { if (e.kind === 4) n++; });
    playground.setSpeed(20);
    await new Promise((r) => setTimeout(r, 6000));
    return n;
  }).catch((e) => { fail(`offline: ${e.message}`); return 0; });
  const shop = await p.goto(base + 'workshop.html').then((r) => r && r.ok()).catch(() => false);
  if (!build) fail('offline: no service worker cache after the first visit');
  else if (!delivered) fail('offline: the world delivered nothing with the network off');
  else if (!shop) fail('offline: the Workshop did not open with the network off');
  else if (errors.length) fail(`offline: page errors: ${errors.join(' | ')}`);
  else console.log(`ok: offline — ${build} cached, the game reloads and delivers (${delivered}) and the Workshop opens with the network off`);
  // The shell holds one language (#428): an English visit downloads no other language file.
  await ctx.setOffline(false);
  const others = await p.evaluate(async () => {
    const keys = await caches.keys();
    const cache = await caches.open(keys.find((k) => k.startsWith('ahn-game-')));
    return (await cache.keys()).map((r) => new URL(r.url).pathname).filter((u) => /\/i18n\//.test(u) && !u.endsWith('/en.json'));
  }).catch((e) => [e.message]);
  if (others.length) fail(`offline: an English visit cached ${others.join(', ')}`);
  else console.log('ok: offline — an English visit keeps English only');
  await ctx.close();
}

// 5b. Offline in Portuguese (#428): the language a viewer uses is kept when it
//     is first used, so the game also reloads in it with the network off.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('ahn-lang', 'pt-BR'); } catch { /* none */ } });
  await p.goto(base + '#manet?seed=1');
  // Asked in a loop: the answer is a promise, which a waitForFunction predicate would take for a yes.
  let kept = false;
  for (let i = 0; i < 120 && !kept; i++) {
    kept = await p.evaluate(async () => {
      const key = (await caches.keys()).find((k) => k.startsWith('ahn-game-'));
      // (The worker controls the page once it is active and has claimed it: only then does a reload reach it.)
      return !!key && !!navigator.serviceWorker.controller && !!(await (await caches.open(key)).match(new URL('i18n/pt-BR.json', location.href).href));
    }).catch(() => false);
    if (!kept) await new Promise((r) => setTimeout(r, 250));
  }
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForFunction(() => document.getElementById('clock')?.textContent.includes('t 0:0'), null, { timeout: 15000 }).catch(() => {});
  const tools = await p.locator('.toolbox .titlebar').first().textContent().then((s) => s.trim()).catch(() => '');
  if (!kept) fail('offline (pt-BR): the language in use was not cached');
  else if (tools !== 'Ferramentas') fail(`offline (pt-BR): the page is not in Portuguese with the network off: tools title "${tools}"`);
  else console.log('ok: offline — Portuguese, once used, reloads with the network off');
  await ctx.close();
}

// 5c. A new build keeps the languages the old one had kept (#428): an earlier
//     build's cache holds Portuguese; an English visit installs this build, and
//     Portuguese is in its cache before the old one is deleted: fetched anew;
//     or, when the server does not answer for it, as the earlier build had it;
//     or, when that cannot be stored either (#584), still in the old cache,
//     alone. The worker takes the page and Portuguese is there offline each time.
for (const [what, answers, room] of [['fetched anew', true, true], ['as it was, when the server does not answer for it', false, true], ['in the old cache, when there is no room for a copy', false, false]]) {
  const pt = '/i18n/pt-BR.json';
  gone = answers ? '' : pt;
  prelude = room ? '' : `{ const put = Cache.prototype.put; Cache.prototype.put = function (r, x) { return new URL(r.url || r).pathname === '${pt}' ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : put.call(this, r, x); }; }\n`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  await p.goto(base + 'img/icon.svg');  // this origin, and no service worker yet
  await p.evaluate(async (urls) => {
    const c = await caches.open('ahn-game-an-earlier-build');
    for (const url of urls) await c.put(url, new Response('{}', { headers: { 'content-type': 'application/json' } }));
  }, [base + 'js/app.js', base + 'i18n/pt-BR.json']);
  await p.goto(base + '#manet?seed=1');
  let state = null;
  for (let i = 0; i < 120 && !(state && state.claimed); i++) {
    state = await p.evaluate(async () => {
      const old = 'ahn-game-an-earlier-build', keys = (await caches.keys()).filter((k) => k.startsWith('ahn-game-'));
      const size = async (cacheName) => (await (await caches.match(new URL('i18n/pt-BR.json', location.href).href, { cacheName }))?.text())?.length;
      return {
        claimed: !!navigator.serviceWorker.controller, keys, now: await size(keys.find((k) => k !== old)),
        old: keys.includes(old) ? [(await (await caches.open(old)).keys()).length, await size(old)] : null,
      };
    }).catch(() => null);
    if (!(state && state.claimed)) await new Promise((r) => setTimeout(r, 250));
  }
  await ctx.setOffline(true);
  const offline = state?.claimed && await p.evaluate(() => fetch('i18n/pt-BR.json').then((r) => r.text()).catch(() => null));
  const good = state && (answers ? state.now > 100 : room ? state.now === 2 : !state.now) && (room ? !state.old : String(state.old) === '1,2');
  if (!state || !state.claimed) fail(`offline (new build, Portuguese ${what}): the service worker never took the page`);
  else if (!good || !offline || (answers ? offline.length < 100 : offline !== '{}')) fail(`offline (new build, Portuguese ${what}): not so: ${JSON.stringify(state)}, offline ${offline?.slice(0, 20)}`);
  else console.log(`ok: offline — a new build keeps the language the earlier one had kept: ${what}`);
  await ctx.close();
}
gone = ''; prelude = '';

// 5h. A deploy while the browser's HTTP cache still holds the files of the visit
//     before it, as Pages allows (max-age=600): the next visit gets the deployed
//     files, the new build's offline cache holds them too, an unchanged file
//     costs a 304, and the core, named by its content, is not asked for again
//     (#579). A server of its own, for the worker's own list of files: the one above sends no cache headers.
{
  const worker = await fetch(base + 'sw.js').then((r) => r.text());
  const listed = ['SHELL', 'LAZY'].flatMap((n) => JSON.parse(new RegExp(`^const ${n} = (.*);$`, 'm').exec(worker)[1]));
  const files = new Map(await Promise.all([...listed, 'sw.js'].map(async (f) => {
    const r = await fetch(base + f);
    return ['/' + f.split('?')[0], { type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()) }];
  })));
  const deployed = new Map();  // path -> the text of the new build's file
  const asked = [];
  const pages = http.createServer((req, res) => {
    const p = req.url.split('?')[0].replace(/\/$/, '/index.html'), file = files.get(p);
    if (!file) { res.writeHead(404); res.end(); return; }
    const etag = deployed.has(p) ? '"new"' : '"old"', same = req.headers['if-none-match'] === etag;
    asked.push([p, same ? 304 : 200]);
    res.writeHead(same ? 304 : 200, { 'content-type': file.type, 'cache-control': 'max-age=600', etag });
    res.end(same ? undefined : deployed.get(p) ?? file.body);
  });
  await new Promise((ok) => pages.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${pages.address().port}/`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  // Asked in a loop, as in 5b: the answers are promises.
  const until = async (what, arg) => {
    let yes = false;
    for (let i = 0; i < 80 && !yes; i++) {
      yes = await p.evaluate(what, arg).catch(() => false);
      if (!yes) await new Promise((r) => setTimeout(r, 250));
    }
    return yes;
  };
  const started = () => p.waitForFunction(() => document.getElementById('clock')?.textContent.includes('t 0:0'), null, { timeout: 20000 }).then(() => true).catch(() => false);
  await p.goto(at + '#manet?seed=1');
  const ready = await started() && await until(() => !!navigator.serviceWorker.controller);
  const old = (f) => files.get(f).body.toString();
  deployed.set('/js/app.js', old('/js/app.js') + '\nwindow.deployed = true;\n');
  deployed.set('/js/workshop.js', old('/js/workshop.js') + '\n// deployed\n');  // not on this page: only the new worker's install asks for it
  deployed.set('/sw.js', worker.replace(/^const BUILD = .*;$/m, "const BUILD = 'the-next-build';"));
  asked.length = 0;
  await p.goto('about:blank');
  await p.goto(at + '#manet?seed=1');
  const runs = await started();
  const fresh = await p.evaluate(() => !!window.deployed);
  const kept = await until(async () => {
    const hit = await (await caches.open('ahn-game-the-next-build')).match(new URL('js/workshop.js', location.href).href);
    return !!hit && (await hit.text()).endsWith('// deployed\n');
  });
  const core = asked.filter(([f]) => /^\/anthocnet\.(js|wasm)$/.test(f)), whole = asked.filter(([f, code]) => code === 200 && !deployed.has(f));
  if (!ready || !runs) fail(`deploy: the game did not start (before ${ready}, after ${runs})`);
  else if (!fresh) fail('deploy: the visit after a deploy got an old script from the HTTP cache');
  else if (!kept) fail("deploy: the new build's offline cache does not hold the deployed file");
  else if (core.length || whole.length) fail(`deploy: files that had not changed were downloaded again: ${[...core, ...whole].join(' ')}`);
  else console.log(`ok: deploy — the next visit and the new offline cache get the deployed files past the HTTP cache; ${asked.length - 3} answers of 304 or new, none of them the core`);
  await ctx.close();
  pages.close();
}

await docsSweep;
await browser.close();
server.close();
if (failed) { console.log(`learn smoke: FAIL (${failed})`); process.exit(1); }
console.log('learn smoke: PASS');
