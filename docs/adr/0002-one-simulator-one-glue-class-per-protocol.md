# 0002. One browser simulator, one glue class per protocol

- **Status:** accepted (2026-11-29, the maintainer's decision recorded on #377)
- **Date:** 2026-11-29
- **Issue:** #377 (for #13, epic #3; evidence in #372)

## Context

[ADR-0001](0001-the-site-builds-protocols-from-pinned-commits.md) item 4 left
the browser simulator inside AntHocNet's adapter "for now", to be extracted
into a protocol-neutral `site/sim/` when a second protocol needs it. #13 is
that second protocol, and the maintainer asked on 2026-11-28 for ARA,
BeeAdHoc, Termite and HOPNET to be playable in the same game shell, not in a
fork of it per protocol.

What is there today (`site/anthocnet/`, at `main` `638c778`):

- `src/sim.cpp` (965 lines) is one class, `World`, with one node type. About
  600 lines know nothing of AntHocNet: the seeded SplitMix64 streams, the
  event queue ordered by (time, sequence), six mobility kinds on
  `detSin`/`detCos`, four channels (disk, urban, ISL, mixed), the FIFO
  transmitter with MAC retries, attenuation and jamming zones, batteries, CBR
  flows and the event log. About 365 lines are AntHocNet's node: creating
  `AntRouterLogic`, carrying out its `RouteDecision`s, sending and receiving
  ants as `codec` bytes, the pending queue, and the hello, proactive and
  retry timers, which the host owns.
- `include/ahn_web/xray.h` and about 80 lines of `src/bindings.cpp`
  (`pheromone`, `destinations`, `distribution`, `getConfig`, `setConfig`,
  `decodeAnt`) are AntHocNet's; the other 250 lines of bindings are the
  world's. In `site/js/`, 43 references name pheromone, config or the X-ray.
- `src/scenarios.cpp` (448 lines) builds worlds and names no protocol.

What the four cores need from a host (read at each repository's `main`, built
natively and with Emscripten 4.0.10 without a change; #372):

| | Engine | Timers | Data on the air | The host must also |
|---|---|---|---|---|
| ARA | `Router`, ants out through a `Sink` | core, through `ITimerScheduler` | per hop, with a `DataKey` | report route failure for backtracking |
| BeeAdHoc | `Router`, scouts and swarms | core | source-routed, a `RouteTrailer` on the packet | provide `IEnergyProvider`; flush on `RouteReady` |
| Termite | `Router`, output through `IRouterOutput` | core | one 23-byte header on every frame | pass overheard frames in |
| HOPNET | `IntraZone` and `InterZone` | host (internal-ant period, repair, query) | a `DataHeader` | provide `ILinkState`; carry out `Outcome` |

swarm-core's `core/` has no router base class. The cores share its ports
(`IClock`, `IRng`, `ITimerScheduler`, `ILinkState`, `IEnergyProvider`,
`IRouterObserver`) and `RouteDecision`; the nearest common contract,
`INodeAdapter<Msg>` in its testbench, is test code templated on the message
type and covers control traffic only. So the seam cannot be taken from
upstream, and golden rule 10 says what it may not be: routing logic.

AntHocNet's CI fetches `site/anthocnet/` from this repository's `main` as its
`web/` (`tools/checks/fetch-site-web.sh`, ADR-0001 item 5) and runs parity
against every `core/` PR there. Whatever moves must keep that working.

## Decision

1. **The world becomes `site/sim/`; a protocol is a glue class.** `site/sim/`
   holds the neutral simulator (namespace `arena_sim`): streams, event queue,
   mobility, channels, transmitter, zones, batteries, flows, scenarios, the
   event log and its format. It includes no protocol header. Each protocol
   has `site/<protocol>/src/node.cpp`: one class implementing `IProtocolNode`
   below over that protocol's public `core/` headers. A glue class translates
   and carries out; it never chooses a next hop, scores a route or decides to
   drop, and it keeps no routing state of its own (rule 10). Queues the core
   expects its host to hold (AntHocNet's pending queue, HOPNET's) are the
   glue's, bounded by the core's own configured cap (rule 7).

2. **The interface.** The world drives a node through:

   ```cpp
   struct IProtocolNode {
       virtual void start() = 0;                               // arm what the core wants armed
       virtual void originate(const DataPacket&) = 0;          // a flow's packet, born here
       virtual void receive(int from, const Frame&, bool addressedToMe) = 0;
       virtual void txFailed(int to, const Frame&) = 0;        // MAC gave up
       virtual void linkLost(int neighbour) = 0;               // only where the channel reports it
       virtual void inspect(Inspector&) const = 0;             // read-only, for the UI
       virtual ~IProtocolNode() = default;
   };
   ```

   and a node acts through the host it was built with:

   ```cpp
   struct IHost {                                              // one per node
       virtual double now() const = 0;
       virtual double uniform() = 0;                           // this node's core stream
       virtual int uniformInt(int n) = 0;
       virtual TimerId schedule(double delay, std::function<void()>) = 0;
       virtual void cancel(TimerId) = 0;
       virtual void send(int to /* or kBroadcast */, Frame) = 0;
       virtual void deliver(const DataPacket&) = 0;            // reached its destination
       virtual void dropped(const DataPacket&, DropReason) = 0;
       virtual void routeChanged(int dest, int nextHop, bool added) = 0;  // log only
       virtual bool neighbourUp(int other) const = 0;          // ILinkState
       virtual double energyFraction() const = 0;              // NaN without a battery
       virtual bool kinematics(Kinematics&) const = 0;
   };
   ```

   A glue class adapts `IHost` to the ports its core takes (`IClock`, `IRng`,
   `ITimerScheduler`, ...). Timers are host events with their own sequence
   numbers, so a core-owned timer and a host-owned one order the same way on
   both builds. `receive` is called for every frame a node's radio decodes,
   with `addressedToMe` false for an overheard unicast; a glue that has no
   use for overhearing returns at once.

3. **A frame is bytes plus a class.** `Frame{bytes, kind}` with `kind` one of
   control or data, and for data the `DataPacket` it carries (flow, sequence,
   source, destination, created). The world never parses `bytes`: airtime
   comes from their length, the trace prints kind, length and a hash of the
   bytes, and the protocol's own decoder (item 7) turns them into words for
   the X-ray. A protocol whose data carries a header or a source route puts
   it in `bytes`.

4. **One WebAssembly module per protocol.** Each protocol links `site/sim/`,
   its glue and its `core/` (plus swarm-core `core/`) into
   `/<Protocol>/<protocol>.{js,wasm}`, with the same embind surface for the
   world and a protocol section for its inspectors. The shell loads the module
   of the page it is on. One module for all five would make every visitor
   download five cores and would tie five release trains to one size budget;
   `size-budget.json` gets a line per module instead.

5. **`protocols.lock` gains a line per protocol**, in ADR-0001's format; the
   site path is the repository's name (`/ARA/`, `/BeeAdHoc/`, `/Termite/`,
   `/HOPNET/`). swarm-core is not listed: each protocol's build reads the
   commit and tarball digest from that protocol's own `swarm-core.lock` at its
   pin, fetches that and verifies the digest, so no version is typed here and
   two protocols may sit on different swarm-core releases. A protocol is
   pinned at a release when the release's `core/` can play (Q3 on #372
   settles the two whose releases lag `main`). `release-sync.yml` already
   moves any pinned repository to its next release.

