// Copyright (c) 2026 Daniel Joppi (https://github.com/swarm-routing)
// Copyright (C) 2026 Daniel Henrique Joppi
// SPDX-License-Identifier: GPL-2.0-only

/**
 * The browser simulator's world (#544, AntHocNet ADR-0021; this site's
 * ADR-0002): the clock, the seeded streams, the event queue, mobility, a
 * radio, batteries, traffic and the event log. It names no protocol and
 * includes no protocol header. A protocol takes part as one IProtocolNode per
 * node (a glue class over that protocol's own core/), built by the factory the
 * World is given; the node acts through the IHost it was built with. The world
 * carries frames it never parses, and it never decides a route.
 *
 * The radio is a *teaching* model: unit disk (optionally cut by buildings,
 * or a fixed ISL adjacency), a FIFO transmitter per node with a fixed bit
 * rate, and a MAC transmit-failure report when a unicast's receiver is out of
 * range. It is not ns-3 and nothing measured on it is a benchmark number.
 *
 * Everything here is plain C++23, so the same sources build natively and with
 * Emscripten; the native-vs-WASM decision-trace parity test
 * (web/test/parity.sh) holds the two builds byte-identical.
 */
#ifndef ARENA_SIM_WORLD_H
#define ARENA_SIM_WORLD_H

#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <queue>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace arena_sim {

/// SplitMix64: tiny, portable, and bit-identical on every platform (integer
/// arithmetic only; the double is an exact 53-bit scaling).
class SplitMix64 {
public:
    /// A stream starting from `seed` (every seed is valid).
    explicit SplitMix64(std::uint64_t seed) : state_(seed) {}
    /// Next raw 64-bit value.
    std::uint64_t next();
    /// Uniform double in [0, 1), from the top 53 bits.
    double uniform();
    /// Uniform double in [lo, hi).
    double uniform(double lo, double hi) { return lo + (hi - lo) * uniform(); }
    /// Uniform integer in [0, n); 0 when n <= 0.
    int uniformInt(int n);

private:
    std::uint64_t state_;
};

/// A position in metres (z = altitude; 0 on planar worlds).
struct Vec3 {
    double x = 0;  ///< east
    double y = 0;  ///< north
    double z = 0;  ///< up
};

/// One straight leg of a node's trajectory: p0 at t0 to p1 at t1.
struct Leg {
    double t0;  ///< start time (s)
    double t1;  ///< end time (s); 1e18 = forever
    Vec3 p0;    ///< position at t0
    Vec3 p1;    ///< position at t1 (linear in between)
};

/// How a node moves. Values are part of the JS API (setMobility's `kind`).
enum class MobilityKind {
    Static,          ///< never moves (until dragged)
    RandomWaypoint,  ///< straight legs to uniform waypoints, optional pause
    GaussMarkov,     ///< correlated speed and heading, 1 s steps, optionally 3-D
    Manhattan,       ///< street grid: straight 0.5, left/right 0.25 at each corner
    Orbit,           ///< circular orbit around the field's centre (satellites)
    Route,           ///< #575: a fixed route (a bus line): waypoint to waypoint, looping
};

/// A node's mobility model and its parameters.
struct Mobility {
    MobilityKind kind = MobilityKind::Static;  ///< which model
    double speedMin = 1;                       ///< RWP / Manhattan: leg speed lower bound (m/s)
    double speedMax = 10;                      ///< RWP / Manhattan: leg speed upper bound (m/s)
    double pause = 0;                          ///< RWP: pause at each waypoint (s)
    double gmMeanSpeed = 10;                   ///< Gauss-Markov: mean speed (m/s)
    double gmAlpha = 0.85;    ///< Gauss-Markov: memory (0 = random walk, 1 = straight line)
    bool threeD = false;      ///< Gauss-Markov: also move in z
    double orbitRadius = 0;   ///< Orbit: distance from the field's centre (m)
    double orbitInc = 0;      ///< Orbit: inclination (rad)
    double orbitRaan = 0;     ///< Orbit: right ascension of the ascending node (rad)
    double orbitPhase = 0;    ///< Orbit: argument of latitude at t = 0 (rad)
    double orbitRate = 0;     ///< Orbit: angular speed (rad/s)
    std::vector<Vec3> route;  ///< Route: waypoints, driven in order at speedMin, looping
};

