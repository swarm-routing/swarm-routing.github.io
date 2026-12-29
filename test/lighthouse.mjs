// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// Lighthouse on five pages of the assembled site, phone and desktop (#36):
// performance, accessibility, best practices and SEO, with the largest and
// the shifted paint (LCP, CLS) and the bytes sent. A value past its limit
// (lighthouse-limits.mjs, #658) or a page Lighthouse could not measure fails
// it, a low performance score only warns; its CI job is not a required check.
//
// The site is served here, compressed as GitHub Pages does. Google Tag
// Manager is blocked, as in every smoke (#494), so its cost is not in the
// numbers; so is GitHub's API, which the docs theme asks for the latest
// release and which refuses a busy runner. The performance score depends on the machine: compare it only
// with other runs of the same runner.
//
// Usage: node test/lighthouse.mjs <assembled-site-root> <report-dir>
//        prints the Markdown summary; writes scores.json and one HTML report
//        per page and device to <report-dir>
// Env:   CHROMIUM=/path/to/chrome (default: the Chrome chrome-launcher finds)
// Needs: lighthouse and chrome-launcher resolvable from the working directory
//        (test/lighthouse/package.json).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { check } from './lighthouse-limits.mjs';
import { serveSite } from './site-server.mjs';

const PAGES = ['/', '/projects/AntHocNet/', '/pipeline/', '/AntHocNet/', '/AntHocNet/docs/'];
const CATEGORIES = { performance: 'Performance', accessibility: 'Accessibility', 'best-practices': 'Best practices', seo: 'SEO' };
const BLOCKED = ['*googletagmanager.com*', '*google-analytics.com*', '*api.github.com*'];

if (process.argv.length !== 4) {
  console.error('usage: lighthouse.mjs <site-root> <report-dir>');
  process.exit(2);
}
// chrome-launcher does not catch a browser file that cannot be started: say so here, once.
const browser = process.env.CHROMIUM;
if (browser) {
  try {
    fs.accessSync(browser, fs.constants.X_OK);
    if (!fs.statSync(browser).isFile()) throw new Error('not a file');
  } catch (e) {
    console.error(`lighthouse.mjs: CHROMIUM is not a browser that can be started: ${e.message}`);
    process.exit(2);
  }
}
const [root, out] = process.argv.slice(2).map((p) => path.resolve(p));
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { default: lighthouse, desktopConfig, generateReport } = await load('lighthouse');
const { launch, killAll } = await load('chrome-launcher');

const packed = new Set(['.html', '.js', '.css', '.json', '.wasm', '.svg', '.xml', '.txt', '.webmanifest']);
const { server, port, files } = await serveSite(root, (req, res, { address, file, type }) => {
  const head = { 'content-type': type, 'cache-control': 'max-age=600' };  // GitHub Pages' ten minutes
  const body = fs.readFileSync(file);
  if (packed.has(path.extname(address)) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.writeHead(200, { ...head, 'content-encoding': 'gzip', vary: 'accept-encoding' });
    res.end(zlib.gzipSync(body));
  } else {
    res.writeHead(200, head);
    res.end(body);
  }
});
const missing = PAGES.filter((p) => !files.has(p + 'index.html'));
if (missing.length) {
  console.error(`lighthouse.mjs: ${root} has no ${missing.join(', ')}: a full build is needed (tools/build-site.sh)`);
  process.exit(2);
}
const base = `http://localhost:${port}`;
fs.mkdirSync(out, { recursive: true });

const rows = [], failed = [];
let version = '';
for (const page of PAGES) {
  for (const device of ['phone', 'desktop']) {
    let chrome;
    try {
      // A new browser each time: no cache or service worker left from the page before.
      chrome = await launch({ chromePath: browser, chromeFlags: ['--headless=new', '--no-sandbox'] });
      const flags = { port: chrome.port, logLevel: 'error', onlyCategories: Object.keys(CATEGORIES), blockedUrlPatterns: BLOCKED };
      const { lhr } = await lighthouse(base + page, flags, device === 'desktop' ? desktopConfig : undefined);
      if (lhr.runtimeError) throw new Error(`${lhr.runtimeError.code}: ${lhr.runtimeError.message}`);
      version = lhr.lighthouseVersion;
      const row = { page, device };
      for (const c of Object.keys(CATEGORIES)) {
        const { score } = lhr.categories[c];
        if (score === null) throw new Error(`no ${c} score`);
        row[c] = Math.round(score * 100);
      }
      row.lcp = lhr.audits['largest-contentful-paint'].numericValue;
      row.cls = lhr.audits['cumulative-layout-shift'].numericValue;
      row.bytes = lhr.audits['total-byte-weight'].numericValue;
      // What costs points outside performance, by audit id: the report says where.
      row.lost = ['accessibility', 'best-practices', 'seo'].flatMap((c) => lhr.categories[c].auditRefs)
        .filter((r) => r.weight > 0 && lhr.audits[r.id].score !== null && lhr.audits[r.id].score < 1).map((r) => r.id);
      rows.push(row);
      const name = (page.replaceAll('/', '-').replace(/^-|-$/g, '') || 'home') + `-${device}.html`;
      fs.writeFileSync(path.join(out, name), generateReport(lhr, 'html'));
    } catch (e) {
      failed.push(`${page} (${device}): ${e.message}`);
    } finally {
      if (chrome) chrome.kill();
      else killAll();  // started, but its debugging port never opened: launch() gave no handle to it
    }
  }
}
server.close();
server.closeAllConnections();
fs.writeFileSync(path.join(out, 'scores.json'), JSON.stringify({ lighthouse: version, rows }, null, 1) + '\n');

console.log(`## Lighthouse ${version}\n`);
console.log('Scores are out of 100; performance varies with the runner.\n');
console.log(`| Page | Device | ${Object.values(CATEGORIES).join(' | ')} | LCP | CLS | Sent | Points lost to |`);
console.log('|---|---|--:|--:|--:|--:|--:|--:|--:|---|');
for (const r of rows) {
  const lost = [...new Set(r.lost)].map((id) => `\`${id}\``).join(', ') || '-';
  console.log(`| \`${r.page}\` | ${r.device} | ${Object.keys(CATEGORIES).map((c) => r[c]).join(' | ')} | ${(r.lcp / 1000).toFixed(1)} s | ${r.cls.toFixed(3)} | ${Math.round(r.bytes / 1024)} KB | ${lost} |`);
}
const { past, low } = check(rows);
for (const p of past) console.log(`\nPast its limit: ${p}`);
for (const l of low) console.log(`\nWarning, a slow runner or a slow page: ${l}`);
for (const f of failed) console.log(`\nNot measured: ${f}`);
process.exitCode = failed.length || past.length ? 1 : 0;