6. **Parity is per protocol, and the split has its own gate.** Each protocol
   has a trace runner over the same scenarios, seeds and interactions as
   AntHocNet's, built natively and with Emscripten, compared byte for byte in
   `pages.yml` on every PR (rule 11), with the same floor: every scenario
   delivers something. The split itself (moving the world to `site/sim/`,
   AntHocNet's node behind `IProtocolNode`) lands in PRs whose AntHocNet
   trace is byte-identical to the one before them, on seeds 1, 2, 7 and 42:
   the refactor changes no decision. The trace format changes (item 3's hash
   in place of AntHocNet's decoded fields) in a PR of its own, so "same
   decisions" and "new format" are never the same diff.

7. **What the UI may ask a protocol.** Through `inspect`, in neutral terms:
   for a node, its routes as `{destination, nextHop, weight in [0,1],
   label}` (pheromone for the ants, forager quality for BeeAdHoc, zone or
   inter-zone for HOPNET), its control-traffic counters by named type, and
   its tunables as a list of `{key, value, min, max}` read from the core's
   `Config`. Plus one module function, `decode(bytes)`, returning JSON for
   the X-ray. The overlays, the inspector panel and the X-ray render that
   contract; words for types and labels come from `i18n/<lang>.json` under a
   per-protocol key. No JS branches on a protocol's name to decide what a
   packet does.

   **Writing configuration.** Tunables are written per world, before
   `start()`, never per node and never while a world runs: one `Config` is
   shared by every node of a world, as `World::config()` is today. The
   module exposes `tunables()` (the list above, with each key's bounds and
   default, built by the glue from the core's `Config`) and
   `setTunable(key, value)`, which returns false and changes nothing for an
   unknown key, a value outside its bounds, or a started world. It replaces
   AntHocNet's `setConfig`/`getConfig` table in `bindings.cpp`; a link metric
   (`setLinkMetric`) is one more tunable with an enumerated value. A glue
   class lists only the keys its core documents as safe to change in a
   scenario (AntHocNet ADR-0019: worlds never change the rest). Who writes:
   the campaign's upgrades (AntHocNet only), the tuning bench, and the
   experiment page, which applies its `config` before `start()` for any
   protocol; Free play and the worlds use each core's defaults. Every value
   written is part of what the parity trace runs (item 6): a tunable a
   feature uses gets a traced world, as #376 did for the upgrades.

8. **Game modes.** Free play, the worlds, the experiment page and the X-ray
   are for every protocol. The campaign, its upgrades and the drills stay
   AntHocNet's: they teach AntHocNet mechanisms gated in AntHocNet's core
   (AntHocNet ADR-0019). Another protocol gets levels when its own
   repository has the mechanisms and the measured pages to link. Duel mode
   (#100) is what this seam makes possible; it is not part of #13.

9. **Layout and AntHocNet's CI.** `site/anthocnet/` keeps AntHocNet's glue,
   bindings section, tests and the game shell; the shell moves to a neutral
   path only after every protocol plays, in its own change. Because
   AntHocNet's `fetch-site-web.sh` copies `site/anthocnet/` only, the first
   split PR needs AntHocNet to fetch `site/sim/` too. Until that change is in
   AntHocNet (requested from the maintainer; this repository's sessions do
   not write there), `site/anthocnet/` carries a build-time copy step, not a
   second copy in git: `site/anthocnet/CMakeLists.txt` takes
   `-DARENA_SIM_DIR`, defaulting to `../sim`, and the overlay places
   `site/sim/` beside `web/`.

10. **Licensing.** `site/sim/` and every glue class are GPL-2.0-only, as the
    rest of `site/` (rule 13); `LICENSING.md` gets their rows in the PRs that
    create them. They include dual-licensed cores, the allowed direction
    (rule 2). Nothing written here, and nothing of AntHocNet's adapter, is
    offered to a dual-licensed protocol repository: a need there is stated
    to the maintainer as a requirement, never as a patch.

## Consequences

- A second protocol costs one glue class (250 to 400 lines by the estimates
  in #372), a CMake target, a lock line, a trace and a smoke; the world,
  the scenarios and the shell are shared.
- AntHocNet's parity trace is the regression test for the split, and stays
  the gate for AntHocNet's own `core/` PRs once its fetch script takes
  `site/sim/`.
- The world can no longer peek into a protocol (today `World::execute` reads
  `RouteDecision` directly); everything the UI shows comes through
  `inspect`, so a protocol that exposes less shows less.
- Overhearing and cancellable timers become host features every protocol
  pays for in event count; the trace grows.
- Five modules mean five size budgets and five parity runs in `pages.yml`;
  the Pages job gets longer (measure in the first protocol's PR, and split
  the job by protocol if it passes ten minutes).
- Ruled out: a protocol implemented in JS or in the glue, a shell forked per
  protocol, a vendored core, a typed swarm-core version.

## As built

What the code settled, where it differs from the sketch in item 2. The header
is `site/sim/include/arena_sim/world.h` (it was under `site/anthocnet/` until
step 17).

**Step 1 (the seam, inside `site/anthocnet/`).** `world.cpp` is the world and
includes no protocol header; `node.cpp` is AntHocNet's glue (`AntNode`), and
`ahn_web::World` is the world built with it, holding the `Config` and link
metric its nodes share. The AntHocNet trace is byte-identical to the one
before it on seeds 1, 2, 7 and 42 (item 6).

- **Only what a protocol uses is in the interface.** `IProtocolNode` has
  `start`, `originate`, `receive`, `txFailed` and `poweredOff`. `inspect`
  arrives with the UI contract (item 7), and `linkLost`, overheard frames
  (`addressedToMe`) and `cancel` with the first protocol that needs each.
  Overhearing will be opt-in per protocol: a reception the world schedules
  for a node that ignores it would still move the loss stream, so AntHocNet's
  trace would change.
- **`poweredOff()`** is new: the pending queue is the glue's, so the glue
  reports what it held as dropped when its node is switched off.
- **`IHost` gained** `id()`, `up()` (a timer still fires on a node that is
  off, so that the streams do not depend on when it was off; the glue skips
  its work and re-arms), `jitter()` (the node's timer stream, separate from
  the core's, as ns-3's `m_timerRng`), `scheduleAt(when)` beside
  `schedule(delay)` (an expiry computed as a time must not be rounded through
  `now + (when - now)`), and `queued()` for the log. `deliver(packet, from)`
  takes the node that handed the packet over, so that a protocol delivering
  later than it received still logs its sender. `neighbourUp` waits for
  HOPNET.
- **A data packet carries its hop limit** (`DataPacket::ttl`, decremented by
  the glue as an IP forwarder would), and a frame carries a **host-side tag**
  (`tagTime`, `tagNode`), as an ns-3 packet tag: it takes no airtime and the
  world never reads it. AntHocNet's glue keeps in it what its adapter always
  kept with a packet between hops (when it was first queued, and the hop it
  came from, for re-injection after a MAC failure).
- **A retry costs a hop** (#447, maintainer decision 2026-12-01, option A).
  The glue decrements `DataPacket::ttl` on every data send and drops at the
  limit, as ns-3's forward callback does: `Ipv4L3Protocol::IpForward` drops a
  packet at TTL <= 1 and decrements the rest
  (`src/internet/model/ipv4-l3-protocol.cc:1047`, `:1059` at ns-3.49, the
  release the adapters build on). After `txFailed()` the frame comes back as
  it failed, its decrement already taken, and a glue that retries sends it
  again with that TTL: the retry costs one more hop, so when the core picks a
  retry for a packet that failed with one hop left, the retry's send drops it
  (`Ttl`) instead of trying another neighbour. (A core that picks no retry
  drops it as it says, e.g. Termite's `NoRoute`, whatever the TTL.)
  That is what every ns-3 adapter does on a retry: AntHocNet's re-injects
  only above TTL 1 ("the retry costs one extra TTL decrement"), ARA's,
  Termite's and HOPNET's resend through swarm-adapter-ns3's
  `ResendData`/`ForwardData` with the failed header, which add nothing back.
  The retry's cost is what the game shares with the adapters, not every TTL:
  a source with a route sends its first hop at the full TTL in ns-3
  (`Ipv4L3Protocol::Send` takes the default or the socket's TTL, `:759`, and
  `BuildHeader` writes it, `:917`; only forwarding decrements),
  while a glue decrements on the source's send too, so a packet's hop limit in
  the game is one hop shorter. A hop restored in one glue alone would let one
  protocol's packets live longer than another's for a reason the site adds.
  BeeAdHoc does not retry.
- **The experiment page is every protocol's** (item 8, #432). A `Tunable`
  says its `kind` (`number`, `count` or `switch`, from the glue's knob table),
  and on a page without the bench (`PROTOCOL.features.bench`) the page builds
  its form from the module's `tunables()`, with their bounds, instead of
  AntHocNet's `config-fields.json`. Its CSV names the page's protocol and
  module; the ns-3 kit stays AntHocNet's (`features.kit`).
- **Until the trace format changes** (item 6, its own PR), a control frame
  carries the two numbers the log prints for it (`logA`, `logB`: AntHocNet's
  ant type and direction). No world decision reads them.

**Step 2 (what the UI may write and decode, item 7).** The module has
`tunables()`, `setTunable(key, value)` and `decode(bytes)`; AntHocNet's
`setConfig`, `getConfig`, `setLinkMetric` and `decodeAnt` are gone from the
bindings. The table of keys is the glue's (`kKnobs` in `node.cpp`), and the
pages write through one helper (`site/js/tunables.js`) that throws when the
module refuses. The trace is byte-identical again; its feature worlds write
through `setTunable`.

- **The core gives defaults, not bounds.** `core::Config` documents no range
  for a field, so each key's `min` and `max` are the glue's guard against a
  value with no meaning (a negative interval, a share outside [0, 1]), not a
  recommended range. The tuning bench keeps its slider ranges, which are
  narrower. A switch is a number bounded by 0 and 1 that takes only those two.
- **An enumerated tunable** (`linkMetric`) lists its `options`, the names in
  the core's registry, and its value is an index into them; the helper also
  takes the name.
- **Reading is the same list.** There is no `getTunable`: a page that wants
  one value reads it from `tunables()`.

**Step 3 (what the UI may read, item 7).** `IProtocolNode::inspect` reports
through `arena_sim::Inspector`, and the world's binding `inspect(node)`
returns it as `{held, routes, labels, counters}`. Free play's pheromone
overlay, its strongest-route line and the inspector panel read only that;
`site/js/protocol.js` holds what a page needs beyond it (the i18n key and the
API member behind each label). `test/inspect.test.mjs` checks that, for
AntHocNet, it is the core's own table, queue and sent ants on every node.

- **A route and a hint.** `route(destination, nextHop, weight, value,
  label)` is a next hop data may take, `weight` being the chance the protocol
  gives it for the next data packet (AntHocNet: the core's
  `nextHopDistribution`, not recomputed). `hint(...)` is an entry the
  protocol holds that data does not follow (AntHocNet's virtual pheromone);
  the binding gives it weight -1. The sketch had one kind of entry.
- **`value` beside `weight`.** The protocol's own number (the pheromone) is
  reported as it is: the map draws trails by it, as before, and the inspector
  shows it. A weight alone would have hidden what the game teaches.
- **`held` and counters.** The pending queue's length, and the control
  frames a node handed to its radio by the protocol's type name, counted by
  the glue for inspection only.
- **AntHocNet's own readers stay** (`pheromone`, `distribution`,
  `destinations`, `pendingCount`) for the modes that are AntHocNet's (item
  8): the missions, the campaign and the Workshop.

**Step 4 (the trace, items 3 and 6).** A frame's `logA`/`logB` are now its
`type` and `detail`: the protocol's words for the event log the UI draws
from, which the frames trace does not print. The trace runner has `--frames`:
each frame prints its length and an FNV-1a hash of its bytes in place of
what the protocol decoded. The default format is unchanged and still the
gate.

- **The hash found a difference the decisions had hidden** (#400): at the
  pinned AntHocNet the two builds hold pheromone values one unit in the last
  place apart, from a libm `pow` in the core's evaporation. The frames
  comparison is therefore reported, not gating, for AntHocNet until its pin
  carries the fix; then `--frames` becomes the only format. A second
  protocol's parity gates on it from its first PR.

**Step 5 (a second protocol behind the seam: ARA's trace).** `site/ara/` is
ARA's glue (`AraNode` over `ara::core::Router` at v0.3.0), its trace runner
and its parity script; `protocols.lock` has ARA's line, and `pages.yml` runs
its parity on every PR. The scenarios and the traced run are the world's now
(`arena_sim/scenarios.h`, `arena_sim/trace.h`), the same for both protocols;
AntHocNet's trace is byte-identical to the one before.

- **No `IHost::cancel`.** ARA's core cancels timers; the glue gives each
  timer a handle and runs a callback only while its handle is live, so the
  world needs no new call, and a node switched off drops every handle.
- **Two drop reasons** joined the world's: `NoRoute` (no trail and nothing
  held) and `Duplicate` (a loop the protocol cut).
- **ARA's marks are on the air.** DUPLICATE_ERROR and backtrack travel as one
  byte of the data frame (item 3), not as a tag.
- **The floor is per scenario, not per seed.** ARA holds no packet while it
  looks for a route, so in a world that is partitioned most of the time one
  seed can deliver nothing (vanet, seed 1); every scenario must deliver on
  some seed of the run.
- **`inspect()` reports no routes yet:** ARA's readers age the table they
  read (swarm-routing/ARA#346).
- **Item 6's "frames from the first PR" is reported, not gating,** for ARA
  as for AntHocNet, until a pin sits on a fixed swarm-core
  (swarm-routing/swarm-core#113, #400; the coordinator's direction,
  2026-11-29, recorded on #400).

**Step 6 (one module per protocol, item 4).** The world's embind surface is
`arena_sim/bindings.h` (`bindWorld()`: the class `ArenaWorld`, the base of
every protocol's `World`, with every world-level call); a protocol's
`bindings.cpp` adds its `World` (built by scenario name, its tunables) and
`decode`. AntHocNet's keeps its own readers; ARA's module is `ara.js` /
`ara.wasm` (`createARA`), tested in Node by `site/ara/test/module.test.mjs`,
which also proves that inspecting a world does not change it.

**Step 7 (a second protocol's page, items 7 and 8).** `/ARA/` is the game's
shell with ARA's `js/protocol.js`, module and words (`tools/protocol_page.py`).
The shell reads everything protocol-specific from `protocol.js`: the name, the
modes the page has, how a control frame is drawn, the legend, the X-ray's
layout, and an i18n scope, so a protocol's words sit in the same language
files under its own key and are read first. The shell's `index.html` marks
what is AntHocNet's (`<!--AHN-ONLY-->`); a protocol's page leaves those blocks
out, and the builder refuses a shell it no longer understands.

- **Free play only**, as item 8 says: no campaign, drills, bench or kit for
  ARA. No docs or API beside its page either, so no reader and no search.
  Since #334 and #437 the project's class docs and `docs/` are built beside
  the page (`/<Name>/api/`, `/<Name>/docs/`) and its footer links them
  (`<!--AHN-ONLY api-->`, `<!--AHN-ONLY docs-->`); the reader and the site
  search are still AntHocNet's (#35).
- **Offline, as the game (#436, the maintainer's option (a)).** Each page has
  its own service worker, the game's `sw.js` scoped to `/<Name>/`, with the
  page's own files and a cache of its own (`<name>-game-`, so no worker
  deletes another's), and its own web manifest (`<!--AHN-ONLY offline-->`).
  Its size report lists what is precached.
- **Trails follow the pinned core, not a switch here.** ARA's readers age
  the table they read, so its glue reports routes only through the core's
  const readers (swarm-routing/ARA#346), found at compile time; the module
  says whether it reports routes (`trails`), the page asks it, and the
  builder keeps the shell's `<!--AHN-ONLY trails-->` blocks when it does. At
  v0.3.0 there are none: the inspector says so and shows what the node sent.
  From v0.4.0, the pin since #411, the overlay, the strongest trail and the
  routes table appear with nothing changed on the site's side.
- **A chance the core does not hand over.** With ARA's statistical path
  selection on, the weight of a route is `phi(d, j) / sum_k phi(d, k)`, the
  rule in the core's `Config`, worked out in the glue for the inspector
  alone; with it off, the core's `peekNextHop` says which hop is taken.
- **The top bar's Play stays AntHocNet's game.** `/ARA/` is reached from ARA's
  project page. A chooser between playable protocols belongs with duel mode
  (#100).

**Step 8 (a third protocol behind the seam: BeeAdHoc's trace).** `site/beeadhoc/`
is BeeAdHoc's glue (`BeeNode` over `beeadhoc::core::Router`, pinned at a
commit of its `main`, Q3 on #372) and its trace runner. One script,
`tools/protocol_parity.sh <name> <checkout>`, is every protocol's parity now.

- **A source route travels in the frame** (item 3): a data frame's bytes are
  BeeAdHoc's own route trailer, encoded and decoded by its core.
- **The glue holds packets while a scout is out**, at most 64 per node, the
  oldest going first (rule 7); the core's `RouteReady` sends them and its
  `DiscardPending` drops them, as the ns-3 adapter's deferred queue does.
- **Energy is a port the world can answer**: the node's battery when the
  world gives it one, unknown otherwise.
- **A node switched off keeps its hive.** BeeAdHoc's core has no reset; its
  timers keep running while the node is off (the world sends nothing for it)
  and its foragers age out by their own lifetime.
- **The byte gate is on from the first PR.** BeeAdHoc's core calls no libm
  function and uses none of swarm-core's (#400), and its two builds agree on
  every frame's bytes on seeds 1, 2, 7 and 42.
- **`inspect()` reports no routes yet:** the forager store has no const way
  to list its foragers.

**Step 9 (BeeAdHoc's module, item 4).** `site/beeadhoc/src/bindings.cpp` builds
`beeadhoc.js` + `beeadhoc.wasm` (`createBeeAdHoc`) on the shared world surface
(`arena_sim/bindings.h`, item 4), with nothing added to that surface:

- **`decode(bytes)`** reads a scout or a swarm with the core's own
  `decodeScout` / `decodeSwarm` (`bee_web/xray.h`); the byte after the version
  tells them apart, as in BeeAdHoc's ns-3 adapter. The native runner prints
  the same JSON for the same bytes (`beeadhoc-web-trace --decode`), and
  `site/beeadhoc/test/module.test.mjs` compares the two on real messages of
  all three kinds.
- **`trails` is false**, so a page built on this module shows no routes
  table, as ARA's does at v0.3.0; it becomes true by the pin alone once
  BeeAdHoc's core can list its foragers.
- **`inspect()` is checked against the event log**: the scouts, backward
  scouts and swarms each node sent, by name, on three worlds.

**Step 10 (BeeAdHoc's page; the words leave the shell, item 8).**
`/BeeAdHoc/` is the game's shell with BeeAdHoc's module, built by the same
`tools/protocol_page.py`. What the second page changed for every protocol:

- **A protocol's words live beside it**: `site/<name>/site/i18n/<lang>.json`,
  no longer a key inside the shell's `i18n/<lang>.json`. The page builder puts
  them under `"<name>"` in the page's own copy of the language files (the
  scope `protocol.js` names), and refuses a language whose keys differ from
  English. AntHocNet's game downloads no other protocol's words: with ARA's
  and BeeAdHoc's in the shell it stood at its download budget (280 KB
  gzipped), and each further protocol would have raised it.
- **One page smoke**, `test/protocol-smoke.mjs <site> <Name>`, with what is
  the protocol's own (the names of its control messages, its X-ray's fields)
  in `site/<name>/test/page.mjs`. The X-ray check is now that the byte ranges
  cover exactly the length the page states.
- **How BeeAdHoc is drawn** uses the kinds the map already has: a forward
  scout as the ant that searches, a backward scout as the one that walks
  home, a swarm as the winged one. Foragers ride inside data packets and are
  not drawn apart. The page's words say bees, scouts and swarms where the
  shell says ants.

**Step 11 (BeeAdHoc's foragers in the inspector, item 7).** The pin moves to
BeeAdHoc `d740f5f` (swarm-routing/BeeAdHoc#304: `ForagerStore::forEach`, a
const enumeration), and `BeeNode::inspect` reports the foragers as routes with
the `Inspector` unchanged:

- **One route per destination, first hop and kind** (`own`, `foreign`): the
  value is the number of foragers that start with that hop.
- **The weight is the share of the foragers the core draws from** that start
  with that hop: its own, or the foreign ones when it holds none of its own,
  as `ForagerStore::take` documents its draw. As with ARA's statistical
  selection (step 7), it is a figure for the inspector, read by no decision;
  the draw stays the core's, and the page's note says what the column is.
- **`sourceRouted` in the page's descriptor.** A source-routed protocol has
  no entry at its relays, so the page's hop-by-hop "strongest route" cannot
  be traced: with `sourceRouted: true` the page hides that overlay's switch
  and its counter. A label may also say how many decimals its value shows
  (`digits`), so a count of foragers reads whole.
- **By the pin alone:** against a core without the reader, `kTrails` is
  false, no route is reported, and the page is the one of step 10.

**Step 12 (a fourth protocol behind the seam: Termite's trace; overhearing,
item 2).** `site/termite/` is `TermiteNode` over Termite's own `core/`
(`termite::core::Router`) at a `main` commit in `protocols.lock`, with its
trace runner and the parity gate (`tools/protocol_parity.sh termite`). What
it added to the seam:

- **A node may overhear.** Termite deposits pheromone from every frame it
  hears, addressed to it or not ([R05] §4.2.2; its ns-3 adapter hooks the
  device's promiscuous callback). `IProtocolNode` gains `overhears()`
  (false by default) and `overheard(from, frame)`; for a node that
  overhears, `World::transmit` also schedules a unicast's arrival at the
  sender's other neighbours, after the addressee's own draw and arrival, in
  node order, with the same loss rule. For a protocol whose nodes do not
  overhear, no event is scheduled and no random number drawn. Checked:
  AntHocNet's traces equal the ones before the change on seeds 1, 2, 7 and
  42 (120 s), and ARA's and BeeAdHoc's are the same with and without the
  code (seed 7, 60 s).
- **The arrival link travels with a data frame** (`Frame::tagNode`), for the
  core's `onUndelivered(sent, arrival)` when the MAC gives up on the hop.
- **The held packets are the core's:** it holds a packet by returning
  `Queue` and bounds how many (`Config::heldCapacity`); the glue keeps the
  world's packet beside the header the core holds it under and matches
  `release()`'s decisions by key, as the ns-3 adapter does.
- **Frames are reported, not gating,** naming swarm-routing/Termite#259: the
  core calls `std::exp` and `std::pow` itself. At the pin the two builds
  agree on every frame's bytes (the header carries no pheromone value).
- **`inspect()` reports no routes yet;** the core's const readers
  (`Router::table()`) are used when the module comes.

**Step 13 (Termite's module and page, items 4, 7 and 8).** `termite.js` +
`termite.wasm` on the shared world surface, and `/Termite/` in the game's
shell, built as the other two:

- **`decode(bytes)`** reads a header with the core's own `decodePacket`
  (`termite_web/xray.h`); the native runner prints the same JSON
  (`termite-web-trace --decode`), compared on real hellos, seeds, RREQs and
  RREPs by `site/termite/test/module.test.mjs`.
- **How Termite is drawn** uses the kinds the map has: a hello as the
  beacon, a route request as the one that searches, a route reply as the one
  that walks home, a seed as the winged one. The page's words say control
  packets and trails where the shell says ants.
- **No routes table yet.** Termite's chance for a next hop depends on the
  link the packet arrived on (eq. 4.3 leaves the arrival link out), so the
  `Inspector`'s single chance per next hop does not fit it. The next step
  for this page is a routes table without that column (the pheromone per
  neighbour, read through `Router::table()`), not a figure computed here.
- **The page shows the core as it is:** on a quiet field Termite delivers
  little at first (step 12's README note), and the world's blurb says so.

**Step 14 (Termite's pheromone in the inspector, item 7).**
`TermiteNode::inspect` reports every cell of the core's table
(`Router::table()`: `destinations()`, `forEach`) as a route, and the page
shows them without a chance:

- **`noChance` in the page's descriptor.** `Inspector::route`'s weight is
  the chance the protocol gives a hop; Termite's depends on the link the
  packet arrived on, so its glue passes 0 and its descriptor says
  `noChance`: the table has no "next data packet" column, a destination is
  routed when a cell is held, and the note under the table says why. No
  figure is computed in the site.
- **The page smoke takes a protocol's own pace** (`lateTrails` in
  `site/termite/test/page.mjs`): 30 s into a quiet field Termite has no
  end-to-end strongest trail yet, so the smoke requires the overlay's
  controls and the table, not a complete trail.

**Step 15 (a fifth protocol behind the seam: HOPNET's trace).** `site/hopnet/`
is `HopnetNode` over HOPNET's own `core/` at v0.3.0 (the maintainer's pin,
2026-11-29, #372), with its trace runner and the parity gate. The seam took
it as it stands:

- **Two core objects, one node.** HOPNET's core is an `IntraZone` and an
  `InterZone`; its ns-3 adapter carries out the `Outcome` each call returns
  (decisions in order, a repair timeout, a query delay, a route that became
  ready). The glue does the same, call for call.
- **It overhears** (step 12's addition) when the core's Config says so
  (`queryDetection` and `queryOverhearing`, its defaults): only ants, handed
  to `InterZone::overhear`.
- **Link state is a port the world does not answer:** no MAC queue, no
  service time. The core's own rule for an unknown service time applies
  (`Config::defaultHopTime`).
- **Frames are reported, not gating** (it selects through swarm-core:
  swarm-routing/swarm-core#113, #400). At the pin the two builds agree on
  every frame's bytes on seeds 1, 2, 7 and 42.

**Step 16 (HOPNET's module and page, items 4, 7 and 8).** `hopnet.js` +
`hopnet.wasm` on the shared world surface, and `/HOPNET/` in the game's
shell, built as the others:

- **`decode(bytes)`** reads an ant with the core's own `decode`
  (`hopnet_web/xray.h`); the ant's time is printed in whole microseconds, so
  the native runner (`hopnet-web-trace --decode`) and the module print the
  same digits, compared on real ants by `site/hopnet/test/module.test.mjs`.
- **How HOPNET is drawn** uses the kinds the map has: an internal forward
  ant as the winged one that keeps routes sampled, an external forward ant
  as the one that searches, a backward ant as the one that walks home, a
  notification ant as the repair ant, an error ant as the link-failure
  notice.
- **No routes table yet** (`trails` is false): the zone's table and the
  inter-zone routes have const readers; how the page shows two tables is the
  next step for this page.
- **With this, the four protocols of #13's order play in the browser**
  (ARA, BeeAdHoc, Termite, HOPNET), each from its own `core/` at a pin.

**Step 17 (the split: the world is `site/sim/`, items 1 and 9).** The world's
sources moved out of AntHocNet's adapter: `site/sim/include/arena_sim/`
(`world.h`, `scenarios.h`, `trace.h`, `bindings.h`) and `site/sim/src/`
(`world.cpp`, `scenarios.cpp`), with their history (`git mv`, no line
changed). Every protocol's build reads `../sim` from its own directory:

- **In this repository** `site/<name>/CMakeLists.txt` sets `SIM` to
  `../sim`, AntHocNet's included (`site/anthocnet/CMakeLists.txt`).
- **In the AntHocNet checkout** the adapter is `web/` and the world `sim/`
  beside it: `tools/build-site.sh` copies both, and AntHocNet's own CI
  fetches both from one site commit (`tools/checks/fetch-site-web.sh`,
  swarm-routing/AntHocNet#1295, which this step waited for). The adapter's
  CMake fails with a message naming the missing directory when `../sim` is
  not there.
- **Nothing a run prints changed:** AntHocNet's traces equal the baseline on
  seeds 1, 2, 7 and 42, and the other protocols' parity passes in its CI
  form.

**The byte gate (item 6), 2026-12-25.** `pages.yml` runs both parity scripts
with `FRAMES_GATE=1` for all five protocols, so the steps above that say the
frames are "reported, not gating" describe the time before this. At the pins
(AntHocNet v2.10.0, ARA v1.0.0, BeeAdHoc v0.4.0, Termite v0.2.0, HOPNET
v0.3.0) each frame's length and 32-bit FNV-1a hash match on seeds 1, 2, 7 and
42 over 120 s (#400, #501): a digest, so two different frames could in
principle share one. HOPNET v0.3.0 is still on swarm-core v2.1.1, before the fix of
swarm-routing/swarm-core#113. The decision trace stays beside the frames: it
prints what the protocol decoded, which reads better when a run fails.
