// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The map draws every device class of the campaign as itself (#97). In headless
// Chromium, day and night, for each class of engine.js DEVICES:
//   1. the renderer has a drawing and an aerial height for it, and nothing else;
//   2. its outline differs from every other class's: colour is never what tells
//      two devices apart;
//   3. switched off it looks different from when it is up;
//   4. the drawing reaches the point its links attach to;
//   5. a campaign level hands the map its devices' classes, placed ones included.
//
// Run by ants.test.mjs, in its browser and on its server.
import { until } from './open-page.mjs';

// Two outlines this many CSS pixels apart are two different things on the map;
// the drawings cover 150 to 700 of them.
const MIN_OUTLINE = 60;

/** @param browser a Chromium; @param base the served game's address; @param check (name, ok, detail) records one result */
export async function checkDevices(browser, base, check) {
  for (const scheme of ['light', 'dark']) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 }, colorScheme: scheme });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base);
    await until(p, async () => !!(await import('./js/app.js')).playground.world);
    const r = await p.evaluate(async () => {
      const { IsoRenderer, DEVICE_LIFT } = await import('./js/iso.js');
      const { DEVICES } = await import('./js/campaign/engine.js');
      const SIZE = 120, GX = 60, GY = 84;
      const canvas = document.createElement('canvas');
      const R = new IsoRenderer(canvas);
      // Without shadowAt: the ellipse on the ground says nothing about the device.
      R.shadowAt = () => {};
      const air = new Set(['drone', 'satellite', 'haps', 'station', 'dish', 'radio']);
      const shot = (cls, up, step = null) => {
        R.setWorld({ areaX: 100, areaY: 100, areaZ: 0, channel: 0, range: 0, zones: [], sprites: [cls] });
        canvas.width = canvas.height = SIZE; // setWorld fitted it to a page it is not on
        R.zoom = 1; R.c = 1; R.ox = GX; R.oy = GY;
        R.project = (x, y, z = 0) => [GX + (x - y) / Math.SQRT2, GY + (x + y) / Math.SQRT2 / 2 - z];
        R.ctx.setTransform(1, 0, 0, 1, 0, 0);
        R.ctx.clearRect(0, 0, SIZE, SIZE);
        if (step !== null) { R.motion = [{ dx: 1, dy: 0, speed: 1 }]; R.t = step; }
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
        let area = 0, changed = 0, offArea = 0, lit = 0;
        for (let q = 0; q < SIZE * SIZE; q++) {
          if (up[n].px[4 * q + 3] > 96) area++;
          if ([0, 1, 2, 3].some((k) => Math.abs(up[n].px[4 * q + k] - down[4 * q + k]) > 24)) changed++;
          // Off is grey and dark: neither a strong colour nor a bright casing or screen
          // (a quarter may be: the phone keeps its light rim).
          if (down[4 * q + 3] > 96) {
            const rgb = [0, 1, 2].map((k) => down[4 * q + k]), hi = Math.max(...rgb);
            offArea++;
            if (hi - Math.min(...rgb) > 40 || hi > 190) lit++;
          }
        }
        out.sizes[n] = area;
        if (area < 50) out.missing.push(`${n}: ${area} pixels drawn`);
        if (offArea < area / 2) out.off.push(`${n} (only ${offArea} pixels drawn of ${area})`);
        if (lit > offArea / 4) out.off.push(`${n} (${lit} of ${offArea} pixels still lit)`);
        if (changed < area / 4) out.off.push(`${n} (${changed} of ${area})`);
        if (!air.has(n) && Math.abs(up[n].top - up[n].ay) > 4) out.reach.push(`${n}: top ${up[n].top}, links at ${up[n].ay}`);
        if (up[n].edge) out.cut.push(n);
      }
      // A carried radio's topmost pixels are its aerial's tip: over the ground point, at the
      // links' height, for any phase of the walk.
      out.tips = [];
      for (const n of ['ranger', 'rescuer', 'nbradio']) for (const t of [null, 0, 110, 220, 330]) {
        const { px, top, ay } = shot(n, true, t);
        const xs = [];
        for (let x = 0; x < SIZE; x++) if (px[4 * (top * SIZE + x) + 3] > 96) xs.push(x + 0.5);
        const x = xs.reduce((a, b) => a + b, 0) / xs.length;
        if (Math.abs(x - GX) > 1.5 || Math.abs(top - ay) > 2.5) out.tips.push(`${n} at step ${t}: tip ${x},${top}, links ${GX},${ay}`);
      }
      R.setWorld({ areaX: 100, areaY: 100, areaZ: 0, channel: 0, range: 0, zones: [], sprite: 'phone', sprites: ['tower'] });
      out.unknown = R.deviceClass(0);
      // The cross over a device that is off: the pixels it adds in the critical colour.
      const red = (on) => {
        R.ctx.clearRect(0, 0, SIZE, SIZE);
        R.drawNode(new Float64Array([0, 0, 0, on ? 1 : 0]), 0, {});
        const { data } = R.ctx.getImageData(GX - 5, GY - 11, 10, 10);
        R.ctx.fillStyle = R.colors.critical;
        R.ctx.fillRect(0, 0, 1, 1);
        const want = R.ctx.getImageData(0, 0, 1, 1).data;
        let n = 0;
        for (let q = 0; q < data.length; q += 4) if ([0, 1, 2].every((k) => Math.abs(data[q + k] - want[k]) < 24)) n++;
        return n;
      };
      canvas.width = canvas.height = SIZE;
      out.cross = [red(false), red(true)];
      // The view turned so that the heading of a vehicle that has not moved yet, (1, 0),
      // points away: parked, the van looks as it does driving that way.
      const depth = R.depth;
      R.depth = (x, y) => -(x + y);
      const parked = shot('vehicle', true).px, driving = shot('vehicle', true, 0).px;
      out.parked = parked.every((v, q) => v === driving[q]);
      R.depth = depth;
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
    const unmatched = [...r.names.filter((n) => !r.lifts.includes(n)), ...r.lifts.filter((n) => !r.names.includes(n))];
    check(`${scheme}: the aerial heights name the same classes`, !unmatched.length, `only on one side: ${unmatched}`);
    check(`${scheme}: no two share an outline (nearest: ${r.nearest} px)`, !close.length, close.join('; '));
    check(`${scheme}: a device that is off is grey and dark`, !r.off.length, r.off.join('; '));
    check(`${scheme}: a device that is off has the red cross, one that is on has none`, r.cross[0] >= 12 && !r.cross[1], `${r.cross} red pixels`);
    check(`${scheme}: links attach to the top of a device on the ground`, !r.reach.length, r.reach.join('; '));
    check(`${scheme}: every drawing fits its box`, !r.cut.length, r.cut.join('; '));
    check(`${scheme}: a radio's aerial ends where its links attach, standing or walking`, !r.tips.length, r.tips.join('; '));
    check(`${scheme}: a name with no drawing gets the world's default`, r.unknown === 'phone', r.unknown);
    check(`${scheme}: a parked relay vehicle is drawn in the same order as a driving one`, r.parked);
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
    await until(p, async () => ((await import('./js/app.js')).playground.renderer.meta?.sprites || []).length > 0);
    const before = await classes();
    await p.locator('.dock-btn').first().click();
    await p.locator('#map').focus();
    await p.keyboard.press('Enter');
    const after = await classes();
    check('level 6.1 draws a command post and rescuers', before.includes('post') && before.includes('rescuer'), before.join());
    check('a mast the player sets down is drawn as one', after.length === before.length + 1 && after.at(-1) === 'mast', after.join());
    // A browser that lost the connection during a deploy can pair this renderer with the level
    // files its service worker kept from the release before, which name the drawings 'tower',
    // 'phone', ...: the map must go on, with the default for a name it does not know.
    const drawn = await p.evaluate(async () => {
      const { playground } = await import('./js/app.js');
      const R = playground.renderer, draw = R.draw.bind(R);
      let n = 0;
      R.draw = (frame) => { draw(frame); n++; };
      R.meta.sprites = R.meta.sprites.map((_, i) => ['tower', 'constructor', null, 'phone'][i % 4]);
      await new Promise((done) => setTimeout(done, 500));
      return n;
    });
    check('the map goes on with level files of an older release', drawn > 1, `${drawn} frames`);
    await p.close();
  }
}
