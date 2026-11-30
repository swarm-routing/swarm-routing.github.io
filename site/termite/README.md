# Termite in the browser simulator

Termite's glue to the world every protocol plays in
([ADR-0002](../../docs/adr/0002-one-simulator-one-glue-class-per-protocol.md)).
The routing is Termite's own `core/` (`termite::core::Router`), built from
[swarm-routing/Termite](https://github.com/swarm-routing/Termite) at the
commit `protocols.lock` pins and from the swarm-core release Termite's own
`swarm-core.lock` names (fetched by URL, checked against its SHA256). Nothing
of Termite's is copied here, and nothing here chooses a route (golden rule 10).

| File | What |
|------|------|
| `include/termite_web/node.h`, `src/node.cpp` | `TermiteNode`: the core's ports (random stream, cancellable timers, the route-discovery output, observer) over `arena_sim::IHost`, the packets the core holds while a route request runs, and the data plane its decisions ask for; `termite_web::World`, the world with Termite at every node, and its tunables |
| `src/trace_main.cpp` | `termite-web-trace`: every built-in scenario, the same seeds and interactions as AntHocNet's runner |
| `test/glue_test.cpp` | `termite-web-glue-test` (native): the glue against the recording host (`arena_sim/test_host.h`): first what no world reaches, a battery that ends inside one call of the core (#442), then the sweep every glue gets (a line of four, a diamond whose link breaks; each node off at each of its sends). `tools/protocol_parity.sh` runs it |
| `CMakeLists.txt` | the two builds; the world's sources are `../sim/` (`site/sim/`) |

## What the glue does with a packet

Call for call what Termite's ns-3 adapter does
(`ns3/model/termite-routing-protocol.cc` at the pin), with the core's defaults:

- **Every packet carries Termite's 23-byte header** (`termite-packet.h`): a
  control packet is the header alone; a data frame's bytes are the header the
  core wrote for that hop.
- **At the source:** `originate(dest)`, then the decision is carried out as
  for any data: `Unicast` sends it with the core's header, `Queue` holds it
  under the header the core holds it with (the core bounds how many,
  `Config::heldCapacity`), `Deliver` delivers, anything else is a drop.
- **At a relay or the destination:** `onReceive(header)`, the same way.
- **Overhearing** ([R05] §4.2.2): Termite learns from every frame it hears.
  `TermiteNode::overhears()` is true, so the world also carries a unicast to
  the sender's other neighbours, and `overheard()` hands the header to
  `onReceive`, which deposits and returns nothing to send. The world does
  this only for a protocol that asks: AntHocNet's, ARA's and BeeAdHoc's runs
  are the same with and without it.
- **Route discovery** (`IRouterOutput`): `sendControl` puts a RREQ, RREP,
  seed, hello or hello reply on the air; `release` sends each held packet
  with the decision of its key (source, destination, message ID), in hold
  order; `discard` drops what a timed-out request held.
- **When the MAC gives up on a hop:** `onLinkLost(hop)`, then for data
  `onUndelivered(sent header, arrival link)`: the core may send it another
  way. The arrival link travels with the frame as its host tag.

## The module and the page

| File | What |
|------|------|
| `include/termite_web/xray.h` | `termiteJson`: a header's bytes read by the core's own `decodePacket`, the module's `decode` |
| `src/bindings.cpp` | the module a page loads (`termite.js` + `termite.wasm`, `createTermite`): Termite's `World` on the shared world surface (`arena_sim/bindings.h`), `decode`, the `trails` constant |
| `test/module.test.mjs` | what is Termite's own for `test/protocol-module.mjs`, the module in Node: Termite delivers, a world is the same however it is sliced and whether or not it is inspected, `inspect()` counts what the event log shows, the tunables contract, `decode` against the native codec |
| `site/js/protocol.js`, `site/i18n/<lang>.json` | how the map draws a hello, a route request, a route reply and a seed, the X-ray's fields, and the page's own words |
| `test/page.mjs` | what `/Termite/` must say, for `test/protocol-smoke.mjs` |

`/Termite/` is the game's shell (`site/anthocnet/site/`) with those, put
together by `tools/protocol_page.py`.

## What the inspector shows

`inspect()` reports the packets held, the control packets sent by type, and
every cell of the core's pheromone table (`Router::table()`, its const
readers) as a route: the pheromone toward a destination over a neighbour.
Termite's chance for a next hop depends on the link the packet arrived on
(eq. 4.3 leaves it out), so no single chance per hop exists: the glue states
none, `site/js/protocol.js` says `noChance`, and the page's table has no
"next data packet" column. Nothing is computed here.

## Parity

```bash
source /path/to/emsdk/emsdk_env.sh    # emsdk 4.0.10; the build's other needs: docs/development.md
tools/build-site.sh build/site        # fetches Termite at the pin into build/src/Termite
KNOWN_ISSUE=swarm-routing/Termite#259 tools/protocol_parity.sh termite build/src/Termite 120 "1 2 7 42"
node site/termite/test/module.test.mjs build/termite/wasm build/termite/native/termite-web-trace
# the page, in Chromium: the pinned browser tools go into a directory of their own, as in CI
repo=$PWD; pw=$(mktemp -d)
cp site/anthocnet/test/browser-tools/package.json site/anthocnet/test/browser-tools/package-lock.json "$pw/"
(cd "$pw" && npm ci --ignore-scripts --no-audit --no-fund && npx --no-install playwright-core install chromium \
  && node "$repo/test/protocol-smoke.mjs" "$repo/build/site" Termite)
```

The decision trace is the gate. Termite's core calls libm itself (`std::exp`
for the decay, `std::pow` in eq. 4.3: swarm-routing/Termite#259), which glibc
and Emscripten may round one unit in the last place apart, so a difference in
the frames' bytes is reported, not gating (#400). At this pin the two builds
agree on every frame's bytes on seeds 1, 2, 7 and 42: Termite's header carries
no pheromone value.

## What to expect of it on a quiet network

Termite learns from traffic. A node says hello only while its table is empty,
and overhearing a neighbour's hello reply fills it; such a node stays silent,
so its neighbours do not know it until it sends something. On the six-node
line with one flow, the route requests of the first seconds die one hop out
and the held packets time out; delivery starts once seeds and data have laid
trails. That is the core's behaviour at the pin, shown as it is; whether it is
intended is being looked at in swarm-routing/Termite#260.
