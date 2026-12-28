// The map draws the ants the core reports (#94). In headless Chromium, on a
// fixed seed:
//   1. over an interval of simulated time, the ants and crumbs the renderer
//      was asked to draw (IsoRenderer.stats.asked, by kind) equal the event
//      log's TxAnt and TxData counts for the same interval, kind by kind;
//   2. each kind's colour on the map is its token in shell/tokens.css, the seven
//      differ from one another, day and night, and the legend names every
//      type with a swatch and links the ant types to docs/ant-types/;
//   3. on the largest built-in world (the 64-satellite shell) at 20x, no
//      frame draws more sprites than the cap, and the overflow is non-zero
//      at some point (so the density path is exercised);
//   3b. a link whose pheromone the bench lowers gets a fainter trail;
//   4. under prefers-reduced-motion the renderer is still and the counts
//      still match (a still frame shows the ants; it does not drop them).
// Then devices.mjs, on the same server: every device class has its own drawing (#97);
// and scenery.mjs: every chapter's ground has its own look.
// The counter is read-only: nothing in the page decides anything from it.
//
// Usage: node web/test/ants.test.mjs <assembled-site-root>
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's pre-installed one)
// Needs: playwright-core resolvable from the working directory (as smoke.mjs).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockTags } from './no-tags.mjs';
import { checkDevices } from './devices.mjs';
import { checkScenery } from './scenery.mjs';
import { until } from './open-page.mjs';

