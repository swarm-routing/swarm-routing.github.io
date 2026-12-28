// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The ground of every chapter has its own look (#97): town, roofs, streets,
// canopy, orbit, and the plain field of the others. In headless Chromium, day
// and night:
//   1. a playground world and a campaign level show the ground they should;
//   2. any two grounds differ, and each is the same on every draw (placed by
//      hash2, never by Math.random); a flight world without a zone is a forest;
//   3. a link's line and the pale home gateway stand out from the roofs.
//
// Run by ants.test.mjs, in its browser and on its server.
import { until } from './open-page.mjs';

const WORLDS = { line: 'town', manet: 'town', town: 'town', mesh: 'roofs', vanet: 'streets', fanet: 'canopy', satellite: 'orbit' };
const LEVELS = { 1.1: 'town', 2.1: 'roofs', 3.1: 'streets', 4.1: 'canopy', 4.3: 'canopy', 5.1: 'orbit', 6.1: 'field', 7.1: 'field', 8.1: 'orbit' };
// Two grounds differ in at least this share of the map's pixels, sky included. The
// closest pair is the town and the plain field (2.8 %): paths and houses are thin.
const MIN_SHARE = 0.02;

/** @param browser a Chromium; @param base the served game's address; @param check (name, ok, detail) records one result */
export async function checkScenery(browser, base, check) {
  for (const scheme of ['light', 'dark']) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base);
    await until(p, async () => !!(await import('./js/app.js')).playground.world);
    const r = await p.evaluate(async () => {
      const { IsoRenderer } = await import('./js/iso.js');
      const W = 480, H = 320, host = document.createElement('div');
      host.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px`;
      const canvas = host.appendChild(document.createElement('canvas'));
      canvas.style.cssText = 'width:100%;height:100%';
      document.body.append(host);
      const flat = { areaX: 800, areaY: 800, areaZ: 0, channel: 0, range: 100, zones: [], sprite: 'phone' };
      const metas = {
        town: flat, field: { ...flat, scene: 'field' }, roofs: { ...flat, scene: 'roofs' },
        streets: { ...flat, channel: 1, blocksX: 4, blocksY: 4, streetWidth: 20 },
        canopy: { ...flat, zones: [0.5, 4, 200, 0, 600, 0, 600, 800, 200, 800] },
        orbit: { ...flat, areaX: 2.2e7, areaY: 2.2e7, channel: 2 },
      };
      const shot = (meta, dress) => {
        const R = new IsoRenderer(canvas);
        R.setWorld(meta);
        if (dress) Object.defineProperty(R, 'scene', { value: dress });
        R.drawGround();
        return { scene: R.scene, px: R.ctx.getImageData(0, 0, canvas.width, canvas.height).data };
      };
      const names = Object.keys(metas), out = { wrong: [], close: [], unstable: [] }, pics = {};
      const share = (a, b) => {
        let d = 0;
        for (let q = 0; q < a.length; q += 4) if (Math.abs(a[q] - b[q]) + Math.abs(a[q + 1] - b[q + 1]) + Math.abs(a[q + 2] - b[q + 2]) > 24) d++;
        return 4 * d / a.length;
      };
      for (const n of names) {
        const s = pics[n] = shot(metas[n]);
        if (s.scene !== n) out.wrong.push(`${n}: ${s.scene}`);
        if (share(s.px, shot(metas[n]).px)) out.unstable.push(n);
      }
      const pairs = [];
      names.forEach((a, i) => names.slice(i + 1).forEach((b) => pairs.push([`${a}/${b}`, share(pics[a].px, pics[b].px)])));
      // A flight world without a canopy zone (the drones' playground, level 4.3) is a
      // forest too: against the same world on the plain field, so the sky counts for nothing.
      const flight = { ...flat, areaZ: 120 };
      out.forest = share(shot(flight).px, shot(flight, 'field').px);
      // The roof a device stands on, as roofs() mixes it.
      const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
      const rgb = (v) => [1, 3, 5].map((k) => Number.parseInt(v.slice(k, k + 2), 16));
      const lum = (v) => { const [x, y, z] = v.map((q) => (q /= 255) <= 0.03928 ? q / 12.92 : ((q + 0.055) / 1.055) ** 2.4); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
      const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      const mix = (a, b, k) => a.map((q, i) => q + (b[i] - q) * k);
      const roof = mix(rgb(css('--slab-right')), rgb(css('--bldg-top')), 0.4);
      out.roofSeen = pics.roofs.px.reduce((n, _, q, d) => n + (q % 4 === 0 && roof.every((v, i) => Math.abs(v - d[q + i]) < 3) ? 1 : 0), 0) * 4 / pics.roofs.px.length;
      // A radio link as iso.js strokes it: --beam, see-through.
      const link = (ground) => contrast(mix(ground, rgb(css('--beam')), matchMedia('(prefers-color-scheme: dark)').matches ? 0.45 : 0.55), ground);
      out.line = link(roof); out.onGrass = link(rgb(css('--grass-a')));
      out.top = contrast(rgb(css('--bldg-top')), roof);
      out.pairs = pairs;
      host.remove();
      return out;
    });
    const shown = {};
    const places = [...Object.entries(WORLDS).map(([k, v]) => [k, v, false]), ...Object.entries(LEVELS).map(([k, v]) => [k, v, true])];
    for (const [id, want, level] of places) {
      await p.goto(`${base}?ground=${id}#${level ? 'level=' : ''}${id}`);  // the query makes it a new page load
      if (level) await p.locator('#campaign button', { hasText: 'Plan' }).click();
      // The map paints its ground on every frame: note what it paints, once the asked world is up.
      await p.evaluate(async () => {
        const { IsoRenderer } = await import('./js/iso.js');
        const paint = IsoRenderer.prototype.drawGround;
        IsoRenderer.prototype.drawGround = function () { window.groundShown = this.scene; return paint.call(this); };
      });
      await until(p, level
        ? async () => !!(await import('./js/app.js')).playground.custom && !!window.groundShown
        : async () => !!(await import('./js/app.js')).playground.world && !!window.groundShown).catch((e) => errors.push(`${id}: ${e.message}`));
      const got = await p.evaluate(async () => ({ scene: window.groundShown, world: (await import('./js/app.js')).playground.worldId }));
      if (got.scene !== want || (!level && got.world !== id)) shown[id] = got;
    }
    const near = r.pairs.filter(([, d]) => d < MIN_SHARE);
    check(`${scheme}: every world and chapter shows its own ground`, !Object.keys(shown).length && !r.wrong.length, JSON.stringify({ shown, wrong: r.wrong }));
    check(`${scheme}: any two grounds differ`, !near.length, near.map(([n, d]) => `${n} ${(100 * d).toFixed(1)} %`).join(', '));
    check(`${scheme}: a flight world without a canopy zone is a forest`, r.forest >= MIN_SHARE, `${(100 * r.forest).toFixed(1)} % differs`);
    check(`${scheme}: a ground is the same on every draw`, !r.unstable.length, r.unstable.join(', '));
    check(`${scheme}: a link and a pale device stand out from the roofs`, r.roofSeen > 0.05 && r.line >= 0.85 * r.onGrass && r.top >= 1.2,
      `roof seen ${r.roofSeen.toFixed(3)}, link ${r.line.toFixed(2)}:1 (on grass ${r.onGrass.toFixed(2)}:1), device ${r.top.toFixed(2)}:1`);
    check(`${scheme}: no script error`, !errors.length, errors.join('; '));
    await p.close();
  }
}
