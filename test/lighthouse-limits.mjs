// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The limits of the Lighthouse report (#658), for every page and both devices,
// from ten CI runs: their worst values were 100, 100 and 100 (one run had 96,
// GitHub's API refusing a request, which lighthouse.mjs now blocks), a
// performance of 95 and a CLS of 0.005. Change a limit only with the runs that
// say why.
const LEAST = { performance: 90, accessibility: 100, 'best-practices': 100, seo: 100 };
const MOST_CLS = 0.05;

/** What is past its limit in the rows of a scores.json, one sentence each. */
export function pastLimits(rows) {
  return rows.flatMap((r) => [
    ...Object.entries(LEAST).filter(([c, least]) => !(r[c] >= least)).map(([c, least]) => `${r.page} (${r.device}): ${c} is ${r[c]}, at least ${least} is asked`),
    ...(r.cls <= MOST_CLS ? [] : [`${r.page} (${r.device}): CLS is ${Number(r.cls).toFixed(3)}, at most ${MOST_CLS} is asked`]),
  ]);
}
