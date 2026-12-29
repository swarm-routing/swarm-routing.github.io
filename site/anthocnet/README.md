# web/ — the browser adapter

> **In swarm-routing.github.io:** this directory is AntHocNet's `web/`, moved
> here (this repository's ADR-0001). Its paths (`web/...`, `../core`, `docs/...`)
> are relative to an AntHocNet checkout: `tools/build-site.sh` lays this
> directory over the commit pinned in `protocols.lock` as its `web/`, and
> AntHocNet's own `tools/checks/fetch-site-web.sh` does the same there. Build the
> site with `tools/build-site.sh`. AntHocNet's ADR-0021 (the browser is an
> adapter): <https://github.com/swarm-routing/AntHocNet/blob/main/docs/adr/0021-the-browser-is-an-adapter.md>.

The second adapter for the shared AntHocNet core, next to `ns3/` (a third,
`ns2/`, shipped through v1.9.0)
([ADR-0021](../docs/adr/0021-the-browser-is-an-adapter.md), [#544](https://github.com/swarm-routing/AntHocNet/issues/544)).
It compiles `core/` to WebAssembly so the learn site
([#542](https://github.com/swarm-routing/AntHocNet/issues/542)) teaches the
protocol by running **the** protocol, not a look-alike.

| path | what |
|---|---|
| `../sim/include/arena_sim/world.h`, `../sim/src/world.cpp` (the site's `site/sim/`, laid beside this directory) | the world, which names no protocol (ADR-0002): a small discrete-event teaching radio with its clock, per-node RNG streams, event queue, FIFO transmitter, mobility (static, random waypoint, Gauss–Markov 2-D/3-D, Manhattan, circular orbit, route), channels (disk, urban buildings, ISL, mixed), batteries, flows and the event log. A protocol takes part through `IProtocolNode`, and acts through `IHost` |
| `include/ahn_web/sim.h`, `src/node.cpp` | AntHocNet's glue: `AntNode` (the core's ports, the hello/proactive/reactive-retry timers, the pending queue; it carries out the core's `RouteDecision`s) and `World`, the world with AntHocNet at every node and the `Config` they share |
| `include/ahn_web/scenarios.h`, `../sim/src/scenarios.cpp` | one built-in world per family: `line`, `manet` (default), `mesh`, `fanet`, `vanet`, `satellite` |
| `src/bindings.cpp` | the Embind API the site's JavaScript calls (WASM build only) |
| `src/trace_main.cpp` | `ahn-web-trace`: runs every scenario and prints the full event log |
| `test/parity.sh` | the native-vs-WASM byte-identical trace gate (CI job `web-parity`) |
| `site/` | the learn site's front end (#545–#547): `index.html`, `css/learn.css`, and plain ES modules — `engine.js` (the WASM module + event vocabulary), `iso.js` (isometric city-builder renderer), `app.js` (tools, camera, status bar, news ticker, ant log, query window), `worlds.js`, `missions.js` + `missions-data.js` |
| `build-site.sh` | assembles `site/` + the WASM build into one servable directory, with content-hashed core URLs (used by `pages.yml` and CI) |
| `tools/strip-comments.mjs` | takes the comments out of the built page's scripts, about 36 KB of the gzipped download (swarm-routing/swarm-routing.github.io#647), and keeps names, line breaks and licence lines; never run on the sources; also used by `tools/protocol_page.py` and `tools/duel_page.py` in swarm-routing.github.io |
| `site-redirects.sh` | after the Pages build: stubs at the old docs URLs (`/<page>/` → `/docs/<page>/`) and at `/learn/` → `/` |
| `test/smoke.mjs` | the learn-site browser smoke (#548): every world, the shared protocol defaults (ADR-0019), a mission played to the end, axe-core day and night |
| `test/ants.test.mjs` | the map draws the ants the core logs (swarm-routing/swarm-routing.github.io#94): on a fixed seed, the ants and crumbs the renderer was asked to draw equal the event log's `TxAnt` and `TxData` counts, kind by kind; one colour token and one legend entry per kind; the sprite cap on the 64-satellite world; the same under reduced motion |
| `test/devices.mjs` | run by `ants.test.mjs`: every device class of the campaign has its own drawing (swarm-routing/swarm-routing.github.io#97): none is missing, no two share an outline, one that is off looks off, and a level hands the map its devices' classes, day and night |
| `test/scenery.mjs` | run by `ants.test.mjs`: the ground of every chapter has its own look (swarm-routing/swarm-routing.github.io#97: town, roofs, streets, canopy, orbit), the same on every draw, and a device's contrast to it holds, day and night |

## Build

```sh
# native (the parity reference)
cmake -S web -B web/build && cmake --build web/build -j
web/build/ahn-web-trace 60 1 | head

# WebAssembly (needs an activated emsdk, pinned in .github/actions/setup-emsdk)
emcmake cmake -S web -B web/build-wasm && cmake --build web/build-wasm -j
#   -> web/build-wasm/anthocnet.{js,wasm}: the ES module the site loads
#   -> web/build-wasm/ahn-web-trace.js:    the parity runner (node)

web/test/parity.sh            # both builds, 4 seeds x 6 scenarios, cmp

# the learn site, served locally
web/build-site.sh                       # -> web/build-site/
python3 -m http.server -d web/build-site 8000   # open http://localhost:8000/
# browser smoke (playwright-core + axe-core installed in the working directory)
node web/test/smoke.mjs web/build-site
```

The live site is built by `.github/workflows/pages.yml` as the Pages front page
(`/`), with the docs at `/docs/` and the Doxygen API reference at `/api/`
(`api/Doxyfile`); old `/learn/` and docs URLs redirect (ADR-0021 amendment).

## Using the module

```js
import createAntHocNet from './anthocnet.js';
const M = await createAntHocNet();
const w = new M.World(42, 'manet');   // seed, built-in scenario
w.start();
w.advanceTo(10);                      // simulated seconds
w.positions();      // Float64Array [x, y, z, up, ...]
w.links();          // Int32Array [a, b, ...] current radio links
w.drainEvents();    // Float64Array [t, kind, node, peer, a, b, v, ...]
w.inspect(0);       // {held, routes: [destination, nextHop, weight, value, label, ...], labels, counters}:
                    // what node 0's protocol holds, in terms no protocol owns (ADR-0002 item 7)
w.pheromone(0, 29); // Float64Array [neighbour, regular, virtual, ...]: AntHocNet's own reader
w.moveNode(3, 500, 500, 0); w.setNodeUp(5, false);
w.setNodeRange(3, 120); w.nodeRange(3);   // device radio (#568)
w.delete();
```

Device classes (#568): `setNodeRange(node, metres)` gives a node its own
radio. On the disk and urban channels two nodes link iff they are within
`min(range_a, range_b)`; a node never given a range uses the world's, so the
built-in worlds other than `town` are unchanged. `town` (phones 120 m,
laptops 180 m, PCs 250 m) is the mixed-range world the parity gate covers.

Scenario features for chapters 3–5 (#575). None of them is routing logic.
Each is inert until a scenario uses it, so every world built before them
traces byte-identically:

```js
w.setRoute(20, [200,200,0, 600,200,0, 600,600,0, 200,600,0], 8); // a bus line, 8 m/s, looping
w.addAttenuationZone([80,80, 360,80, 360,720, 80,720], 0.5, 30); // canopy: range x0.5 inside, below 30 m
w.setBattery(12, 120); w.batteryLeft(12);  // J; idle 0.82 W, +0.32 W while sending; off when empty
w.setGroundStation(64, 25);                // Isl channel: link to satellites >= 25 deg up
w.setOrbit(7, 7.571e6, 53, 45, 0, 120);    // radius m, inclination/RAAN/phase deg, period s
```

- **Fixed route** (`MobilityKind::Route`): straight legs between waypoints at
  a constant speed, looping. A node with no mobility stays put, so a roadside
  unit inside a mobile world is just a static node with a longer range.
- **Attenuation zones:** polygons (even-odd point test) that scale the range
  of a link end inside them and below the zone's top (30 m by default: a drone
  above the canopy is not in it). Overlapping zones take the smallest factor.
- **Battery:** drains at the idle draw all the time and at the transmit
  draw while a frame is on the air. These are the Halperin et al. (HotPower'10)
  powers `anthocnet-compare` models. The node switches off (event 10) when
  the battery is empty. The node's `IEnergy` port reports the residual
  fraction, which only the energy metric reads (#145).
- **Ground stations** (on the Isl channel): link to a satellite iff its
  elevation, compared as a sine (no inverse trig), is at least the station's
  minimum. A station never links to another station.
- **Orbit binding:** `setOrbit` exposes the satellites' `MobilityKind::Orbit`
  with its plane in degrees, for the launch-window level.

The parity gate covers each feature through three built-in worlds:
- `city`: cars, a bus line and roadside units on the street grid;
- `forest`: canopy zones, ground radios and battery-powered drones;
- `orbit`: the shell with four ground stations.

Scenario features for chapters 6–8 (#582), on the same terms: none is
routing logic, and each is inert until a scenario uses it.

```js
w.addJammingZone([480,180, 720,180, 720,420, 480,420], 30, 90, 0, 0); // a jammer, 30-90 s
w.addJammingZone([-60,0, 0,0, 0,400, -60,400], 20, 1e18, 4, 0);       // a fire front, east at 4 m/s
w.jamZones();                 // Float64Array [n, x0, y0, ...] of the zones active now, where they are
w.scheduleNodeUp(3, 45, false); // an aftershock destroys node 3 at 45 s (true = restored)
w.setMixedChannel(5e4);       // ground, air and space in one world; 50 km world range
w.setSatellite(13);           // Mixed: node 13 links only by its ISLs and to stations that see it
```

- **Jamming zones:** while `from <= t < until`, a disk or urban link fails if
  either end is inside the polygon or the link crosses one of its edges. The
  polygon moves at `(vx, vy)` m/s from `from` on. It covers every altitude.
  Satellite links are never jammed.
- **Scripted events:** `scheduleNodeUp` puts a `setNodeUp` on the world's
  own event queue at time t, so it is in the trace the parity gate diffs.
  The campaign's `hazards` stay front-end events.
- **Mixed layers** (`ChannelKind::Mixed`, `channel()` = 3): satellites link
  by their ISLs and to the ground stations that see them (the #575 elevation
  rule). Every other pair, ground or air, links by the disk rule in 3-D. So
  here a ground station also links to its neighbours: a station is a ground
  node with an uplink. Every link's delay is its length at the speed of
  light, so a HAPS chain and a satellite path differ the way they do in the
  sky.

The parity gate covers each feature through three built-in worlds:
- `disaster`: two rescue teams on search loops, medics, portable masts, an
  aftershock (one searcher destroyed, the east mast down 50–90 s) and a fire
  front;
- `valley`: 64 kbit/s radios, road radios, ridge masts, a convoy and a jammer
  over the road from 30 s to 90 s;
- `sagin`: a village and a city 2400 km apart, joined by a chain of seven
  HAPS and by the orbit world's shell.

`ahn-web-features` (`web/test/features.cpp`) checks each feature's link
rules on hand-built worlds, natively and in WASM (`parity.sh` runs it).

Event kinds (`Ev` in `arena_sim/world.h`, append-only): 1 TxAnt, 2 RxAnt, 3 TxData,
4 Deliver, 5 Drop, 6 RouteAdd, 7 RouteDel, 8 Queue, 9 TxFail, 10 NodeDown,
11 NodeUp.

## Campaign levels (#567)

A level is data in `web/site/js/campaign/levels.js`; the engine
(`web/site/js/campaign/engine.js`, no DOM) builds its world through the calls
above, runs it, applies its hazards and scores it from flow statistics,
Deliver events and the ant-transmission count, never from anything the page
computes about routes.

| field | meaning |
|---|---|
| `id`, `chapter` | the level's id (`'1.2'`) and chapter; its words -- `title`, `story`, `mechanism`, `hints`, the debrief text and each quiz's question and options -- are in `web/site/i18n/<lang>.json` under `level.<id with _>` (see Translations); `mechanism` is what the debrief names |
| `world.area` `[x, y]`, `world.range` | the field (m) and the default radio |
| `world.jams` `[{ poly, from, until, v: [vx, vy] }]` | #582 jamming zones: a jammer, or a fire front moving at `v` m/s; drawn shaded as they move |
| `world.channel` `'mixed'` | #585: ground, air and space in one world (`setMixedChannel`); a `shell`'s satellites are marked as satellites |
| `world.bitrate` | the transmitter rate in bit/s (default 2 Mbit/s); chapter 7's narrowband radios |
| `world.devices` `[{ class, x, y, moves, draggable }]` | devices already there, addressed by index; `moves: false` keeps a mobile class still; `draggable` lets the player move it while planning |
| `world.flows` `[{ src, dst, rate, start }]` | the calls, by device index; `rate` in packets/s |
| `budget`, `palette` `[{ class, cost, limit, moves }]` | what the player may add, at what cost |
| `duration` | simulated seconds the level is scored over |
| `objectives` | `{ kind: 'deliver', flows, ratio, from, to }` (delivery over a window, `flows` = ids or `'all'`), `{ kind: 'connect', flow, within }` (first delivery by then), `{ kind: 'quiz', answer }` (question and options: `level.<id>.quiz<k>`) |
| `stars` `{ budgetLeft, maxNrl }` | star 1 = every objective; star 2 = budget left ≥ `budgetLeft`; star 3 = ants per delivered packet ≤ `maxNrl`; each hint used costs one |
| `hazards` `[{ at, do: 'down' / 'up' / 'move', device, to }]` | things that happen to the radio |
| `debrief` `{ links }` | the closing card's links (`[label, href]`; a prose label is a `doc.*` key, an API name stays as is); they open in the in-game reader |
| `par` `[{ class, x, y } / { move, x, y } / { answer }]` | a solution; `web/test/levels.mjs` plays it on seeds 1-5 and requires a clear, and requires the level *not* to clear with no action |

The card that ends a level (swarm-routing/swarm-routing.github.io#101) also
shows the terms a paper uses, what ns-3 measured for the chapter's network
type, and the paper the mechanism comes from. In `levels.js`, `refOf` gives a
level its key in AntHocNet's `docs/references.bib` and `LEVEL_TERMS` its terms
(`TERMS`: their docs entries; words: `term.*` in i18n); a chapter's `cell`
names the scenario of `swarm-routing/benchmarks` that stands for its network,
or `null`. The site's `tools/evidence.py` turns them into `evidence.json`
before the build, from `data/leaderboard.json`, AntHocNet's release tags and
the bib at the pin, and fails on a scenario or a key that does not exist. No
number and no citation is typed. Only a run of a released AntHocNet counts: a
network without one says so and shows no number, and a build without the file
(AntHocNet's own CI) shows neither part.

Device classes (`DEVICES` in the engine): phone 120 m and walks, laptop 180 m
and moves now and then, desktop PC 250 m, rooftop router 300 m, repeater
200 m, home gateway 150 m; all static ones stay put. Chapter 6 adds the
rescue radio (150 m, walking the search loop its device's `route` gives), the
portable mast (350 m) and the command post (300 m); chapter 7 the narrowband
radio (600 m) and the relay vehicle (300 m, driving its `route`), with the
world's `bitrate` set low (bit/s); chapter 8, on the `mixed` channel, the HAPS
(450 km from 20 km up) and the ground radio (50 km), both placed on the globe
by `lat` and `lon`. Progress lives in `localStorage` under one entry,
`ahn-progress-v2` (`web/site/js/campaign/progress.js`, #96): best stars per
level (the page's one star total), the best try per drill (never summed), and
researcher mode. The entries the build before kept (`ahn-campaign-v1`,
`ahn-missions-v1`) are folded in on every load and never removed. Chapters
unlock 1 → 2 → 3, 4, 5 (any order) → 6-8 → 9; levels in a chapter open in
order. "Researcher mode: every level open" on the map removes that lock and
nothing else; `#level=5.3` opens one level's briefing, locked or not, and
`#campaign?open=all` opens every level for one visit. A drill
(`missions-data.js`) is optional practice for the level its `level` names:
the mapping is the comment above `MISSIONS`.

Upgrades (#579, `web/site/js/campaign/upgrades.js`) are real default-off core
mechanisms. Each is earned by clearing one level: Quiet mode by 2.2,
Look-ahead by 3.3, Battery saver by 4.2, Long-haul timing by 5.2. The player
switches an upgrade on per level in the briefing. `LevelRun` applies it
through `setTunable` (`web/site/js/tunables.js`) before the world starts, so it is
mission-scoped and never a world default (ADR-0019). The choices are kept in
`localStorage` under `ahn-upgrades-v1`. `levels.mjs` checks that each
upgrade reaches the core.

```bash
web/build-site.sh && node web/test/levels.mjs web/build-site
```

## Translations (#622)

Every word the game and the Workshop show lives in `web/site/i18n/<lang>.json`
(English in `en.json`, the fallback; `pt-BR.json` complete). Code asks for it
with `t(key, vars)` from `web/site/js/i18n.js`; `{name}` placeholders are
filled from `vars`, numbers go through `num()` (`Intl.NumberFormat`). Markup
in `index.html`, `workshop.html` and the top bar is marked `data-i18n`
(text), `data-i18n-html` (our own trusted markup) or
`data-i18n-attr="title:key;aria-label:key"`. Data files keep their shape and
lose their words: `localized(obj, prefix, fields)` turns `obj.title` into a
getter for `t(prefix + '.title')`, so worlds, missions, levels, devices, the
Nest and the install quest read the same as before.

The language is per viewer: the menu bar's picker stores it in
`localStorage` (`ahn-lang`) and reloads; with none stored, the browser's
languages decide. Docs pages stay English. To add a language, copy `en.json`,
translate every value (keep each `{placeholder}`), and add it to `LANGS` in
`i18n.js`.

```bash
python3 web/tools/i18n-check.py   # CI: keys and placeholders match en.json,
                                  # no English literal left in web/site/js
```

## Take it to ns-3 (#640)

The World window's **Export to ns-3** downloads the scene on screen as a kit,
built in the page (`web/site/js/kit.js`; nothing is uploaded):
`mobility.ns_movements` (an ns-2 movement trace from positions sampled every
0.5 s of simulated time since the world loaded, 2-D), `flows.txt` (the
flows, from `World.flowSpecs`, as `anthocnet-compare --flowsFile` reads
them), `run.sh` (the `anthocnet-compare --mobility=trace` command with this
world's channel and any tuning-bench attributes; the satellite world uses
`leo-walker`'s moving shell instead) and a README in the viewer's language
(install, `make ns3-doctor`, the release image and tarball, and why the numbers
differ). **Copy the command** copies the command alone. A built-in world at
seed 1 that the player did not edit links its family's measured page.

`web/tools/export-kit.mjs` builds the same kit in Node for a built-in world;
CI exports one per world in the pages job and runs each in the ns-3 image
(`ns3-kits`, `tools/checks/check-ns3-kits.sh`): AntHocNet must deliver.

## The X-ray (#637)

`World` keeps a copy of the last `kXrayRing` (512) serialized ants in a ring,
keyed by transmission number (the n-th `TxAnt` event since `start()`, which
the page counts as it drains events). `antBytes(id)` returns a copy and
the module's `decode(bytes)` returns the core codec's decoding as JSON
(`ahn_web/xray.h`, shared with the native `ahn-web-trace --decode`). The ring
is read-only: nothing decides on it, and the parity trace is unchanged.

In the game, Inspect a node to list its last few ants, or tap an ant in
flight: the world pauses and the Query window shows the fields and the bytes,
coloured per field after `docs/wire-format.md`'s frame layout, with links to
that page and to `core::codec`. The node table's column headers name the
`PheromoneTable` members they show and open them in the reader.
`web/test/xray.test.mjs` (CI, after `parity.sh`) samples a few hundred ants of
every type from three worlds and requires the native decode to equal the
page's, field for field.

## The tuning bench (#638)

A side window of the game (`web/site/js/bench.js`): a slider or switch for
each `Config` field the adapter lists in `tunables()` (the `kKnobs` table in
`web/src/node.cpp`; `setTunable(key, value)` writes one before `start()` and
refuses an unknown key, a value outside its bounds or a started world), with the field's
`config.h` doc comment, its default and provenance badges, and its ns-3
attribute. That data is generated at build time by
`web/tools/config_fields.py json` into `config-fields.json`: each default is
the value the compiler evaluated, read from the core's `config_dump`
(AntHocNet#793; built in `core/build-config-dump/`, or named by
`$CONFIG_DUMP`), and only the doc comments are read from `config.h`; units,
attributes and sources come from `docs/configuration.md` §3.1. So the bench
cannot drift from the core or the docs; `config_fields.py check` fails when
an exposed field is missing from `config_dump`'s output, or has no doc
comment, no table row or no attribute. A change reloads the world on
the same seed and starts a *ghost*: a second `World` at the default `Config`,
advanced in lockstep, its strongest routes drawn faint and its delivery and
delay shown beside the live run. The bench writes the
`--ns3::anthocnet::RoutingProtocol::<Attr>=<v>` flags for every moved field.

CI holds both ends: `web/test/bench.test.mjs` (lockstep slices give identical
statistics; the page writes exactly `config_fields.py ns3-args`), and the ns-3
3.42 leg runs that line through `anthocnet-compare`.

## Experiment mode (swarm-routing.github.io#99)

A page of the game (`web/site/experiment.html`, `js/experiment.js`): one of the
bench's `Config` fields, a few values, and the default beside them on the
same seeds (20 at least). The worlds run in a Web Worker
(`js/experiment-worker.js`), one `World` per value and seed; the page shows
each seed's paired difference (changed minus default) as a dot, the mean with
its 95 % confidence interval (Student's t), and a verdict in words that is
"within noise" whenever the interval contains zero. The three metrics come
from the core's counters: delivery ratio and mean delay from `flowStats()`,
and ant transmissions per delivered packet, hellos not counted: hellos follow
no traffic, so they would hide what finding routes costs. The adapter counts
transmissions by ant type (`antTransmissionsByType()`), `js/protocol.js` says
which type is a hello, and the CSV has both counts (`hello_tx`,
`route_ant_tx`). `js/experiment-lib.js` holds what has no page in it: the statistics
(the formulas, table and interpolation of swarm-routing/ns3-tools
`python/ns3_tool/stats_util.py`: `t975`, `sample_sd`, `t_halfwidth`, `t_ci`),
the experiment as a URL fragment
(`#w=<world>&p=<field>&v=<values>&seeds=<a>-<b>&t=<s>&core=<repo>@<commit>&run=<build of the run code>`;
opening the link runs it, and says so when this page's core or run code is another; a time value is a whole number of milliseconds, so the ns-3
kit names the value that ran), and the CSV (one row per arm and seed; its header names the
world, the seeds, the core's commit, its `anthocnet.js?v=` hash, the site
build and the world's teaching-radio line). The commit is the pin in the site's
`protocols.lock`: `tools/build-site.sh` writes it into the page
(`tools/stamp_build.py pins`, the `swarm-core-pin` meta tag). A build made
without that step, as AntHocNet's own CI makes, says "commit unknown". The same
step stamps the run code (`BUILD` in `RUN`'s files) with a hash of its content and
names it, with the module it imports, in the page. The Worker sends the hash with
every message, and a page left open across a deploy refuses a Worker of another
build rather than export its numbers under the wrong commit; a finished run and
its CSV stay when only the kit is refused.

A world changed in free play (#588) is part of the link: `&x=1_<change>_<change>...`
(`js/edits.js`), here and in the game's own address (`#<world>?seed=<n>&x=...`).
A change is a letter (`b` build, `m` move, `d` off, `u` on, `f` flow, `c` cut a
satellite link), the simulated time to 0.01 s, then its places to 0.1 m or its
node numbers; a move in a world with heights ends with the height. A drag
counts as where it ended, and nothing happens between two changes of the same
time (made while the game was paused). The changes are made at the same
times and places on every seed; the seed draws the rest (the world's own random
places and movement, the ants' choices), and the page and the CSV say so. A
link takes at most 80 changes, in the first 590 s and 1600 characters; one that
is malformed, too large or does not fit its world is refused with the reason.
"Experiment with this world" opens the page with that world, 20 seeds from the
player's own and a time past the last change.

The ns-3 kit for a chosen value is the same comparison (`kit.js`,
`buildPairedKit`): the default and the value on every seed of the experiment,
each seed's own scene in `run-<n>/`, and a `run.sh` that runs both arms seed
by seed (`--firstRun=<n> --runs=1`) and ends with `ns3-tool compare`, the
paired verdict. The scene does not depend on the `Config` (the test checks
it), so both arms replay the same files; they are recorded when the kit is
asked for, about 6 MB for 20 seeds of 120 s. The satellite world has no
trace: `leo-walker` draws its own traffic from each run number, the same in both
arms, and the kit says so. The kit runs in AntHocNet's image
(`ghcr.io/swarm-routing/anthocnet`) as its README tells; that image has no
`ns3-tool`, so there `run.sh` ends by naming the verdict's command.

`web/test/experiment.test.mjs` holds it: the mean and interval equal
`stats_util.py`'s on fixed data sets (committed numbers produced by running
that script; with `NS3_TOOLS=<checkout>` it runs it again), the verdict rule,
a byte-identical CSV from two runs of one experiment, and the CSV header. The
browser smoke opens a 2 values x 20 seeds link twice and compares the CSVs.

## Rules

- **No routing logic here.** The adapter converts, executes and owns timers
  and the queue; every routing choice is the core's (`AGENTS.md` rule 2).
  An inspection need the core cannot answer becomes a const accessor in
  `core/` with a core test.
- **Determinism is load-bearing.** Draw randomness into named locals (C++
  argument evaluation order differs between GCC and clang), keep mobility to
  arithmetic and `sqrt`, and keep `-ffp-contract=off`. `parity.sh` fails on
  any divergence.
- **A teaching radio, not ns-3.** Nothing measured here is a benchmark
  number; the results pages are.
