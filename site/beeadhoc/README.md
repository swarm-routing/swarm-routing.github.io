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
| `src/trace_main.cpp` | `beeadhoc-web-trace`: every built-in scenario, the same seeds and interactions as AntHocNet's runner |
| `CMakeLists.txt` | the two builds; the world's sources come from `../anthocnet/` until they move to `site/sim/` |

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

## What is not here yet

- **A module and a page.** They follow, as ARA's did.
- **Routes in the inspector.** `inspect()` reports the packets held and the
  scouts and swarms sent. The forager store has no const way to list its
  foragers (`size()` and `count()` need the destination and say nothing of
  the first hop).

## Run it

```bash
tools/build-site.sh build/site        # fetches BeeAdHoc at the pin into build/src/BeeAdHoc
source /path/to/emsdk/emsdk_env.sh
FRAMES_GATE=1 tools/protocol_parity.sh beeadhoc build/src/BeeAdHoc 120 "1 2 7 42"
```

BeeAdHoc's core calls no libm function and uses none of swarm-core's, so its
two builds must agree on every frame's bytes (`FRAMES_GATE=1`), not only on
what they decide (#400).
