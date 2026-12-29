// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The Lighthouse limits (#658) on values CI measured on 2026-12-29: the game
// page before #645, which moved while it loaded, is past them; after it, not.
// Usage: node test/lighthouse-limits.test.mjs
import assert from 'node:assert/strict';
import { pastLimits } from './lighthouse-limits.mjs';

const full = { page: '/AntHocNet/', device: 'phone', accessibility: 100, 'best-practices': 100, seo: 100 };
const past = (row) => pastLimits([{ ...full, ...row }]);

for (const [performance, cls] of [[71, 0.513], [75, 0.48]]) assert.equal(past({ performance, cls }).length, 2);
assert.deepEqual(past({ device: 'desktop', performance: 92, cls: 0.176 }), ['/AntHocNet/ (desktop): CLS is 0.176, at most 0.05 is asked']);
for (const [performance, cls] of [[96, 0], [100, 0.005], [95, 0]]) assert.deepEqual(past({ performance, cls }), []);
assert.deepEqual(past({ performance: 90, cls: 0.05 }), [], 'a value at its limit is not past it');
for (const c of ['accessibility', 'best-practices', 'seo']) {
  assert.deepEqual(past({ performance: 100, cls: 0, [c]: 99 }), [`/AntHocNet/ (phone): ${c} is 99, at least 100 is asked`]);
}
assert.equal(pastLimits([{ page: '/', device: 'phone' }]).length, 5, 'a value that is not there is past its limit');
console.log('ok: the Lighthouse limits');