/// sin / cos from arithmetic only (range reduction + Taylor series), so the
/// native and WASM builds compute bit-identical orbits: libm's transcendental
/// functions are not guaranteed to round the same on both.
double detSin(double x);
double detCos(double x);

/// Where an Orbit puts a node at time t (centre = the field's centre, z = 0).
Vec3 orbitPosition(const Mobility& m, const Vec3& centre, double t);

/// Which link rule the teaching radio uses.
enum class ChannelKind {
    Disk,   ///< linked iff within range()
    Urban,  ///< within range() and no building on the line of sight
    Isl,    ///< linked iff an inter-satellite link was added (and not cut)
    Mixed,  ///< #582: ground, air and space in one world (see setMixedChannel)
};

/// Event kinds of the log the front end animates and the parity test diffs.
/// Append only: the JS front end and the trace format index these numerically.
enum class Ev : int {
    TxAnt = 1,      ///< node -> peer (-1 = broadcast); a=AntType, b=dir, v=arrival time
    RxAnt = 2,      ///< node received from peer; a=AntType, b=dir
    TxData = 3,     ///< node -> peer; a=flow, b=seq, v=arrival time
    Deliver = 4,    ///< node = destination; a=flow, b=seq, v=end-to-end delay
    Drop = 5,       ///< node; a=flow, b=seq, peer=DropReason
    RouteAdd = 6,   ///< node; peer=next hop, a=destination
    RouteDel = 7,   ///< node; peer=next hop, a=destination
    Queue = 8,      ///< node; a=flow, b=seq, peer=destination
    TxFail = 9,     ///< node -> peer unicast failed (out of range)
    NodeDown = 10,  ///< node switched off
    NodeUp = 11,    ///< node switched on
};

/// Why a data packet was lost (the `peer` field of an Ev::Drop event).
enum class DropReason : int {
    Ttl = 1,            ///< hop limit reached (a loop)
    QueueTimeout = 2,   ///< waited QueueTimeout (3 s) for a route, or queue full
    HoldCap = 3,        ///< a reconvergence hold outlived ReconvHoldCap (200 ms)
    RepairDiscard = 4,  ///< a local repair expired: the core's DiscardPending
    NodeOff = 5,        ///< the holding or receiving node was switched off
    NoRoute = 6,        ///< no route, and the protocol holds no packet for one (ARA)
    Duplicate = 7,      ///< seen before: a loop the protocol cut (ARA's DUPLICATE_ERROR)
};

/// One entry of the event log (see Ev for what each field means per kind).
struct LogEvent {
    double t;  ///< simulated time (s)
    Ev kind;   ///< what happened
    int node;  ///< where it happened
    int peer;  ///< the other node, -1 for broadcast, or a DropReason
    int a;     ///< kind-specific (the protocol's control type, flow, destination)
    int b;     ///< kind-specific (the protocol's control detail, sequence number)
    double v;  ///< kind-specific (arrival time, end-to-end delay)
    /// A frame on the air (TxAnt, RxAnt, TxData): the length of its bytes and
    /// their FNV-1a hash. The parity trace prints these for a control frame
    /// in place of `a` and `b`, which are the protocol's words for the UI.
    std::uint32_t length = 0;
    std::uint32_t digest = 0;
};

/// A constant-bit-rate data flow and its running totals.
struct Flow {
    int src;              ///< source node
    int dst;              ///< destination node
    double rate;          ///< packets per second
    double start;         ///< first packet (s)
    double stop;          ///< no packets after this (s)
    int sent = 0;         ///< packets originated
    int delivered = 0;    ///< packets that reached dst
    double delaySum = 0;  ///< sum of end-to-end delays of delivered packets (s)
};

/// A flow's data packet: what the world knows of it, on every hop.
struct DataPacket {
    int flow = 0;        ///< index of its Flow
    int seq = 0;         ///< sequence number within the flow
    int src = 0;         ///< source node
    int dst = 0;         ///< destination node
    double created = 0;  ///< when the source originated it (s)
    /// Hop limit left. The glue decrements it on every data send, before the
    /// frame goes out, and drops the packet (DropReason::Ttl) when it would
    /// reach 0, as ns-3's forward callback does (Ipv4L3Protocol::IpForward,
    /// src/internet/model/ipv4-l3-protocol.cc:1047 drop at TTL <= 1, :1059
    /// decrement, ns-3.49); the source's send decrements too, where ns-3 sends
    /// the first hop at the full TTL (ADR-0002). A retry after txFailed() sends the packet as the
    /// failed frame left it, so it costs one more hop: the ns-3 adapters
    /// resend through that same callback with the failed header and add
    /// nothing back (#447, option A). Never restore the hop in one glue alone.
    int ttl = 0;
};

