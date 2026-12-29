// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The Lighthouse limits (#658) on values CI measured on 2026-12-29: the game
// page before #645, which moved while it loaded, is past them; after it, not.
// Usage: node test/lighthouse-limits.test.mjs
import assert from 'node:assert/strict';
import { check } from './lighthouse-limits.mjs';

const full = { page: '/AntHocNet/', device: 'phone', performance: 100, accessibility: 100, 'best-practices': 100, seo: 100, cls: 0 };
const one = (row) => check([{ ...full, ...row }]);
const fine = { past: [], low: [] };

assert.deepEqual(one({ performance: 71, cls: 0.5127 }), {
  past: ['/AntHocNet/ (phone): CLS is 0.513, at most 0.05 is asked'],
  low: ['/AntHocNet/ (phone): performance is 71, at least 90 is usual'],
});
assert.equal(one({ device: 'desktop', performance: 92, cls: 0.1757 }).past.length, 1);
for (const [performance, cls] of [[96, 0], [100, 0.005], [95, 0]]) assert.deepEqual(one({ performance, cls }), fine);
assert.deepEqual(one({ performance: 90, cls: 0.05 }), fine, 'a value at its limit is not past it');
assert.deepEqual(one({ performance: 89 }).past, [], 'a slow runner fails nothing');
for (const c of ['accessibility', 'best-practices', 'seo']) {
  assert.deepEqual(one({ [c]: 99 }), { past: [`/AntHocNet/ (phone): ${c} is 99, at least 100 is asked`], low: [] });
}
assert.equal(check([{ page: '/', device: 'phone' }]).past.length, 4, 'a value that is not there is past its limit');
console.log('ok: the Lighthouse limits');
