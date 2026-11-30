# ARA in the browser simulator

ARA's glue to the world every protocol plays in
([ADR-0002](../../docs/adr/0002-one-simulator-one-glue-class-per-protocol.md)).
The routing is ARA's own `core/` (`ara::core::Router`), built from
[swarm-routing/ARA](https://github.com/swarm-routing/ARA) at the commit
`protocols.lock` pins and from the swarm-core release ARA's own
`swarm-core.lock` names (fetched by URL, checked against its SHA256). Nothing
of ARA's is copied here, and nothing here chooses a next hop (golden rule 10).

| File | What |
|------|------|
| `include/ara_web/node.h`, `src/node.cpp` | `AraNode`: the core's ports (clock, random stream, cancellable timers, observer) over `arena_sim::IHost`, and the data plane the core's decisions ask for; `ara_web::World`, the world with ARA at every node, and its tunables |
| `src/trace_main.cpp` | `ara-web-trace`: every built-in scenario, the same seeds and interactions as AntHocNet's runner; `--decode` prints the X-ray's JSON for ant bytes |
| `test/glue_test.cpp` | `ara-web-glue-test` (native): the glue against the recording host (`arena_sim/test_host.h`): on a line of four and on a diamond whose link breaks, each node goes off at each of its sends, and must then deliver nothing, send no data and hold no packet. `tools/protocol_parity.sh` runs it |
| `src/bindings.cpp`, `include/ara_web/xray.h` | the module a page loads (`ara.js`, `ara.wasm`, `createARA`): ARA's `World` on the world's shared embind surface (`arena_sim/bindings.h`), its tunables, and `decode(bytes)` by ARA's own codec |
| `tools/protocol_parity.sh ara` (in `tools/`, shared with every protocol) | builds the runner natively and to WebAssembly and requires byte-identical traces |
| `site/js/protocol.js` | the play page's descriptor for ARA (see "The page") |
| `test/page.mjs` | what `/ARA/` must say, for `test/protocol-smoke.mjs` (the page in Chromium: ARA's ants go out and packets arrive in three worlds, the inspector and the X-ray read them, axe, a phone, Portuguese) |
| `test/module.test.mjs` | what is ARA's own for `test/protocol-module.mjs`, the module in Node: ARA delivers, a world is the same however it is sliced and whether or not it is inspected, the tunables contract, `decode` against the native codec |
| `CMakeLists.txt` | the two builds; the world's sources are `../sim/` (`site/sim/`) |

## What the glue does with a data packet

Call for call what ARA's ns-3 adapter does (`ns3/model/ara-routing-protocol.cc`
at the pin), with the core's defaults (no buffering during discovery, no data
carried in a FANT):

- **At the source:** `admitData(key, none)`, then `onLocalData(dest)`. A
  `Unicast` is sent after `onDataSent`; anything else is a drop (`NoRoute`):
  the core has started a discovery or counted the packet as demand.
- **At a relay or the destination:** `admitData(key, from)`; a key seen
  before goes back to `from` marked DUPLICATE_ERROR. Otherwise
  `onDataReceived(source, from)`, then delivery, or `onTransitData(dest, from)`.
- **A packet marked DUPLICATE_ERROR:** `onDuplicateError(dest, from)`; it
  ends there (`Duplicate`).
- **A packet marked backtrack, or one the MAC gave up on:**
  `onRouteFailure(key, hop[, cameFrom])`, carried out as the adapter's
  `CarryOut` does.

The two marks travel as one byte in front of the payload (the ns-3 adapter
keeps them in a packet tag), so the parity trace's frame hash covers them. The
duplicate key is (source, destination, flow, packet number), the last two
truncated as the IP protocol and identification fields are.

## The page

`/ARA/` is the game's shell (`site/anthocnet/site/`: its `index.html`, `css/`,
`js/`, `i18n/`) with three things of ARA's own, put together by
`tools/protocol_page.py`:

- `site/js/protocol.js` here, in place of the shell's: ARA's name, the modes
  its page has (free play only), how a FANT and a BANT are drawn, the legend,
  and the X-ray's layout for ARA's 16-byte ant;
- the module, `ara.js` and `ara.wasm`;
- its words, `site/i18n/<lang>.json` here, put under `"ara"` in the page's
  copy of the shell's `i18n/<lang>.json` and read before the shell's own
  (AntHocNet's game downloads none of them).

The shell's blocks between `<!--AHN-ONLY-->` and `<!--/AHN-ONLY-->` (the
campaign, the drills, the tuning bench, the ns-3 kit, the docs links, the
offline shell) are left out. `test/protocol-smoke.mjs` plays the page in Chromium, day
and night, with axe.

## The trails follow the pin

`inspect()` reports routes only when the pinned core can be read without
changing it: ARA's `pheromone()` and `nextHop()` age the table they read, and
inspection must never change a node. The const readers (`forEachTrail`,
`peekNextHop`: swarm-routing/ARA#346) came with ARA v0.4.0, the release
`protocols.lock` pins now, so the page shows the pheromone overlay, each
flow's strongest trail and the routes table. Nothing here was edited for
that: the glue finds the readers at compile time (`AraNode::kTrails`), the
module says so (`trails`), and `tools/protocol_page.py` keeps the trail
controls when it does. Against a core without them (v0.3.0) the same sources
build a page with no trail controls, and both tests pass in that form too.

## What is not here yet

- **The byte gate.** `tools/protocol_parity.sh` compares each frame's length and hash too,
  and reports it; it gates (`FRAMES_GATE=1`) once ARA is pinned at a release
  on a swarm-core whose `evaporationFactor` no longer calls libm's `pow`
  (swarm-routing/swarm-core#113, #400).

## Run it

```bash
source /path/to/emsdk/emsdk_env.sh    # emsdk 4.0.10; the build's other needs: docs/development.md
tools/build-site.sh build/site        # fetches ARA at the pin into build/src/ARA
tools/protocol_parity.sh ara build/src/ARA 120 "1 2 7 42"
node site/ara/test/module.test.mjs build/ara/wasm build/ara/native/ara-web-trace
# the page, in Chromium: the pinned browser tools go into a directory of their own, as in CI
repo=$PWD; pw=$(mktemp -d)
cp site/anthocnet/test/browser-tools/package.json site/anthocnet/test/browser-tools/package-lock.json "$pw/"
(cd "$pw" && npm ci --ignore-scripts --no-audit --no-fund && npx --no-install playwright-core install chromium \
  && node "$repo/test/protocol-smoke.mjs" "$repo/build/site" ARA)
```
