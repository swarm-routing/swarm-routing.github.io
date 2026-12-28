// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Opens a page of the live site for a smoke (#493). GitHub Pages' CDN now and
// then answers one file with a 503. When that file is one of the game's
// modules, the browser drops the whole module graph without a page error: the
// start card stays hidden and a wait for it only times out. So this records
// each server fault (a 5xx, or a request that failed on the network) of the
// page's own origin, and opens the page again only when it saw one, logging
// it. A page that does not come up with no such fault is the site's own
// failure: it is never retried.

/** Open `url` and wait until `ready` (a selector) is visible.
 *  @param {object} o attempts: how often to open it in all; pause: ms between two; timeout: ms to wait for `ready`;
 *                    before: called before each attempt (reset what the caller records); log: where a fault is reported
 *  @returns {{ready: boolean, faults: string[], error: string|null, response: object|null}} of the last attempt;
 *            error: why the navigation itself failed (a timeout), and then the page is not ready */
export async function openPage(p, url, ready, { attempts = 1, pause = 20000, timeout = 15000, before = () => {}, log = console.log } = {}) {
  const { origin } = new URL(url);
  let faults = [];
  const own = (u) => u.startsWith(origin + '/');
  const onResponse = (r) => { if (r.status() >= 500 && own(r.url())) faults.push(`HTTP ${r.status()} ${r.url()}`); };
  // ERR_ABORTED is the browser's own doing (a navigation, a blocked body), not the server's.
  const onFailed = (r) => {
    const why = r.failure()?.errorText || 'failed';
    if (own(r.url()) && why !== 'net::ERR_ABORTED') faults.push(`${why} ${r.url()}`);
  };
  p.on('response', onResponse);
  p.on('requestfailed', onFailed);
  try {
    for (let i = 1; ; i++) {
      faults = [];
      before();
      let error = null;
      const response = await p.goto(url).catch((e) => { error = `navigation: ${e.message.split('\n')[0]}`; return null; });
      const up = await p.locator(ready).waitFor({ timeout }).then(() => true, () => false);
      if (!faults.length || i >= attempts) return { ready: up && !error, faults, error, response };
      log(`attempt ${i} at ${url}: ${faults.slice(0, 5).join(' | ')}; opening it again`);
      await new Promise((ok) => setTimeout(ok, pause));
    }
  } finally {
    p.off('response', onResponse);
    p.off('requestfailed', onFailed);
  }
}

/** Wait until the async function `ready` returns true in page `p`. Playwright's waitForFunction does not:
 *  it takes the promise an async function returns for a true value and stops waiting at once. */
export async function until(p, ready, { timeout = 30000, pause = 50 } = {}) {
  let timer, over = false;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => { over = true; no(new Error(`until: not true after ${timeout} ms: ${ready}`)); }, timeout);
  });
  const poll = async () => { while (!over && !await p.evaluate(ready)) await p.waitForTimeout(pause); };
  // The timer also ends the wait for an answer that never comes (a page whose main thread is blocked).
  try { await Promise.race([poll(), late]); } finally { clearTimeout(timer); }
}
