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
| `CMakeLists.txt` | the two builds; the world's sources come from `../anthocnet/` until they move to `site/sim/` |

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

## What is not here yet

- **A module and a page.** They follow, as the other protocols' did.
- **Routes in the inspector.** `inspect()` reports the packets waiting and
  the ants sent by type. The tables have const readers
  (`IntraZone::table()`, `InterZone::table()`).

## Parity

```bash
source /path/to/emsdk/emsdk_env.sh    # emsdk 4.0.10; the build's other needs: docs/development.md
tools/build-site.sh build/site        # fetches HOPNET at the pin into build/src/HOPNET
tools/protocol_parity.sh hopnet build/src/HOPNET 120 "1 2 7 42"
```

The decision trace is the gate. HOPNET's core calls no libm function of its
own, but it selects next hops through swarm-core, whose power is rounded
differently by glibc and Emscripten (swarm-routing/swarm-core#113, #400), so a
difference in the frames' bytes is reported, not gating. At this pin the two
builds agree on every frame's bytes on seeds 1, 2, 7 and 42.