if (!process.argv[2]) { console.error('usage: ants.test.mjs <site-root>'); process.exit(2); }
const root = path.resolve(process.argv[2]);  // absolute, so a relative argument works everywhere below
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const siteRoot = root;
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (p.endsWith('/')) p += 'index.html';
  // Serve only files inside the site root: resolve, then compare whole path
  // components, so neither `..` nor a sibling folder whose name starts with
  // the root's (`<root>-other`) can be reached.
  const f = path.resolve(siteRoot, '.' + path.sep + p);
  if (!f.startsWith(siteRoot + path.sep)) { res.writeHead(404); res.end(); return; }  // before any fs call
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
// Loopback only; with a host, listen() resolves it first, so wait for it.
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;
const preinstalled = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const executablePath = process.env.CHROMIUM || (fs.existsSync(preinstalled) ? preinstalled : undefined);
const browser = blockTags(await chromium.launch({ executablePath }));  // no Google Tag Manager request leaves the smoke (#494)
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ': ' + detail}`); };

async function open(hash, options = {}) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, ...options });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base + hash);
  await until(p, async () => !!(await import('./js/app.js')).playground.world);
  return [p, errors];
}

/** Run `seconds` of simulated time at `speed`; return what the event log held
 *  and what the renderer was asked to draw in that interval, by kind. */
function interval(p, seconds, speed) {
  return p.evaluate(async ([seconds, speed]) => {
    const { playground } = await import('./js/app.js');
    const { Ev, antKind } = await import('./js/engine.js');
    const frames = (n) => new Promise((done) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : done()); step(); });
    const R = playground.renderer;
    document.getElementById('ovHello').checked = true; // a hello is drawn only while its overlay is on
    playground.setSpeed(0);
    await frames(2); // everything already logged has been handed to the renderer
    const before = R.stats.asked;
    const logged = {};
    const off = playground.on((e) => {
      const kind = e.kind === Ev.TxAnt ? antKind(e.a, e.b) : e.kind === Ev.TxData ? 'data' : null;
      if (kind) logged[kind] = (logged[kind] || 0) + 1;
    });
    const t0 = playground.world.now();
    playground.setSpeed(speed);
    while (playground.world.now() < t0 + seconds) await frames(1);
    playground.setSpeed(0);
    await frames(2);
    off();
    const after = R.stats.asked;
    const asked = {};
    for (const k of Object.keys(after)) if (after[k] - (before[k] || 0)) asked[k] = after[k] - (before[k] || 0);
    return { logged, asked, from: t0, to: playground.world.now(), still: R.still };
  }, [seconds, speed]);
}

const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const KINDS = ['reactive', 'backward', 'proactive', 'repair', 'linkfail', 'hello', 'data'];

// 1. The count, kind by kind, on a fixed seed.
{
  const [p, errors] = await open('#manet?seed=1');
  const r = await interval(p, 12, 2);
  check(`manet seed 1, t=${r.from.toFixed(1)}..${r.to.toFixed(1)} s: asked to draw = logged, by kind (${JSON.stringify(r.logged)})`,
    same(r.logged, r.asked), `logged ${JSON.stringify(r.logged)} drawn ${JSON.stringify(r.asked)}`);
  for (const k of ['reactive', 'backward', 'hello', 'data']) check(`manet: the interval holds ${k} (${r.logged[k] || 0})`, (r.logged[k] || 0) > 0);

  // 2. Colour per kind = its token; all different; the legend.
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme });
    const c = await p.evaluate(async (KINDS) => {
      const { playground } = await import('./js/app.js');
      const R = playground.renderer;
      R.refreshColors();
      const cs = getComputedStyle(document.documentElement);
      const token = { reactive: '--ant-scout', backward: '--ant-back', proactive: '--ant-pro', repair: '--ant-fix', linkfail: '--ant-fail', hello: '--ant-hello', data: '--ant-work' };
      return KINDS.map((k) => [k, R.colors[k], cs.getPropertyValue(token[k]).trim()]);
    }, KINDS);
    check(`${scheme}: every kind is drawn in its token's colour`, c.every(([, drawn, token]) => drawn && drawn === token), JSON.stringify(c));
    check(`${scheme}: the seven kinds have seven colours`, new Set(c.map(([, drawn]) => drawn)).size === KINDS.length, JSON.stringify(c));
  }
  const legend = await p.evaluate(() => Array.from(document.querySelectorAll('#legend li'), (li) => ({
    text: li.textContent.trim(), swatch: !!li.querySelector('canvas'), href: li.querySelector('a')?.getAttribute('href') || null })));
  check(`the legend has ${legend.length} entries, each with a swatch and a name`, legend.length === 10 && legend.every((l) => l.swatch && l.text));
  const typed = legend.filter((l) => /\bant\b/.test(l.text));
  check(`the ${typed.length} ant types link to docs/ant-types/`, typed.length === 6 && typed.every((l) => /^docs\/ant-types\/#[a-z0-9-]+$/.test(l.href || '')), JSON.stringify(typed));
  check('manet: no page errors', errors.length === 0, errors.join(' | '));
  await p.close();
}

// 3. The sprite cap on the largest built-in world.
{
  const [p, errors] = await open('#satellite?seed=1');
  const r = await p.evaluate(async () => {
    const { playground } = await import('./js/app.js');
    const R = playground.renderer;
    playground.setSpeed(20);
    let maxSprites = 0, maxOverflow = 0, frames = 0;
    const t0 = playground.world.now();
    while (playground.world.now() < t0 + 40) {
      await new Promise((done) => requestAnimationFrame(done));
      const s = R.stats;
      maxSprites = Math.max(maxSprites, s.sprites); maxOverflow = Math.max(maxOverflow, s.overflow); frames++;
    }
    return { nodes: playground.world.nodeCount(), cap: R.stats.cap, maxSprites, maxOverflow, frames };
  });
  check(`satellite (${r.nodes} nodes) at 20x: at most ${r.cap} sprites in any of ${r.frames} frames (most: ${r.maxSprites})`, r.maxSprites <= r.cap && r.maxSprites > 0);
  check(`satellite: the overflow is shown as density (up to ${r.maxOverflow} ants beyond the cap in one frame)`, r.maxOverflow > 0);
  const c = await interval(p, 4, 4);
  check(`satellite, t=${c.from.toFixed(1)}..${c.to.toFixed(1)} s: asked to draw = logged with the cap in force (${JSON.stringify(c.logged)})`,
    same(c.logged, c.asked), `logged ${JSON.stringify(c.logged)} drawn ${JSON.stringify(c.asked)}`);
  check('satellite: no page errors', errors.length === 0, errors.join(' | '));
  await p.close();
}

// 3b. A trail the bench weakens fades: the same world and seed, every pheromone lowered by a
//     longer hop time, and the painted trail of every link that got weaker is fainter. A trail
//     already at the faintest of drawTrails' six steps stays there, so weak trails still show.
{
  const [p, errors] = await open('#line?seed=1');
  const trail = (value) => p.evaluate(async (value) => {
    const { playground } = await import('./js/app.js');
    const frames = (n) => new Promise((done) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : done()); step(); });
    const R = playground.renderer;
    if (value !== null) await playground.bench.set('hopTimeSec', value);
    playground.setSpeed(20);
    while (playground.world.now() < 30) await frames(1);
    playground.setSpeed(0);
    await new Promise((done) => setTimeout(done, 300));  // the table is read again every 200 ms
    await frames(2);
    const pos = playground.world.positions(), { canvas, edges } = R.trailLayer;
    const g = canvas.getContext('2d'), out = {};
    for (const e of edges) {
      if (!(e.value > 0)) continue;
      const [a, b] = R.trailEnds(pos, e.from, e.to);
      const x = Math.round((a[0] + b[0]) / 2 * R.dpr), y = Math.round((a[1] + b[1]) / 2 * R.dpr);
      const px = g.getImageData(x - 12, y - 12, 25, 25).data;
      let ink = 0;
      for (let i = 3; i < px.length; i += 4) ink += px[i];
      out[`${e.from}-${e.to}`] = { value: Math.max(e.value, out[`${e.from}-${e.to}`]?.value || 0), ink, faintest: Math.pow(e.value / R.phPeak, 0.6) * 6 <= 1 };
    }
    return out;
  }, value);
  const before = await trail(null), after = await trail(0.01);
  const weaker = Object.keys(before).filter((k) => !before[k].faintest && after[k] && after[k].value < 0.7 * before[k].value);
  const bright = weaker.filter((k) => !(after[k].ink < 0.9 * before[k].ink));
  check(`line: a longer hop time weakens ${weaker.length} links' pheromone, and each one's trail fades`, weaker.length >= 3 && !bright.length,
    bright.map((k) => `${k}: pheromone ${before[k].value.toFixed(0)} -> ${after[k].value.toFixed(0)}, ink ${before[k].ink} -> ${after[k].ink}`).join('; ') || JSON.stringify([before, after]));
  check('line: no page errors', errors.length === 0, errors.join(' | '));
  await p.close();
}

