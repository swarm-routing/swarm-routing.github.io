// SPDX-License-Identifier: GPL-2.0-only
// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
//
// What a scenario may change in a protocol (ADR-0002 item 7): the module's
// `tunables()` lists each key with its value, default and bounds, and
// `setTunable(key, value)` writes one before the world starts. These two
// helpers are all the pages use; neither knows a protocol's keys.

/** As engine.js's BUILD: which build of the run code this file is of. */
export const BUILD = '';

/** Write `key` on world `w`, before `w.start()`. `value` is a number, a
 *  boolean (a switch), or the name of one of an enumerated tunable's options.
 *  Throws when the module refuses it: an unknown key, a value outside its
 *  bounds, or a started world. */
export function setTunable(w, key, value) {
  let v = Number(value);
  if (typeof value === 'string' && Number.isNaN(v)) {
    const options = w.tunables().find((x) => x.key === key)?.options;
    v = options ? options.indexOf(value) : Number.NaN;
  }
  if (!w.setTunable(key, v)) throw new Error(`the core refused ${key} = ${value}`);  // i18n-ok: a build or input error
}

/** Every tunable's value in world `w` now, by key. */
export const tunableValues = (w) => Object.fromEntries(w.tunables().map((x) => [x.key, x.value]));
