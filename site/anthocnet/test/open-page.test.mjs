// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// open-page.mjs against a small page built like the game's: a button its
// module shows. One 503 for a module it imports hides the button for good and
// raises no page error (#493): the page is opened again, and only then.
//
// Usage: node web/test/open-page.test.mjs
// Env:   CHROMIUM=/path/to/chrome (default: Playwright's own)
// Needs: playwright-core resolvable from the working directory.
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openPage, until } from './open-page.mjs';

const { chromium } = createRequire(path.join(process.cwd(), 'noop.js'))('playwright-core');
const files = {
  '/': ['text/html', '<!DOCTYPE html><button id="go" hidden>Play</button><script type="module" src="app.js"></script>'],
  '/app.js': ['text/javascript', 'import { show } from "./dep.js"; show();'],
  '/dep.js': ['text/javascript', 'export const show = () => { document.getElementById("go").hidden = false; };'],
  '/broken': ['text/html', '<!DOCTYPE html><button id="go" hidden>Play</button>'],
  '/slow': ['text/html', '<!DOCTYPE html><button id="go">Play</button><img src="never.png" alt="">'],
  '/missing': ['text/html', '<!DOCTYPE html><button id="go" hidden>Play</button><script type="module" src="gone.js"></script>'],
};
let bad = 0;  // how many more requests for dep.js get a 503
const server = http.createServer((req, res) => {
  const f = files[req.url];
  if (req.url === '/dep.js' && bad > 0) { bad--; res.writeHead(503); res.end(); return; }
  if (req.url === '/never.png') return;  // never answered: the page's load event does not come
  if (!f) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': f[0], 'cache-control': 'no-store' });
  res.end(f[1]);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
let failed = 0;
async function check(name, url, faulty, expect) {
  bad = faulty;
  const p = await browser.newPage();
  p.setDefaultNavigationTimeout(1500);
  const errors = [], logged = [];
  let opened = 0;
  p.on('pageerror', (e) => errors.push(e.message));
  const r = await openPage(p, base + url, '#go', { attempts: 3, pause: 0, timeout: 1500, before: () => { opened++; }, log: (m) => logged.push(m) });
  const got = { ready: r.ready, opened, faults: r.faults.length, logged: logged.length, errors: errors.length, navigation: /Timeout/.test(r.error || '') };
  expect = { navigation: false, ...expect };
  const ok = Object.keys(got).every((k) => got[k] === expect[k]);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(got)}, expected ${JSON.stringify(expect)}`}`);
  await p.close();
}
await check('a page that comes up is opened once', '/', 0, { ready: true, opened: 1, faults: 0, logged: 0, errors: 0 });
await check('one 503 for a module: hidden, no page error; opened again, it comes up', '/', 1, { ready: true, opened: 2, faults: 0, logged: 1, errors: 0 });
await check('a 503 every time: fails after three attempts, naming the fault', '/', 99, { ready: false, opened: 3, faults: 1, logged: 2, errors: 0 });
await check('a page that never shows the button, no fault: fails at once', '/broken', 0, { ready: false, opened: 1, faults: 0, logged: 0, errors: 0 });
await check('a missing module (404) is the site\'s own failure: fails at once', '/missing', 0, { ready: false, opened: 1, faults: 0, logged: 0, errors: 0 });
await check('a page that never finishes loading fails, though its button shows, and the cause is named', '/slow', 0, { ready: false, opened: 1, faults: 0, logged: 0, errors: 0, navigation: true });
{
  // until() waits for what an async function returns; waitForFunction would stop at its promise.
  const p = await browser.newPage();
  await p.evaluate(() => { setTimeout(() => { globalThis.ready = true; }, 300); });
  await until(p, async () => !!globalThis.ready);
  const waited = await p.evaluate(() => globalThis.ready === true);
  const gives = async (ready) => {
    const t0 = Date.now();
    const why = await until(p, ready, { timeout: 200 }).then(() => '', (e) => e.message);
    return /not true after 200 ms/.test(why) && Date.now() - t0 >= 190 && Date.now() - t0 < 2000;
  };
  // An answer that is always no, then one that never comes.
  const gaveUp = await gives(async () => false) && await gives(() => new Promise(() => {}));
  if (!waited || !gaveUp) failed++;
  console.log(`${waited && gaveUp ? 'ok  ' : 'FAIL'} until waits for an async condition, and gives up at its timeout`);
  await p.close();
}
await browser.close();
server.close();
console.log(failed ? `open-page: FAIL (${failed})` : 'open-page: PASS');
process.exit(failed ? 1 : 0);
