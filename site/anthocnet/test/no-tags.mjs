// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
// The site loads Google Tag Manager on every page (swarm-routing.github.io#494).
// No smoke may depend on Google being reachable, and none should count as a
// visit: every context and page a smoke opens routes the tag's requests
// (Playwright route) and answers them here with an empty script, so the
// request never reaches Google and the page runs as for a viewer whose tag
// never loads. (Aborting them instead would put a failed request and a
// console error on every page, which the smokes count as the page's own.)
// The game's service worker answers only its own origin, so offline play is
// untouched.
//
// Usage: import { blockTags } from './no-tags.mjs'; blockTags(browser);
//        then browser.newContext() / browser.newPage() as before;
//        browser.tagRequests counts the requests answered here (the loader ran).
const TAG_HOSTS = /(^|\.)(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net)$/;

const EMPTY = { status: 200, contentType: 'text/javascript', body: '' };

export function blockTags(browser) {
  // A context or page is routed before it loads anything: both start blank.
  const block = (on) => on.route((url) => TAG_HOSTS.test(url.hostname), (r) => { browser.tagRequests++; return r.fulfill(EMPTY); }).then(() => on);
  browser.tagRequests = 0;
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = async (...args) => block(await newContext(...args));
  browser.newPage = async (...args) => block(await newPage(...args));
  return browser;
}
