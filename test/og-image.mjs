// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
// Draws the site's two committed images from a built hub (#29), in headless
// Chromium, so neither is drawn by hand:
//   site/hub/og.png       1200x630, the link-preview image (og:image): the hub's
//                         own title and eyebrow beside its own colony map,
//                         without the statuses (they follow the issues, #104)
//   site/hub/icon-32.png  32x32, the favicon for browsers that take no SVG
//                         (tools/render_hub.py wraps it as /favicon.ico too),
//                         from the built /arena/icon.svg
// Both follow the day tokens. Run it again when the map, the logo or the
// tokens change, then rebuild; the build only copies the two files.
//
// Usage (playwright-core resolves from the working directory, as for the smokes):
//   SKIP_ANTHOCNET=1 tools/build-site.sh build/hub
//   node <repo>/test/og-image.mjs <repo>/build/hub <repo>/site/hub
// Env: CHROMIUM=<path> a Chromium to use instead of playwright-core's own.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { blockTags } from '../site/anthocnet/test/no-tags.mjs';

const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');

const [site, out] = process.argv.slice(2).map((p) => p && path.resolve(p));
if (!site || !out || !fs.existsSync(path.join(site, 'index.html'))) {
  console.error('usage: og-image.mjs <built-site> <out-dir>   (the built site has index.html)');
  process.exit(2);
}
const W = 1200, H = 630;
const browser = blockTags(await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}));  // no Google Tag Manager request leaves the smoke (#494)
try {
  const page = await browser.newPage({ colorScheme: 'light', viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(path.join(site, 'index.html')).href, { waitUntil: 'load' });
  // The page's own pieces, laid out for the frame: nothing here is new text or a new colour.
  await page.evaluate(({ W, H }) => {
    const pick = (sel) => { const e = document.querySelector(sel); if (!e) throw new Error(`the hub has no ${sel}`); return e; };
    const map = pick('svg.colony-wide').cloneNode(true);
    const eyebrow = pick('.hero .eyebrow').cloneNode(true);
    const title = pick('.hero h1').cloneNode(true);
    const logo = pick('.ahn-logo').cloneNode(true);
    // A committed image must not carry what the issues say (#104): a status in
    // it would be stale the day an epic moves. The places and their names stay.
    // A trail is "live" and carries three ants, not one, once both its ends
    // are past planned: that is a status too, so every trail is drawn plain
    // and the ants (arena.js adds them) are left out.
    for (const e of map.querySelectorAll('.padlock, .scaffold')) e.remove();
    for (const e of map.querySelectorAll('.ants')) e.replaceChildren();
    for (const e of map.querySelectorAll('[class]')) for (const c of [...e.classList]) if (c.startsWith('st-') || c === 'trail-live') e.classList.remove(c);
    for (const e of map.querySelectorAll('.tag-status')) e.remove();
    for (const e of map.querySelectorAll('.tag rect')) e.setAttribute('height', '38');  // the name and the place alone
    const [, , vw, vh] = map.getAttribute('viewBox').split(/\s+/).map(Number);
    const mapW = Math.round((H * vw) / vh);
    document.body.replaceChildren();
    Object.assign(document.body.style, { margin: 0, width: `${W}px`, height: `${H}px`, overflow: 'hidden', display: 'flex', alignItems: 'center', background: 'var(--bg)' });
    const text = document.createElement('div');
    Object.assign(text.style, { width: `${W - mapW}px`, boxSizing: 'border-box', padding: '0 24px 0 48px' });
    Object.assign(logo.style, { width: '72px', height: '72px', display: 'block', marginBottom: '20px' });
    Object.assign(title.style, { fontSize: '58px', lineHeight: 1.05, margin: '0 0 16px' });
    Object.assign(eyebrow.style, { fontSize: '22px', margin: 0 });
    text.append(logo, title, eyebrow);
    Object.assign(map.style, { width: `${mapW}px`, height: `${H}px`, borderRadius: 0, boxShadow: 'none', flex: 'none' });
    document.body.append(text, map);
  }, { W, H });
  await page.screenshot({ path: path.join(out, 'og.png'), clip: { x: 0, y: 0, width: W, height: H } });
  await page.close();

  const icon = await browser.newPage({ viewport: { width: 32, height: 32 }, deviceScaleFactor: 1 });
  const svg = fs.readFileSync(path.join(site, 'arena', 'icon.svg'), 'utf8');
  await icon.setContent(`<body style="margin:0">${svg.replace('<svg ', '<svg width="32" height="32" style="display:block" ')}</body>`);
  await icon.screenshot({ path: path.join(out, 'icon-32.png'), clip: { x: 0, y: 0, width: 32, height: 32 }, omitBackground: true });
  await icon.close();
  for (const name of ['og.png', 'icon-32.png']) console.log(`${path.join(out, name)}: ${fs.statSync(path.join(out, name)).size} bytes`);
} finally {
  await browser.close();
}