/// What a frame is, to the radio and the log. The world reads nothing else.
enum class FrameKind { Control, Data };

/// A frame on the air: bytes the world never parses, plus its class.
struct Frame {
    FrameKind kind = FrameKind::Control;  ///< control traffic or a flow's data
    /// What the protocol puts on the air. Airtime is their length plus
    /// kIpUdpBytes, and for data plus the kPayloadBytes of payload.
    std::vector<std::uint8_t> bytes;
    DataPacket data;  ///< kind == Data: the packet this frame carries
    /// The protocol's own type and one detail of a control frame, set by the
    /// glue for the event log the UI draws from (Ev::TxAnt, Ev::RxAnt: a, b).
    /// No world decision reads them, and the parity trace does not print
    /// them: it prints the length and a hash of `bytes` (ADR-0002 item 3).
    int type = 0, detail = 0;
    /// A host-side tag, as an ns-3 packet tag: it travels with the frame, takes
    /// no airtime, and the world never reads it. The glue's, for what its
    /// adapter keeps with a packet between hops.
    double tagTime = 0;
    int tagNode = -1;
};

/// Where a node is and how it moves, for a core that asks (IHost::kinematics).
struct Kinematics {
    double x = 0, y = 0, z = 0;     ///< position (m)
    double vx = 0, vy = 0, vz = 0;  ///< velocity (m/s)
};

/// IHost::send's `to` for a broadcast.
constexpr int kBroadcast = -1;

/// What a protocol node may ask of the world (ADR-0002 item 2). One per node.
struct IHost {
    /// This node's address (its index in the World).
    virtual int id() const = 0;
    /// Simulated time (s).
    virtual double now() const = 0;
    /// Whether this node is switched on. A timer still fires on a node that is
    /// off: the glue skips its work and re-arms, so the streams do not depend
    /// on when a node was off.
    virtual bool up() const = 0;
    /// This node's core stream: uniform in [0, 1), independent of every other node's.
    virtual double uniform() = 0;
    /// The core stream: uniform integer in [0, n).
    virtual int uniformInt(int n) = 0;
    /// This node's timer stream (as ns-3's m_timerRng): uniform in [0, 1).
    /// Separate from the core's, so jittering a timer never moves a core draw.
    virtual double jitter() = 0;
    /// Run `fn` after `delay` seconds. Timers are world events with their own
    /// sequence number: two due at the same time run in the order they were armed.
    virtual void schedule(double delay, std::function<void()> fn) = 0;
    /// Run `fn` at simulated time `when` (exactly: no now() + delay rounding).
    virtual void scheduleAt(double when, std::function<void()> fn) = 0;
    /// Put a frame on this node's FIFO transmitter: to `to`, or kBroadcast.
    virtual void send(int to, Frame frame) = 0;
    /// A data packet reached its destination here, handed over by `from`:
    /// counts it and logs it. `from` is passed, not remembered by the world, so
    /// a protocol that delivers later than it received still names its sender.
    virtual void deliver(const DataPacket& p, int from) = 0;
    /// A data packet was lost here: `reason` is a DropReason. Log only.
    virtual void dropped(const DataPacket& p, DropReason reason) = 0;
    /// A data packet is held here waiting for a route. Log only.
    virtual void queued(const DataPacket& p) = 0;
    /// A route changed. Log only.
    virtual void routeChanged(int dest, int nextHop, bool added) = 0;
    /// The battery's residual fraction in [0, 1]; NaN without a battery.
    virtual double energyFraction() const = 0;
    /// Position and the current leg's velocity; always known in the browser.
    virtual bool kinematics(Kinematics& out) const = 0;

protected:
    ~IHost() = default;
};