// 4. Reduced motion: a still frame, the same ants.
{
  const [p, errors] = await open('#manet?seed=1', { reducedMotion: 'reduce' });
  const r = await interval(p, 8, 2);
  check('reduced motion: the renderer is still', r.still === true);
  check(`reduced motion: asked to draw = logged, by kind (${JSON.stringify(r.logged)})`, same(r.logged, r.asked) && (r.logged.data || 0) > 0,
    `logged ${JSON.stringify(r.logged)} drawn ${JSON.stringify(r.asked)}`);
  // Lanes: a returning ant is drawn on the other side of its link from a
  // forward one, whichever way each travels (here, standing at midpoint).
  const lanes = await p.evaluate(async () => {
    const R = (await import('./js/app.js')).playground.renderer;
    const pos = [100, 100, 0, 0, 400, 250, 0, 0];
    const [a, b] = R.trailEnds(pos, 0, 1);
    const side = (from, to, kind) => { const q = R.flightAt(pos, { from, to, kind, progress: 0.5 });
      return Math.sign((b[0] - a[0]) * (q.y - (a[1] + b[1]) / 2) - (b[1] - a[1]) * (q.x - (a[0] + b[0]) / 2)); };
    return { fwd: [side(0, 1, 'reactive'), side(1, 0, 'reactive')], bwd: [side(1, 0, 'backward'), side(0, 1, 'backward')], data: side(0, 1, 'data') };
  });
  check(`reduced motion: forward and backward ants keep opposite sides of a link (${JSON.stringify(lanes)})`,
    lanes.fwd[0] !== 0 && lanes.fwd[0] === lanes.fwd[1] && lanes.bwd[0] === -lanes.fwd[0] && lanes.bwd[1] === lanes.bwd[0] && lanes.data === 0);
  check('reduced motion: no page errors', errors.length === 0, errors.join(' | '));
  await p.close();
}

await checkDevices(browser, base, check);
await checkScenery(browser, base, check);

await browser.close();
server.close();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nants: the map draws what the core reports');
