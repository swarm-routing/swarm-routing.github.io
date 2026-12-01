// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// The duel's facts (tools/duel_page.py writes data.json beside this file), for
// /duel/ and /duel/compare/ (#486). Every field is checked against the shape the
// build writes before it becomes a URL or an import; a protocol whose entry does
// not fit is left out. Module URLs are relative to this directory, so the
// scripts that import them live here too.
const NAME = /^[A-Za-z0-9-]{1,40}$/;
const fits = (p) => p && NAME.test(p.name) && /^[\w.-]+\/[\w.-]+$/.test(p.repo) && /^[0-9a-f]{40}$/.test(p.commit)
  && /^(-|[\w.+-]{1,40})$/.test(p.tag) && p.module.startsWith(`../${p.name}/`) && /^\.\.\/[A-Za-z0-9-]+\/[a-z0-9-]+\.js\?v=[0-9a-f]+$/.test(p.module)
  && p.protocol === `../${p.name}/js/protocol.js` && p.page === `../${p.name}/`
  && (p.fidelity === `../${p.name}/docs/fidelity/` || p.fidelity === `https://github.com/${p.repo}/blob/${p.commit}/docs/fidelity.md`);
const raw = await fetch(new URL('data.json', import.meta.url)).then((r) => r.json());
export const DATA = {
  protocols: (raw.protocols || []).filter(fits),
  worlds: (raw.worlds || []).filter((w) => w && /^[\w-]{1,30}$/.test(w.id) && /^\w{1,20}$/.test(w.sprite) && typeof w.title === 'string'),
};
export const byName = new Map(DATA.protocols.map((p) => [p.name, p]));  // a Map: '#a=constructor' is no entry

/** A protocol's core, as `name.js?v=<hash>` plus its commit: what a page or a CSV says it ran. */
export const coreOf = (p) => `${p.module.split('/').pop()} (${p.name} ${p.tag !== '-' ? p.tag + ' ' : ''}${p.commit.slice(0, 12)})`;