/// What a node's protocol tells the UI, in terms no protocol owns (ADR-0002
/// item 7). `label` and `type` are the protocol's own short names (the words
/// shown come from the site's i18n files under a per-protocol key); `value`
/// is the protocol's own number, shown as it is.
struct Inspector {
    /// A next hop data may take to `destination`: `weight`, in [0, 1], is
    /// the chance the protocol gives it for the next data packet; 0 from a
    /// protocol that states no single chance per hop (its page's descriptor
    /// says `noChance`, and the column is not shown).
    virtual void route(int destination, int nextHop, double weight, double value,
                       const char* label) = 0;
    /// An entry the protocol holds toward `destination` that data does not
    /// follow (AntHocNet's virtual pheromone).
    virtual void hint(int destination, int nextHop, double value, const char* label) = 0;
    /// Data packets the node holds waiting for a route.
    virtual void held(int packets) = 0;
    /// Control frames this node has sent so far, by the protocol's own type.
    virtual void counter(const char* type, std::uint64_t sent) = 0;

protected:
    ~Inspector() = default;
};

/// One protocol's node (ADR-0002 item 2): a glue class over that protocol's
/// own core/. It translates and carries out; it never chooses a next hop,
/// scores a route or decides to drop, and it keeps no routing state of its own.
struct IProtocolNode {
    /// Arm what the core wants armed. Called once, when the node joins a
    /// started world.
    virtual void start() = 0;
    /// A flow's packet, born at this node (which is switched on).
    virtual void originate(const DataPacket& p) = 0;
    /// A frame this node's radio decoded, sent by `from`. Not called on a node
    /// that is off.
    virtual void receive(int from, const Frame& frame) = 0;
    /// The MAC gave up on a unicast to `to`. Not called on a node that is off.
    virtual void txFailed(int to, const Frame& frame) = 0;
    /// Whether this node reads frames addressed to others (promiscuous
    /// reception). Only for a node that says so does the world carry a
    /// unicast to the sender's other neighbours: for every other protocol no
    /// event is scheduled and no random number drawn, so its runs are the
    /// same with or without this.
    virtual bool overhears() const { return false; }
    /// A unicast from `from` to another node, heard by this one (which is
    /// switched on and overhears()). Nothing is to be forwarded or delivered.
    virtual void overheard(int /*from*/, const Frame& /*frame*/) {}
    /// This node was switched off: report every packet it holds as dropped
    /// (DropReason::NodeOff) and forget them.
    virtual void poweredOff() = 0;
    /// Report what this node holds, read-only, for the UI (ADR-0002 item 7).
    /// Never called from a decision: nothing here may change the node.
    virtual void inspect(Inspector& out) const = 0;
    virtual ~IProtocolNode() = default;
};

/// One setting a protocol lets a scenario change (ADR-0002 item 7), as its
/// glue lists it from the core's Config. `options` names the values of an
/// enumerated setting (then `value` is an index into it); it is empty for a
/// number, and a switch is a number with min 0 and max 1.
struct Tunable {
    std::string key;
    double value;     ///< as the world stands now
    double fallback;  ///< the core's default
    double min;       ///< the bounds a written value is checked against
    double max;
    std::vector<std::string> options;
    /// What a value is, for a page that builds a form from the list (#432):
    /// "number", "count" (a whole number) or "switch" (0 or 1); "" when the
    /// glue does not say.
    std::string kind = {};
};

/// Builds the protocol node of the world's node that `host` stands for.
using NodeFactory = std::function<std::unique_ptr<IProtocolNode>(IHost& host)>;

class World;

/// One node of the world: its streams, mobility, radio and battery, and the
/// IHost its protocol node acts through.
class Node final : public IHost {
public:
    /// Created by World::addNode(); `seed` derives the node's streams.
    Node(World& w, int id, std::uint64_t seed);

    int id() const override { return id_; }
    double now() const override;
    bool up() const override { return up_; }
    double uniform() override { return rng_.uniform(); }
    int uniformInt(int n) override { return rng_.uniformInt(n); }
    double jitter() override { return timerRng_.uniform(); }
    void schedule(double delay, std::function<void()> fn) override;
    void scheduleAt(double when, std::function<void()> fn) override;
    void send(int to, Frame frame) override;
    void deliver(const DataPacket& p, int from) override;
    void dropped(const DataPacket& p, DropReason reason) override;
    void queued(const DataPacket& p) override;
    void routeChanged(int dest, int nextHop, bool added) override;
    double energyFraction() const override;
    bool kinematics(Kinematics& out) const override;

private:
    friend class World;

