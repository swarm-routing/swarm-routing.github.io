// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// The limits of the Lighthouse report (#658), for every page and both devices,
// from ten CI runs. The steady values were always 100, 100 and 100 (but for
// one run's 96, GitHub's API refusing a request, which lighthouse.mjs now
// blocks) and a CLS of at most 0.005: past one of these limits is a fault.
// Performance moves with the runner's load, 95 to 100 on the same page: low is
// a warning. Change a limit only with the runs that say why.
const LEAST = { accessibility: 100, 'best-practices': 100, seo: 100 };
const MOST_CLS = 0.05;
const LOW_PERFORMANCE = 90;

/** The rows of a scores.json against the limits, a sentence for each value: `past` fails the job, `low` does not. */
export function check(rows) {
  const past = [], low = [];
  for (const r of rows) {
    const at = `${r.page} (${r.device})`;
    for (const [c, least] of Object.entries(LEAST)) if (!(r[c] >= least)) past.push(`${at}: ${c} is ${r[c]}, at least ${least} is asked`);
    if (!(r.cls <= MOST_CLS)) past.push(`${at}: CLS is ${Number(r.cls).toFixed(3)}, at most ${MOST_CLS} is asked`);
    if (!(r.performance >= LOW_PERFORMANCE)) low.push(`${at}: performance is ${r.performance}, at least ${LOW_PERFORMANCE} is usual`);
  }
  return { past, low };
}
