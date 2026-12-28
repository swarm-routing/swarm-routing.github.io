// The map draws every device class of the campaign as itself (#97). In headless
// Chromium, day and night, for each class of engine.js DEVICES:
//   1. the renderer has a drawing and an aerial height for it, and nothing else;
//   2. its outline differs from every other class's: colour is never what tells
//      two devices apart;
//   3. switched off it looks different from when it is up;
//   4. the drawing reaches the point its links attach to;
//   5. a campaign level hands the map its devices' classes, placed ones included.
//
// Usage: node web/test/devices.test.mjs <assembled-site-root>
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's pre-installed one)
// Needs: playwright-core resolvable from the working directory (as smoke.mjs).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { blockTags } from './no-tags.mjs';

if (!process.argv[2]) { console.error('usage: devices.test.mjs <site-root>'); process.exit(2); }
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

// Two outlines this many CSS pixels apart are two different things on the map;
// the drawings cover 150 to 700 of them.
const MIN_OUTLINE = 60;

for (const scheme of ['light', 'dark']) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base);
  await p.waitForFunction(async () => !!(await import('./js/app.js')).playground.world);
  const r = await p.evaluate(async () => {
    const { IsoRenderer, DEVICE_LIFT } = await import('./js/iso.js');
    const { DEVICES } = await import('./js/campaign/engine.js');
    const SIZE = 120, GX = 60, GY = 84;
    const canvas = document.createElement('canvas');
    const R = new IsoRenderer(canvas);
    // Without shadowAt: the ellipse on the ground says nothing about the device.
    R.shadowAt = () => {};
    const air = new Set(['drone', 'satellite', 'haps', 'station', 'dish', 'radio']);
    const shot = (cls, up) => {
      R.setWorld({ areaX: 100, areaY: 100, areaZ: 0, channel: 0, range: 0, zones: [], sprites: [cls] });
      canvas.width = canvas.height = SIZE; // setWorld fitted it to a page it is not on
      R.zoom = 1; R.c = 1; R.ox = GX; R.oy = GY;
      R.project = (x, y, z = 0) => [GX + (x - y) / Math.SQRT2, GY + (x + y) / Math.SQRT2 / 2 - z];
      R.ctx.setTransform(1, 0, 0, 1, 0, 0);
      R.ctx.clearRect(0, 0, SIZE, SIZE);
      const pos = new Float64Array([0, 0, 0, up ? 1 : 0]);
      const [bx, by] = R.project(0, 0), [ax, ay] = R.antenna(pos, 0);
      R.device(cls, { pos, i: 0, bx, by, ax, ay, up, zs: R.spriteScale() });
      const px = R.ctx.getImageData(0, 0, SIZE, SIZE).data;
      let top = SIZE, edge = 0;
      for (let q = 0; q < SIZE * SIZE; q++) if (px[4 * q + 3] > 96) {
        const x = q % SIZE, y = Math.floor(q / SIZE);
        top = Math.min(top, y);
        if (!x || !y || x === SIZE - 1 || y === SIZE - 1) edge++;
      }
      return { px, top, edge, ay };
    };
    const names = Object.keys(DEVICES), out = { names, lifts: Object.keys(DEVICE_LIFT), missing: [], sizes: {}, close: [], off: [], reach: [], cut: [] };
    const up = {};
    for (const n of names) {
      try { up[n] = shot(n, true); } catch (e) { out.missing.push(`${n}: ${e.message}`); continue; }
      const down = shot(n, false).px;
      let area = 0, changed = 0;
      for (let q = 0; q < SIZE * SIZE; q++) {
        if (up[n].px[4 * q + 3] > 96) area++;
        if ([0, 1, 2, 3].some((k) => Math.abs(up[n].px[4 * q + k] - down[4 * q + k]) > 24)) changed++;
      }
      out.sizes[n] = area;
      if (area < 50) out.missing.push(`${n}: ${area} pixels drawn`);
      if (changed < area / 4) out.off.push(`${n} (${changed} of ${area})`);
      if (!air.has(n) && Math.abs(up[n].top - up[n].ay) > 4) out.reach.push(`${n}: top ${up[n].top}, links at ${up[n].ay}`);
      if (up[n].edge) out.cut.push(n);
    }
    const drawn = Object.keys(up);
    let least = Infinity;
    drawn.forEach((a, i) => drawn.slice(i + 1).forEach((b) => {
      let d = 0;
      for (let q = 3; q < SIZE * SIZE * 4; q += 4) if ((up[a].px[q] > 96) !== (up[b].px[q] > 96)) d++;
      if (d < least) { least = d; out.nearest = `${a} and ${b}: ${d}`; }
      out.close.push([a, b, d]);
    }));
    return out;
  });
  const close = r.close.filter(([, , d]) => d < MIN_OUTLINE).map((x) => x.join(' '));
  check(`${scheme}: each of the ${r.names.length} device classes has a drawing`, !r.missing.length && r.names.length > 20, r.missing.join('; '));
  check(`${scheme}: the aerial heights name the same classes`, [...r.lifts].sort().join() === [...r.names].sort().join(), `${r.lifts} against ${r.names}`);
  check(`${scheme}: no two share an outline (nearest: ${r.nearest} px)`, !close.length, close.join('; '));
  check(`${scheme}: a device that is off looks off`, !r.off.length, r.off.join('; '));
  check(`${scheme}: links attach to the top of a device on the ground`, !r.reach.length, r.reach.join('; '));
  check(`${scheme}: every drawing fits its box`, !r.cut.length, r.cut.join('; '));
  if (errors.length) check(`${scheme}: page errors`, false, errors.join(' | '));
  await p.close();
}

// 5. Level 6.1: the devices of the level, then the masts the player sets down.
{
  const p = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await p.goto(base + '#level=6.1');
  const start = p.locator('#campaign button', { hasText: 'Plan' });
  await start.waitFor({ timeout: 15000 });
  await start.click();
  const classes = () => p.evaluate(async () => (await import('./js/app.js')).playground.renderer.meta.sprites || []);
  await p.waitForFunction(async () => ((await import('./js/app.js')).playground.renderer.meta?.sprites || []).length > 0);
  const before = await classes();
  await p.locator('.dock-btn').first().click();
  await p.locator('#map').focus();
  await p.keyboard.press('Enter');
  const after = await classes();
  check('level 6.1 draws a command post and rescuers', before.includes('post') && before.includes('rescuer'), before.join());
  check('a mast the player sets down is drawn as one', after.length === before.length + 1 && after.at(-1) === 'mast', after.join());
  await p.close();
}

await browser.close();
server.close();
console.log(failed ? `devices.test.mjs: ${failed} failed` : 'devices.test.mjs: ok');
process.exit(failed ? 1 : 0);