    World& w_;
    int id_;
    SplitMix64 rng_;       ///< the protocol core's stream
    SplitMix64 timerRng_;  ///< timer jitter (as ns-3's m_timerRng)
    // Mobility is generated lazily but from a per-node stream, so a node's
    // trajectory never depends on when (or whether) another node was queried.
    mutable SplitMix64 mobRng_;
    mutable double gmSpeed_ = 0;
    mutable Vec3 gmDir_{1, 0, 0};
    mutable int mhDir_ = 0;
    mutable bool rwpPaused_ = false;
    std::unique_ptr<IProtocolNode> proto_;  ///< the protocol's node (after World::start())
    bool up_ = true;
    double range_ = -1;     ///< own radio range (#568); < 0 = the world's
    double busyUntil_ = 0;  ///< FIFO transmitter
    Mobility mob_;
    mutable std::vector<Leg> legs_;
    mutable std::size_t routeIdx_ = 0;  ///< Route: the waypoint the current leg ends at
    double battery0_ = -1;              ///< #575: initial energy (J); < 0 = no battery
    double battery_ = 0;                ///< energy left (J)
    double batteryAt_ = 0;              ///< when battery_ was last brought up to date
    double groundMinSinEl_ = 2;         ///< #575: sin(min elevation); > 1 = not a ground station
    bool satellite_ = false;            ///< #582: a satellite on the Mixed channel
};

/// The whole simulation: nodes, radio, mobility, traffic and the event queue.
class World {
public:
    /// An empty world; `seed` derives every random stream in it, and
    /// `factory` builds each node's protocol node when the world starts (and
    /// at once for a node added to a started world).
    World(std::uint64_t seed, NodeFactory factory);
    virtual ~World() = default;

    // --- scenario construction (before start()) ---------------------------
    /// Field size in metres (z > 0 enables altitude).
    void setArea(double x, double y, double z);
    /// Unit-disk links of radius `range` metres.
    void setDiskChannel(double range);
    /// Unit disk cut by the buildings of a blocksX x blocksY street grid.
    void setUrbanChannel(double range, int blocksX, int blocksY, double streetWidth);
    /// Links only where addIslLink() says, delay tracking distance.
    void setIslChannel();
    /// Add an inter-satellite link (ChannelKind::Isl, Mixed).
    void addIslLink(int a, int b);
    /// #582: ground, air and space nodes in one world. Satellites (see
    /// setSatellite) link only by their ISLs and to the ground stations that
    /// see them; every other pair links by the disk rule, in 3-D, with the
    /// world range `range` for nodes without their own. Unlike the Isl
    /// channel, a ground station also links to its neighbours by the disk
    /// rule (a HAPS holds both its ring and its uplink). Every link's delay is
    /// its length at the speed of light.
    void setMixedChannel(double range);
    /// #582: mark `node` as a satellite on the Mixed channel.
    void setSatellite(int node);
    /// Transmitter bit rate (default 2 Mbit/s).
    void setBitrate(double bps) { bitrate_ = bps; }
    /// Independent per-reception loss probability (default 0).
    void setLossProbability(double p) { loss_ = p; }
    /// Add a node at (x, y, z); returns its address.
    int addNode(double x, double y, double z);
    /// Give `node` its own radio range in metres (#568: a device class). On
    /// the disk and urban channels two nodes link iff they are within
    /// min(range_a, range_b). A node never given one uses the world range(),
    /// so every existing world is unchanged.
    void setNodeRange(int node, double range);
    /// `node`'s radio range: its own, else the world range().
    /// Give `node` a mobility model, from now() on and from where it is now
    /// (Manhattan snaps it to the nearest intersection; a Route starts at its
    /// first waypoint, an Orbit where the orbit is at now()).
    void setMobility(int node, const Mobility& m);
    /// #575: inside the polygon `xy` (x0, y0, x1, y1, ...) and below `top`
    /// metres, radio range is scaled by `factor` (a canopy, rubble: a drone
    /// above the trees is not in it). A link uses each end's own scaled
    /// range; where zones overlap the smallest factor applies.
    void addAttenuationZone(const std::vector<double>& xy, double factor, double top = 30);
    /// #575: give `node` a battery of `joules`. It drains at kIdleW all the
    /// time and kTxW while transmitting, and the node switches off when it is
    /// empty. Accounting only: it never touches a routing decision.
    void setBattery(int node, double joules);
    /// #575: energy left in `node`'s battery (J), or -1 without one.
    double batteryLeft(int node);
    /// #575: make `node` a ground station on the satellite (Isl) channel. It
    /// links to any satellite at least `minElevationDeg` above its horizon,
    /// the horizon being the plane normal to the Earth's radius through it
    /// (the Earth's centre is the field's centre, as for orbits).
    void setGroundStation(int node, double minElevationDeg);
    /// #582: a jamming zone. While from <= t < until, any disk or urban link
    /// with an end inside the polygon `xy` (x0, y0, x1, y1, ...), or crossing
    /// it, fails. The polygon moves at (vx, vy) m/s from `from` on (a fire
    /// front); (0, 0) holds it still (a jammer). It covers every altitude.
    /// Satellite links are never jammed.
    void addJammingZone(const std::vector<double>& xy, double from, double until, double vx = 0,
                        double vy = 0);
    /// #582: a scripted event -- switch `node` off (up = false) or back on at
    /// simulated time t (an aftershock, a device restored), as setNodeUp.
    void scheduleNodeUp(int node, double t, bool up);
    /// Add a CBR flow; returns its index.
    int addFlow(int src, int dst, double rate, double start, double stop);

