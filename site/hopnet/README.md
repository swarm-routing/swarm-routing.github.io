# HOPNET in the browser simulator

HOPNET's glue to the world every protocol plays in
([ADR-0002](../../docs/adr/0002-one-simulator-one-glue-class-per-protocol.md)).
The routing is HOPNET's own `core/` (`hopnet::core::IntraZone` and
`InterZone`), built from
[swarm-routing/HOPNET](https://github.com/swarm-routing/HOPNET) at the release
`protocols.lock` pins and from the swarm-core release HOPNET's own
`swarm-core.lock` names (fetched by URL, checked against its SHA256). Nothing
of HOPNET's is copied here, and nothing here chooses a route (golden rule 10).

| File | What |
|------|------|
| `include/hopnet_web/node.h`, `src/node.cpp` | `HopnetNode`: the core's ports (clock, random stream, link state, observer) over `arena_sim::IHost`, the packets waiting for a route or a local repair, and the data plane the core's outcomes ask for; `hopnet_web::World`, the world with HOPNET at every node, and its tunables |
| `src/trace_main.cpp` | `hopnet-web-trace`: every built-in scenario, the same seeds and interactions as AntHocNet's runner |
| `test/glue_test.cpp` | `hopnet-web-glue-test` (native): the glue against the recording host (`arena_sim/test_host.h`): on a line of four and on a diamond whose link breaks, each node goes off at each of its sends, and must then deliver nothing, send no data and hold no packet. `tools/protocol_parity.sh` runs it |
| `CMakeLists.txt` | the two builds; the world's sources are `../sim/` (`site/sim/`) |

## What the glue does

Call for call what HOPNET's ns-3 adapter does
(`ns3/model/hopnet-routing-protocol.cc` at the pin), with the core's defaults:

- **Start:** an `IntraZone` and an `InterZone` per node; the first internal
  ant at U[0, `internalAntPeriod`), then one every period
  (`onInternalAntTimer`), which is also when the waiting packets are purged.
- **An ant arrives:** `InterZone::onReceive(ant, from)`; the outcome is
  carried out.
- **Data, at the source and at every hop:** `routeData(header, from)`. The
  outcome's decisions are carried out in order, one of them for the packet
  in hand: send it with HOPNET's data header (the data frame's bytes),
  deliver it, hold it, or drop it; the others are ants to send. An outcome
  may also ask for a repair timeout or a query delay (timers), or say a route
  is ready (`resume` for each packet waiting for that destination).
- **Waiting packets:** at most `Config::repairBufferCapacity`, each at most
  `repairBufferTimeout`; the oldest goes when the buffer is full.
- **Overhearing:** with the core's `queryDetection` and `queryOverhearing`
  (its defaults) the node `overhears()`, and an ant addressed to another node
  goes to `InterZone::overhear`.
- **When the MAC gives up on a hop:** `IntraZone::onLinkFailure(hop)`, then
  for data `onDataSendFailure(header, hop)`: the core re-routes it or starts
  a local repair.
- **Link state:** the world's radio reports no MAC queue and no service time,
  so the core takes its `Config::defaultHopTime` for a hop, as its
  `IntraZone::edgeTime` says for an unknown service time.

## The module and the page

| File | What |
|------|------|
| `include/hopnet_web/xray.h` | `antJson`: an ant's bytes read by the core's own `decode`, the module's `decode` |
| `src/bindings.cpp` | the module a page loads (`hopnet.js` + `hopnet.wasm`, `createHOPNET`): HOPNET's `World` on the shared world surface (`arena_sim/bindings.h`), `decode`, the `trails` constant |
| `test/module.test.mjs` | what is HOPNET's own for `test/protocol-module.mjs`, the module in Node: HOPNET delivers, a world is the same however it is sliced and whether or not it is inspected, `inspect()` counts what the event log shows, the tunables contract, `decode` against the native codec |
| `site/js/protocol.js`, `site/i18n/<lang>.json` | how the map draws the five ants, the X-ray's fields, and the page's own words |
| `test/page.mjs` | what `/HOPNET/` must say, for `test/protocol-smoke.mjs` |

`/HOPNET/` is the game's shell (`site/anthocnet/site/`) with those, put
together by `tools/protocol_page.py`.

## What is not here yet

- **Routes in the inspector.** `inspect()` reports the packets waiting and
  the ants sent by type. The tables have const readers
  (`IntraZone::table()`, `InterZone::table()`).

## Parity

```bash
source /path/to/emsdk/emsdk_env.sh    # emsdk 4.0.10; the build's other needs: docs/development.md
tools/build-site.sh build/site        # fetches HOPNET at the pin into build/src/HOPNET
FRAMES_GATE=1 tools/protocol_parity.sh hopnet build/src/HOPNET 120 "1 2 7 42"
node site/hopnet/test/module.test.mjs build/hopnet/wasm build/hopnet/native/hopnet-web-trace
# the page, in Chromium: the pinned browser tools go into a directory of their own, as in CI
repo=$PWD; pw=$(mktemp -d)
cp site/anthocnet/test/browser-tools/package.json site/anthocnet/test/browser-tools/package-lock.json "$pw/"
(cd "$pw" && npm ci --ignore-scripts --no-audit --no-fund && npx --no-install playwright-core install chromium \
  && node "$repo/test/protocol-smoke.mjs" "$repo/build/site" HOPNET)
```

The two builds must agree on each frame's length and 32-bit FNV-1a hash
(`FRAMES_GATE=1`), not only on what they decide (#400). HOPNET's core calls no libm function of its own, but
it selects next hops through swarm-core, and v0.3.0 is built on swarm-core
v2.1.1, before the fix for the power that glibc and Emscripten round
differently (swarm-routing/swarm-core#113). The frames match all the same on
seeds 1, 2, 7 and 42; a failure here at that pin points there first.
