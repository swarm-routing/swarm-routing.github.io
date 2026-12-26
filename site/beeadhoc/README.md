# BeeAdHoc in the browser simulator

BeeAdHoc's glue to the world every protocol plays in
([ADR-0002](../../docs/adr/0002-one-simulator-one-glue-class-per-protocol.md)).
The routing is BeeAdHoc's own `core/` (`beeadhoc::core::Router`), built from
[swarm-routing/BeeAdHoc](https://github.com/swarm-routing/BeeAdHoc) at the
commit `protocols.lock` pins and from the swarm-core release BeeAdHoc's own
`swarm-core.lock` names (fetched by URL, checked against its SHA256). Nothing
of BeeAdHoc's is copied here, and nothing here chooses a route (golden rule 10).

| File | What |
|------|------|
| `include/bee_web/node.h`, `src/node.cpp` | `BeeNode`: the core's ports (clock, random stream, cancellable timers, energy, observer) over `arena_sim::IHost`, the packets held while a scout is out, and the data plane the core's decisions ask for; `bee_web::World`, the world with BeeAdHoc at every node, and its tunables |
| `src/trace_main.cpp` | `beeadhoc-web-trace`: every built-in scenario, the same seeds and interactions as AntHocNet's runner; `--decode` prints the X-ray's JSON for hex bytes |
| `test/glue_test.cpp` | `beeadhoc-web-glue-test` (native): the glue against the recording host (`arena_sim/test_host.h`): on a line of four and on a diamond whose link breaks, each node goes off at each of its sends, and must then deliver nothing, send no data and hold no packet. `tools/protocol_parity.sh` runs it |
| `include/bee_web/xray.h` | `beeJson`: a scout's or a swarm's bytes read by the core's own `decodeScout` / `decodeSwarm`, the module's `decode` |
| `src/bindings.cpp` | the module a page loads (`beeadhoc.js` + `beeadhoc.wasm`, `createBeeAdHoc`): BeeAdHoc's `World` on the shared world surface (`arena_sim/bindings.h`), `decode`, the `trails` constant |
| `test/module.test.mjs` | what is BeeAdHoc's own for `test/protocol-module.mjs`, the module in Node: BeeAdHoc delivers, a world is the same however it is sliced and whether or not it is inspected, `inspect()` counts what the event log shows, the tunables contract, `decode` against the native codecs |
| `CMakeLists.txt` | the two builds; the world's sources are `../sim/` (`site/sim/`) |

## The page

`/BeeAdHoc/` is the game's shell (`site/anthocnet/site/`) with BeeAdHoc's own
module, `site/js/protocol.js` (how the map draws a scout and a swarm, the
X-ray's fields) and words (`site/i18n/<lang>.json`, put under `"beeadhoc"` in
the page's language files), put together by `tools/protocol_page.py`. A forward scout
is drawn as the ant that searches, a backward scout as the one that walks
home, a swarm as the winged one; foragers ride inside data packets, so they
are not drawn apart. `test/page.mjs` is what the page must say, for
`test/protocol-smoke.mjs` (Chromium, day and night, axe, a phone, Portuguese).

## What the glue does with a data packet

Call for call what BeeAdHoc's ns-3 adapter does
(`ns3/model/beeadhoc-routing-protocol.cc` at the pin), with the core's
defaults; every packet rides the energy foragers, as there:

- **At the source:** `routeOutput(dest, Energy)`. A `Unicast` goes out on the
  forager's route, which travels with the packet as BeeAdHoc's own route
  trailer (the data frame's bytes). A `Queue` is held for the scout the core
  sent (at most 64 packets a node, the oldest going first); anything else is
  a drop.
- **When foragers arrive** (the core's `RouteReady`): each packet held for
  that destination asks `routeOutput` again, in the order it was held.
- **When a search gives up** (the core's `DiscardPending`): what is held for
  that destination is dropped.
- **At a relay:** `forwardData(trailer)` names the next hop, or none (a drop).
- **At the destination:** `deliverData(trailer, Energy)`, then delivery.
- **When the MAC gives up on a hop:** `onLinkFailure(hop)`; the packet under
  the failed link is dropped, as the core's contract says.
- **Scouts and swarms** are the core's own encodings; the second byte tells a
  swarm from a scout, as in the adapter.

## What the inspector shows

`inspect()` reports the packets held, the scouts and swarms sent, and the
foragers the node holds, read through the store's const enumeration
(`router.foragers().forEach`, swarm-routing/BeeAdHoc#304): per destination and
first hop, how many of its own and how many foreign ones start there. The
last column of the page's table is the share of the foragers the core draws
from that start with that hop (`ForagerStore::take` draws one of the own at
random, a foreign one only when no own is left): a figure for the reader,
used by no decision. A core pinned before that reader reports no routes, and
the page then has no table (the compiler decides from the pinned header,
`BeeNode::kTrails`).

BeeAdHoc is source-routed: a forager carries its whole route, so a relay holds
nothing toward the destination and the page traces no hop-by-hop "strongest
route" (`sourceRouted: true` in `site/js/protocol.js`).

## Run it

```bash
source /path/to/emsdk/emsdk_env.sh    # emsdk 4.0.10; the build's other needs: docs/development.md
tools/build-site.sh build/site        # fetches BeeAdHoc at the pin into build/src/BeeAdHoc
FRAMES_GATE=1 tools/protocol_parity.sh beeadhoc build/src/BeeAdHoc 120 "1 2 7 42"
node site/beeadhoc/test/module.test.mjs build/beeadhoc/wasm build/beeadhoc/native/beeadhoc-web-trace
# the page, in Chromium: the pinned browser tools go into a directory of their own, as in CI
repo=$PWD; pw=$(mktemp -d)
cp site/anthocnet/test/browser-tools/package.json site/anthocnet/test/browser-tools/package-lock.json "$pw/"
(cd "$pw" && npm ci --ignore-scripts --no-audit --no-fund && npx --no-install playwright-core install chromium \
  && node "$repo/test/protocol-smoke.mjs" "$repo/build/site" BeeAdHoc)
```

BeeAdHoc's core calls no libm function and uses none of swarm-core's, so its
two builds must agree on each frame's length and 32-bit FNV-1a hash
(`FRAMES_GATE=1`), not only on what they decide (#400).
