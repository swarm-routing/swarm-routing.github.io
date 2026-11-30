// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// SPDX-License-Identifier: GPL-2.0-only
//
// HOPNET's module in Node: what test/protocol-module.mjs checks for every
// protocol, with what is HOPNET's own.
// Usage: node site/hopnet/test/module.test.mjs <dir with hopnet.js> <native hopnet-web-trace>
import { moduleTest } from '../../../test/protocol-module.mjs';

await moduleTest({
  name: 'HOPNET',
  kinds: { 0: 'internal', 1: 'external', 2: 'backward', 3: 'notification', 4: 'error' },  // the ant's wire type
  kindField: 'type',
  // What the manet's last 512 transmissions hold at 40 s: internal and backward ants. External,
  // notification and error ants are not among them, so decode() is not shown on a real one here.
  decoded: ['internal', 'backward'],
  control: 'ants',
  routes: () => '',  // the glue reports none yet
  routesAre: 'reports no route it cannot stand for',
  noRoutes: 'the glue does not report them yet',
  tunables: {
    refused: [['noSuchKey', 1], ['internalAntPeriod', 0], ['internalAntPeriod', Number.NaN], ['evaporation', 1.5], ['zoneRadius', 2.5]],
    refusedAre: 'an unknown key, a value outside its bounds, half a count',
    written: [['internalAntPeriod', 2.5], ['zoneRadius', 3]],
    late: 3,
  },
  notControl: [new Uint8Array([1, 2, 3]), new Uint8Array(32).fill(9)],
  notControlAre: 'no ant',
  // The ant's time is the f64 at byte 16, shown in whole microseconds, a long long: 2^63 us is 9223372036854.775808 s.
  edges: [[9.21e12, true, 'just inside what microseconds can hold is read'], [9223372036854, true, 'in the last second that fits is read'],
    [9223372036855, false, 'one second past what microseconds can hold is refused'], [-9.3e12, false, 'far in the past is refused'],
    [1e20, false, 'far past it is refused'], [Number.NaN, false, 'that is no number is refused']]
    .map(([seconds, ok, what]) => [`an ant with a time ${what}`, ok, (ant) => ant.setFloat64(16, seconds, true)]),
  // (Here the packets resume() had taken out of the queue went on being sent after the node was off.)
  batteries: [['fanet', 1, 8], ['satellite', 6, 12]],
});
