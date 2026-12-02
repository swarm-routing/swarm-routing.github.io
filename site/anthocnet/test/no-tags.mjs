// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
// The site loads Google Tag Manager on every page (swarm-routing.github.io#494).
// No smoke may depend on Google being reachable, and none should count as a
// visit: every context and page a smoke opens gets an init script that points
// a script at a Google tag host to an empty data: script instead, so the
// request is never made and the page runs as for a viewer whose tag never
// loads. Not a Playwright route: routing sends every request of the page (the
// WebAssembly module included) through Node and slows the game's start enough
// to race the smokes' timing; an abort would also put a failed request and a
// console error on every page. The game's service worker answers only its own
// origin, so offline play is untouched.
//
// Usage: import { blockTags } from './no-tags.mjs'; blockTags(browser);
//        then browser.newContext() / browser.newPage() as before.
const stub = () => {
  const tag = /^https?:\/\/([^/]*\.)?(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net)\//;
  const src = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
  Object.defineProperty(HTMLScriptElement.prototype, 'src', {
    configurable: true, enumerable: src.enumerable, get: src.get,
    set(v) { src.set.call(this, tag.test(String(v)) ? 'data:text/javascript,' : v); },
  });
};

export function blockTags(browser) {
  // A context or page gets the script before it loads anything: both start blank.
  const block = (on) => on.addInitScript(stub).then(() => on);
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);
  browser.newContext = async (...args) => block(await newContext(...args));
  browser.newPage = async (...args) => block(await newPage(...args));
  return browser;
}