    /// Build the nodes' protocol nodes, start them, and arm the flows.
    void start();
    /// Whether start() has run.
    bool started() const { return started_; }

    // --- running ----------------------------------------------------------
    /// Process every event up to simulated time `t` (starts if needed).
    void advanceTo(double t);
    /// Current simulated time (s).
    double now() const { return now_; }
    /// The seed this world was built from.
    std::uint64_t seed() const { return seed_; }

    // --- interaction (any time) -------------------------------------------
    /// Drag `node` to (x, y, z) and pin it there (it stops moving).
    void moveNode(int node, double x, double y, double z);
    /// Switch `node` off (its held packets are dropped) or back on.
    void setNodeUp(int node, bool up);
    /// Remove an inter-satellite link.
    void cutIslLink(int a, int b);

    // --- inspection (read-only) -------------------------------------------
    /// Number of nodes.
    int nodeCount() const { return static_cast<int>(nodes_.size()); }
    /// Where `node` is now.
    Vec3 position(int node) const { return positionAt(node, now_); }
    /// Whether `node` is switched on.
    bool nodeUp(int node) const { return nodes_[node]->up_; }
    /// Whether a and b can hear each other now.
    bool linkUp(int a, int b) const { return linkUpAt(a, b, now_); }
    /// Node `i`'s protocol node (for a protocol's own read-only inspection);
    /// nullptr before start().
    const IProtocolNode* protocol(int i) const { return nodes_[i]->proto_.get(); }
    /// The flows and their running totals.
    const std::vector<Flow>& flows() const { return flows_; }
    /// Events since the last clearLog().
    const std::vector<LogEvent>& log() const { return log_; }
    /// Forget the logged events (the front end drains them every frame).
    void clearLog() { log_.clear(); }
    /// Control-frame transmissions so far (control overhead).
    std::uint64_t antTransmissions() const { return antTx_; }
    /// The same count by the protocol's own ant type (Frame::type): which of
    /// them are hellos is the protocol's to say, not the world's (#112).
    const std::map<int, std::uint64_t>& antTransmissionsByType() const { return antTxByType_; }
    /// X-ray (#637): how many control transmissions the ring keeps.
    static constexpr std::size_t kXrayRing = 512;
    /// X-ray (#637): the bytes of control transmission `id` -- the id-th
    /// TxAnt event since start(), from 0 -- if it is among the last
    /// kXrayRing; else empty. A copy kept for inspection: no decision reads it.
    const std::vector<std::uint8_t>& antBytes(std::uint64_t id) const;
    /// Street grid blocks along x (Urban).
    int urbanBlocksX() const { return blocksX_; }
    /// Street grid blocks along y (Urban).
    int urbanBlocksY() const { return blocksY_; }
    /// Street width in metres (Urban).
    double streetWidth() const { return streetWidth_; }
    /// Radio range in metres (Disk, Urban).
    double range() const { return range_; }
    double nodeRange(int node) const;
    /// The link rule in use.
    ChannelKind channel() const { return channel_; }
    /// #575: the attenuation zones as [factor, n, x0, y0, ... x(n-1), y(n-1), ...].
    std::vector<double> zonesFlat() const;
    /// #582: the jamming zones active now, where they are now, as
    /// [n, x0, y0, ... x(n-1), y(n-1), ...].
    std::vector<double> jamZonesFlat() const;
    /// Field size in metres.
    Vec3 area() const { return area_; }

    /// One trace line per logged event (the parity format): time, kind, node,
    /// peer, a, b, v. With `frames` (ADR-0002 item 3) nothing a protocol
    /// decoded is printed for a frame: a control frame prints
    /// `len=<bytes> hash=<FNV-1a, 8 hex>` in place of `a b`, and a data
    /// frame ends with its own `len=` and `hash=`, so two builds agree only
    /// if every byte they put on the air is the same.
    static std::string formatEvent(const LogEvent& e, bool frames = false);

private:
    friend class Node;
    struct Scheduled {
        double t;
        std::uint64_t seq;
        std::function<void()> fn;
    };
    struct Later {
        bool operator()(const Scheduled& a, const Scheduled& b) const {
            return a.t > b.t || (a.t == b.t && a.seq > b.seq);
        }
    };

    void schedule(double t, std::function<void()> fn);
    /// Log one event; `frame` is the frame on the air, for the events that have one.
    void emit(double t, Ev kind, int node, int peer, int a, int b, double v,
              const Frame* frame = nullptr);

    // mobility
    void extendLegs(Node& n, double until) const;
    /// End `node`'s trajectory at now(), keeping its past: events in flight may still read it.
    void endLegsNow(int node);
    Vec3 positionAt(int node, double t) const;
    /// Velocity (m/s) of the leg covering t: zero when paused or pinned.
    Vec3 velocityAt(int node, double t) const;
    bool linkUpAt(int a, int b, double t) const;
    bool lineOfSight(const Vec3& a, const Vec3& b) const;

    // traffic
    void flowTick(int flow);

    // the radio: a node's frames, out and in
    void join(Node& n);
    void transmit(Node& n, int to, Frame frame);
    void arrive(int node, int from, const Frame& frame);
    double txDuration(std::size_t bytes) const { return bytes * 8.0 / bitrate_; }
    double propagation(int a, int b, double t) const;

    SplitMix64 lossRng_;  ///< channel loss draws only
    std::uint64_t seed_;
    NodeFactory factory_;
    Vec3 area_{1000, 1000, 0};
    ChannelKind channel_ = ChannelKind::Disk;
    double range_ = 250;
    int blocksX_ = 4, blocksY_ = 4;
    double streetWidth_ = 20;
    std::set<std::pair<int, int>> isl_;
    double bitrate_ = 2e6;
    double loss_ = 0;
    std::vector<std::unique_ptr<Node>> nodes_;
    std::vector<Flow> flows_;
    std::priority_queue<Scheduled, std::vector<Scheduled>, Later> events_;
    std::uint64_t seq_ = 0;
    double now_ = 0;
    bool started_ = false;
    std::vector<LogEvent> log_;
    std::uint64_t antTx_ = 0;
    std::map<int, std::uint64_t> antTxByType_;
    std::deque<std::pair<std::uint64_t, std::vector<std::uint8_t>>>
        xray_;  // (id, bytes), oldest first

    struct Zone {
        std::vector<double> xy;
        double factor;
        double top;
    };
    std::vector<Zone> zones_;  ///< #575 attenuation zones
    struct JamZone {
        std::vector<double> xy;
        double from, until, vx, vy;
    };
    std::vector<JamZone> jams_;  ///< #582 jamming zones
    /// Whether a jamming zone active at t holds an end of a-b or crosses it.
    bool jammed(const Vec3& a, const Vec3& b, double t) const;
    /// The smallest attenuation factor of the zones containing (x, y), or 1.
    double rangeFactorAt(const Vec3& p) const;
    /// Bring `n`'s battery up to now; switch it off when empty.
    void drainBattery(Node& n, double txSeconds);
    void batteryTimer(int node);
    /// Whether ground station g sees satellite s at time t.
    bool groundSees(int g, int s, double t) const;

    static constexpr int kTtl = 64;                 // a data packet's hop limit at its source
    static constexpr std::size_t kPayloadBytes = 64;  // a data packet's payload
    static constexpr std::size_t kIpUdpBytes = 28;    // IP + UDP headers, on every frame
    static constexpr int kMacRetries = 7;             // failure known after 7 tries
    // #575 battery draw: the single-antenna 802.11n NIC anthocnet-compare
    // models (Halperin et al., HotPower'10): idle 0.82 W, transmitting 1.14 W.
    static constexpr double kIdleW = 0.82;
    static constexpr double kTxW = 1.14;
};

}  // namespace arena_sim

#endif  // ARENA_SIM_WORLD_H
