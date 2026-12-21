// Multiplayer protocol helpers for browser Octagon (family room).
// Pure, dependency-free ES module: no DOM, no THREE, no transport.
// net.js moves the bytes; this file decides what a valid payload is,
// who simulates the bots, and how remote avatars are interpolated.
//
// ---------------------------------------------------------------------------
// Wiring (integrator)
// ---------------------------------------------------------------------------
// Topics: state, events and bot snapshots can all ride the existing
// presence topic (route on m.type), or a sibling events topic if net.js
// grows one. Either way the payloads below are the whole contract.
//
//   import { makeState, cleanState, makeEvent, cleanEvent, makeBotSnapshot,
//            cleanBotSnapshot, electHost, isHost, InterpBuffer, RateLimiter,
//            SeenEvents, prunePeers, applyDamage } from './mp.js';
//
// Sending my state (15 Hz instead of the old 300 ms presence):
//   const gate = new RateLimiter(15);
//   // in the game loop:
//   if (net && gate.shouldSend(Date.now()))
//     net.publish(topics.presence,
//       makeState({ id: myId, name: myName, map, pos, yaw, pitch, hp }));
//   // pos may be [x,y,z] (eye position, as today) or {x,y,z}.
//   // On join/leave keep publishing {type:'hello'|'bye', id, name} as
//   // today; cleanState accepts those too (bye needs no pos).
//
// Receiving (never trust a peer payload, family or not):
//   net.subscribe(topics.presence, (m) => {
//     if (!m || m.id === myId || m.from === myId) return;
//     if (m.type === 'event') return onEvent(cleanEvent(m));
//     if (m.type === 'bots')  return onBots(cleanBotSnapshot(m));
//     const s = cleanState(m); if (!s) return;         // garbage dropped
//     if (s.type === 'bye') { removePeer(s.id); return; }
//     let p = peers.get(s.id);
//     if (!p) { p = { id: s.id, buf: new InterpBuffer() /* + avatar */ };
//               peers.set(s.id, p); }
//     p.name = s.name; p.map = s.map; p.hp = s.hp; p.seen = Date.now();
//     p.buf.push(s, p.seen);   // receive time, NOT s.ts (clock skew)
//   });
//
// Rendering peers (replaces target-lerp; 120 ms behind = smooth at 15 Hz):
//   const s = p.buf.sampleAt(Date.now());
//   if (s) { p.g.position.set(s.pos[0], s.pos[1] - 3, s.pos[2]);
//            p.g.rotation.y = s.yaw + Math.PI; }
//   // Teleports/respawns > 8 units snap instead of sliding across the map.
//
// Expiry (call ~1x/sec; returns ids whose avatars you should remove):
//   for (const id of prunePeers(peers, Date.now())) removePeer(id);
//   // peers values need a numeric .seen (or .lastSeen / .ts).
//
// Shooting / hits / respawn (victim-authoritative hp, family-room trust):
//   const seen = new SeenEvents();               // one per client
//   // shooter, on fire:
//   net.publish(t, makeEvent('shot', { from: myId, origin: pos, dir, dmg }));
//   // shooter, on local raycast hit vs a peer / a bot:
//   net.publish(t, makeEvent('hit',    { from: myId, target: peerId, dmg }));
//   net.publish(t, makeEvent('botHit', { from: myId, target: botIndex, dmg }));
//   // receiver:
//   function onEvent(ev) {
//     if (!ev || !seen.check(ev.id)) return;     // invalid or duplicate
//     if (ev.kind === 'shot') tracer(ev.origin, ev.dir);
//     if (ev.kind === 'hit' && ev.target === myId) {
//       hp = applyDamage(hp, ev.dmg);
//       if (hp <= 0) { respawnLocally();
//         net.publish(t, makeEvent('respawn', { from: myId, pos })); }
//     }
//     if (ev.kind === 'botHit' && iAmHost) damageBot(ev.target, ev.dmg);
//     if (ev.kind === 'respawn') noteRespawn(ev.from, ev.pos);
//   }
//   // hp rides every state packet, so health bars need no extra sync.
//
// Bots (exactly one peer simulates; everyone else renders snapshots):
//   const iAmHost = isHost(myId, [...peers.keys()]);  // re-check on join/leave
//   // host, same 15 Hz gate: simulate the 5 bots, then
//   net.publish(t, makeBotSnapshot({ from: myId, map, seq: ++botSeq,
//     bots: bots.map(b => ({ pos: b.g.position, yaw: b.yaw, hp: b.hp,
//                            alive: b.hp > 0 })) }));
//   // non-host: ignore snapshots from anyone but electHost(...), ignore
//   // seq <= lastBotSeq, feed each bot's {pos,yaw,hp} into a per-bot
//   // InterpBuffer and render like peers. Bot damage arrives only via
//   // botHit claims to the host (above); the next snapshot reflects it.
//   // Host leaves -> election promotes the next peer, which seeds its
//   // simulation from the last snapshot it rendered. Solo (no room):
//   // isHost(myId, []) is true, so solo play is just "host, no audience".
//
// Limits: clamps below are sanity rails against garbage/buggy clients,
// not anti-cheat. Anyone with the room code can lie about their own
// position/hp; that is the accepted family-room trust model.
// ---------------------------------------------------------------------------

export const STATE_HZ = 15;
export const INTERP_DELAY_MS = 120; // render peers this far in the past
export const SNAP_DIST = 8; // units; bigger jumps are teleports, not motion
export const PEER_TIMEOUT_MS = 12000; // backlog14: 5s flickered peers out on slow/starved clients (join run t+2s); Last-Will bye covers crashes, this is only the ghost fallback
export const MAX_HP = 100;
export const MAX_DMG = 100;
export const MAX_BOTS = 16;
const WORLD_XZ = 40; // map clamps play to +/-35; a little slack for edges
const WORLD_Y_MIN = -20;
const WORLD_Y_MAX = 60;
const MAX_PITCH = 1.55; // ~89 degrees

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EVENT_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const MAP_RE = /^[A-Za-z0-9_-]{1,24}$/;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// Shortest-arc angle interpolation (yaw crossing +/-PI takes the short way).
export function lerpAngle(a, b, t) {
  return wrapAngle(a + wrapAngle(b - a) * t);
}

function cleanId(v) {
  return typeof v === 'string' && ID_RE.test(v) ? v : null;
}

function cleanName(v) {
  if (typeof v !== 'string') return 'Family';
  // Strip control chars and angle brackets; names render into DOM/sprites.
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24);
  return s || 'Family';
}

// [x,y,z] or {x,y,z} -> clamped [x,y,z], or null if any component is not a
// finite number (strings/NaN/Infinity from a buggy peer are rejected, not
// coerced).
function cleanPos(v) {
  const a = Array.isArray(v) ? v : isObj(v) ? [v.x, v.y, v.z] : null;
  if (!a || a.length !== 3 || !a.every(isNum)) return null;
  return [
    clamp(a[0], -WORLD_XZ, WORLD_XZ),
    clamp(a[1], WORLD_Y_MIN, WORLD_Y_MAX),
    clamp(a[2], -WORLD_XZ, WORLD_XZ),
  ];
}

// Direction must be finite and roughly unit length, then normalized.
// Near-zero (no direction) and huge vectors are rejected outright.
function cleanDir(v) {
  const a = Array.isArray(v) ? v : isObj(v) ? [v.x, v.y, v.z] : null;
  if (!a || a.length !== 3 || !a.every(isNum)) return null;
  const len = Math.hypot(a[0], a[1], a[2]);
  if (len < 0.5 || len > 2) return null;
  return [a[0] / len, a[1] / len, a[2] / len];
}

function cleanTs(v, now) {
  if (!isNum(v)) return now;
  // Tolerate clock skew, but a ts far in the future/past is garbage.
  return clamp(v, now - 60000, now + 5000);
}

function cleanHp(v, fallback = MAX_HP) {
  return isNum(v) ? clamp(Math.round(v), 0, MAX_HP) : fallback;
}

function cleanDmg(v) {
  return isNum(v) ? clamp(Math.round(v), 0, MAX_DMG) : null;
}

// ---------------------------------------------------------------------------
// Player state
// ---------------------------------------------------------------------------

// Build an outbound state packet. Input is our own game state, so this
// clamps/defaults instead of rejecting; returns null only without a
// usable id/pos (a bug on our side -- don't publish).
export function makeState({ id, name, map, pos, yaw = 0, pitch = 0, hp = MAX_HP, ts } = {}) {
  const s = cleanState(
    { type: 'state', id, name, map, pos, yaw, pitch, hp, ts: ts ?? Date.now() },
    Date.now()
  );
  return s;
}

// Validate/sanitize an inbound state (or legacy presence/hello/bye).
// Returns {type,id,name,map,pos,yaw,pitch,hp,ts} or null for garbage.
// pos is eye position [x,y,z] as published today; bye returns pos:null.
export function cleanState(msg, now = Date.now()) {
  if (!isObj(msg)) return null;
  const type = msg.type === undefined ? 'state' : msg.type;
  if (type !== 'state' && type !== 'presence' && type !== 'hello' && type !== 'bye') return null;
  const id = cleanId(msg.id);
  if (!id) return null;
  const base = {
    type: type === 'presence' ? 'state' : type,
    id,
    name: cleanName(msg.name),
    map: typeof msg.map === 'string' && MAP_RE.test(msg.map) ? msg.map : '',
    yaw: isNum(msg.yaw) ? wrapAngle(msg.yaw) : 0,
    pitch: isNum(msg.pitch) ? clamp(msg.pitch, -MAX_PITCH, MAX_PITCH) : 0,
    hp: cleanHp(msg.hp),
    ts: cleanTs(msg.ts, now),
  };
  if (type === 'bye') return { ...base, pos: null };
  const pos = cleanPos(msg.pos);
  if (!pos) return null;
  return { ...base, pos };
}

// ---------------------------------------------------------------------------
// Events: shot / hit / botHit / respawn
// ---------------------------------------------------------------------------

let eventSeq = 0;
export function makeEventId(from) {
  eventSeq = (eventSeq + 1) % 0xffffff;
  const rand = Math.floor(Math.random() * 0xffffff).toString(36);
  return `${from}-${eventSeq.toString(36)}-${rand}`;
}

// Build an outbound event. Returns the cleaned event or null if the
// fields don't validate (our bug -- don't publish).
export function makeEvent(kind, fields = {}) {
  const ev = { type: 'event', kind, ts: Date.now(), ...fields };
  if (!ev.id) ev.id = makeEventId(ev.from || 'me');
  return cleanEvent(ev, Date.now());
}

// Validate/sanitize an inbound event. Returns
// {type:'event',kind,id,from,target,origin,dir,dmg,pos,ts} with unused
// fields null/0, or null for garbage. Per kind:
//   shot:    origin + dir required (tracer); dmg optional, clamped 0..100
//   hit:     target (peer id) + dmg >= 1 required; origin/dir optional
//   botHit:  target (bot index 0..15) + dmg >= 1 required
//   respawn: pos optional (spawn point); dmg ignored
// Optional fields that are present but invalid reject the whole event --
// a half-garbage payload is not partially trusted.
export function cleanEvent(msg, now = Date.now()) {
  if (!isObj(msg)) return null;
  const kind = msg.kind;
  if (kind !== 'shot' && kind !== 'hit' && kind !== 'botHit' && kind !== 'respawn' && kind !== 'ko' && kind !== 'rematch') return null;
  if (typeof msg.id !== 'string' || !EVENT_ID_RE.test(msg.id)) return null;
  const from = cleanId(msg.from);
  if (!from) return null;

  const ev = {
    type: 'event', kind, id: msg.id, from,
    target: null, origin: null, dir: null, dmg: 0, pos: null, kos: null,
    ts: cleanTs(msg.ts, now),
  };

  if (msg.origin !== undefined && msg.origin !== null) {
    ev.origin = cleanPos(msg.origin);
    if (!ev.origin) return null;
  }
  if (msg.dir !== undefined && msg.dir !== null) {
    ev.dir = cleanDir(msg.dir);
    if (!ev.dir) return null;
  }
  if (msg.pos !== undefined && msg.pos !== null) {
    ev.pos = cleanPos(msg.pos);
    if (!ev.pos) return null;
  }
  if (msg.dmg !== undefined && msg.dmg !== null) {
    const dmg = cleanDmg(msg.dmg);
    if (dmg === null) return null;
    ev.dmg = dmg;
  }

  if (kind === 'shot') {
    if (!ev.origin || !ev.dir) return null;
  } else if (kind === 'hit') {
    ev.target = cleanId(msg.target);
    if (!ev.target || ev.target === from || ev.dmg < 1) return null;
  } else if (kind === 'botHit') {
    const t = typeof msg.target === 'string' && /^\d+$/.test(msg.target)
      ? Number(msg.target) : msg.target;
    if (!Number.isInteger(t) || t < 0 || t >= MAX_BOTS || ev.dmg < 1) return null;
    ev.target = t;
  } else if (kind === 'ko') {
    // Victim reports its own death to the shooter (target = shooter id):
    // shooter-side hp guessing missed KOs when presence hp was stale.
    ev.target = cleanId(msg.target);
    if (!ev.target || ev.target === from) return null;
    ev.dmg = 0;
    // Victim's running death count vs this shooter: lets shooter score
    // converge even if an earlier ko credit was dropped (backlog14).
    ev.kos = Number.isInteger(msg.kos) ? Math.max(0, Math.min(99, msg.kos)) : null;
  } else if (kind === 'respawn' || kind === 'rematch') {
    ev.dmg = 0; // rematch: peer asks everyone to reset after match over
  }
  return ev;
}

// Victim-side hp math: returns new hp clamped to 0..MAX_HP.
export function applyDamage(hp, dmg) {
  return clamp(cleanHp(hp) - (cleanDmg(dmg) ?? 0), 0, MAX_HP);
}

// ---------------------------------------------------------------------------
// Bot snapshots (host -> everyone)
// ---------------------------------------------------------------------------

export function makeBotSnapshot({ from, map, seq = 0, bots = [], ts } = {}) {
  return cleanBotSnapshot(
    { type: 'bots', from, map, seq, bots, ts: ts ?? Date.now() },
    Date.now()
  );
}

// Returns {type:'bots',from,map,seq,ts,bots:[{i,pos,yaw,hp,alive}]} or
// null. Individual garbage bot entries are dropped (index preserved in
// .i); a snapshot with no usable bots is rejected. Caller must still
// check `from` is the elected host and seq is newer than the last one.
export function cleanBotSnapshot(msg, now = Date.now()) {
  if (!isObj(msg) || !Array.isArray(msg.bots)) return null;
  const from = cleanId(msg.from);
  if (!from) return null;
  const bots = [];
  msg.bots.slice(0, MAX_BOTS).forEach((b, i) => {
    if (!isObj(b)) return;
    const pos = cleanPos(b.pos);
    if (!pos) return;
    const hp = cleanHp(b.hp, 60);
    bots.push({
      i, pos,
      yaw: isNum(b.yaw) ? wrapAngle(b.yaw) : 0,
      hp,
      alive: typeof b.alive === 'boolean' ? b.alive : hp > 0,
    });
  });
  if (!bots.length) return null;
  return {
    type: 'bots', from,
    map: typeof msg.map === 'string' && MAP_RE.test(msg.map) ? msg.map : '',
    seq: Number.isInteger(msg.seq) && msg.seq >= 0 ? msg.seq : 0,
    ts: cleanTs(msg.ts, now),
    bots,
  };
}

// ---------------------------------------------------------------------------
// Host election: lexicographically smallest id wins. Deterministic for
// every peer that sees the same membership, regardless of join order.
// (Brief split-brain while membership views differ is harmless: bot
// snapshots from a non-host are ignored once views converge.)
// ---------------------------------------------------------------------------

export function electHost(myId, peerIds = []) {
  const ids = new Set();
  if (cleanId(myId)) ids.add(myId);
  for (const id of peerIds || []) if (cleanId(id)) ids.add(id);
  if (!ids.size) return null;
  return [...ids].sort()[0];
}

export function isHost(myId, peerIds = []) {
  return electHost(myId, peerIds) === myId && !!cleanId(myId);
}

// ---------------------------------------------------------------------------
// Interpolation: keep recent samples, render delayMs in the past so there
// is (almost) always a pair of samples to blend between at 15 Hz.
// ---------------------------------------------------------------------------

export class InterpBuffer {
  constructor({ delayMs = INTERP_DELAY_MS, snapDist = SNAP_DIST, maxSamples = 32 } = {}) {
    this.delayMs = delayMs;
    this.snapDist = snapDist;
    this.maxSamples = maxSamples;
    this.samples = []; // {t, pos, yaw, pitch, hp}, ascending t
  }

  // sample: a cleanState/cleaned bot entry ({pos,yaw,pitch?,hp?}).
  // recvTs: local receive time -- pass it; sender ts has clock skew.
  // Returns false for invalid or out-of-order/duplicate timestamps.
  push(sample, recvTs = Date.now()) {
    if (!isObj(sample) || !isNum(recvTs)) return false;
    const pos = cleanPos(sample.pos);
    if (!pos) return false;
    const last = this.samples[this.samples.length - 1];
    if (last && recvTs <= last.t) return false;
    this.samples.push({
      t: recvTs, pos,
      yaw: isNum(sample.yaw) ? wrapAngle(sample.yaw) : 0,
      pitch: isNum(sample.pitch) ? clamp(sample.pitch, -MAX_PITCH, MAX_PITCH) : 0,
      hp: cleanHp(sample.hp),
    });
    while (this.samples.length > this.maxSamples) this.samples.shift();
    return true;
  }

  // Interpolated {pos,yaw,pitch,hp} at nowMs - delayMs, or null if empty.
  // Before the first sample: the first. After the last: hold the last
  // (no extrapolation -- a stalled peer freezes, then expires). A segment
  // longer than snapDist is a teleport: show the destination immediately
  // rather than sliding across the map.
  sampleAt(nowMs = Date.now()) {
    const s = this.samples;
    if (!s.length) return null;
    const t = nowMs - this.delayMs;
    const view = (x) => ({ pos: [...x.pos], yaw: x.yaw, pitch: x.pitch, hp: x.hp });
    if (t <= s[0].t) return view(s[0]);
    const last = s[s.length - 1];
    if (t >= last.t) return view(last);
    let i = s.length - 2;
    while (i > 0 && s[i].t > t) i -= 1;
    const a = s[i];
    const b = s[i + 1];
    const dist = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
    if (dist > this.snapDist) return view(b);
    const f = (t - a.t) / (b.t - a.t);
    return {
      pos: [
        a.pos[0] + (b.pos[0] - a.pos[0]) * f,
        a.pos[1] + (b.pos[1] - a.pos[1]) * f,
        a.pos[2] + (b.pos[2] - a.pos[2]) * f,
      ],
      yaw: lerpAngle(a.yaw, b.yaw, f),
      pitch: a.pitch + (b.pitch - a.pitch) * f,
      hp: a.hp + (b.hp - a.hp) * f,
    };
  }

  clear() {
    this.samples.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Send-rate gate (15 Hz state) and event dedupe
// ---------------------------------------------------------------------------

export class RateLimiter {
  constructor(hz = STATE_HZ) {
    this.intervalMs = 1000 / (isNum(hz) && hz > 0 ? hz : STATE_HZ);
    this.last = -Infinity;
  }

  // True (and records the send) if enough time has passed. force=true
  // sends immediately, e.g. hello/respawn/map-change state.
  shouldSend(now = Date.now(), force = false) {
    if (!force && now - this.last < this.intervalMs) return false;
    this.last = now;
    return true;
  }
}

// Bounded dedupe for shot/hit events (MQTT redelivery, double-publish).
// check(id) returns true the first time an id is seen, false after.
export class SeenEvents {
  constructor({ max = 512, ttlMs = 30000 } = {}) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.seen = new Map(); // id -> first-seen ts, insertion ordered
  }

  check(id, now = Date.now()) {
    if (typeof id !== 'string' || !id) return false;
    this.prune(now);
    if (this.seen.has(id)) return false;
    this.seen.set(id, now);
    while (this.seen.size > this.max) {
      this.seen.delete(this.seen.keys().next().value); // evict oldest
    }
    return true;
  }

  has(id, now = Date.now()) {
    const t = this.seen.get(id);
    return t !== undefined && now - t < this.ttlMs;
  }

  prune(now = Date.now()) {
    for (const [id, t] of this.seen) {
      if (now - t >= this.ttlMs) this.seen.delete(id);
      else break; // insertion order == age order
    }
  }

  get size() {
    return this.seen.size;
  }
}

// ---------------------------------------------------------------------------
// Stale peer expiry
// ---------------------------------------------------------------------------

export function isStale(seenTs, now = Date.now(), timeoutMs = PEER_TIMEOUT_MS) {
  return !isNum(seenTs) || now - seenTs > timeoutMs;
}

// Remove stale entries from a peers Map (values carry .seen, .lastSeen,
// or .ts). Returns the removed ids so the caller can drop avatars and
// re-run host election.
export function prunePeers(peers, now = Date.now(), timeoutMs = PEER_TIMEOUT_MS) {
  const removed = [];
  if (!(peers instanceof Map)) return removed;
  for (const [id, p] of peers) {
    const seen = isObj(p) ? (p.seen ?? p.lastSeen ?? p.ts) : undefined;
    if (isStale(seen, now, timeoutMs)) {
      peers.delete(id);
      removed.push(id);
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Inbound event guard (code review P1, 2026-12-18): cleanEvent checks shape;
// this checks context. A hand-rolled MQTT publish must not be able to hit/KO
// me unless the sender is a known peer on my map in a live match.
// Mitigation, not a cure -- real cure is server validation. Family rooms
// (code = key) get the same guards; legit play is unaffected because real
// peers are listed by presence before they can shoot anyone.
// ---------------------------------------------------------------------------

export const MAX_EVENT_DMG = 100;      // lethal-headshot encoding cap (sendDmg)
export const EVENT_RATE_MAX = 30;      // hit/botHit/shot per sender per second
export const RESPAWN_RATE_MAX = 3;     // respawn chat lines per sender per second
export const KO_CREDIT_WINDOW_MS = 30000; // backlog14: 10s dropped credits on slow clients -> score asymmetry/deadlock (queue run A ko1 vs B peerKOs2)

export class EventGuard {
  constructor() {
    this.hits = new Map();   // sender id -> [timestamps of accepted dmg events]
    this.dealt = new Map();  // peer id -> last time I dealt them damage
  }
  // Call when I publish a hit on a peer, so their ko report can be credited.
  noteDealt(peerId, now = Date.now()) {
    if (typeof peerId !== 'string' || !peerId || !Number.isFinite(now)) return;
    for (const [k, t] of this.dealt)
      if (now - t > KO_CREDIT_WINDOW_MS) this.dealt.delete(k);
    this.dealt.delete(peerId); // re-insert: newest last for the cap below
    this.dealt.set(peerId, now);
    while (this.dealt.size > 64) this.dealt.delete(this.dealt.keys().next().value);
  }
  // ctx: {myId, peers:Map<id,{map}>, map, live, grace, now}
  // live = match started && !matchOver && !roundReset; grace = spawn grace.
  accept(ev, ctx = {}) {
    if (!ev || !ctx.peers) return false;
    const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
    if (ev.from === ctx.myId) return false;
    const peer = ctx.peers.get(ev.from);
    if (!peer || peer.map !== ctx.map) return false;   // known peer, same map
    if (ev.kind === 'rematch') {
      // Only after my match is over (ctx.rematchOk): a peer cannot grief-reset
      // a live match. Rate-capped like respawn lines.
      if (!ctx.rematchOk) return false;
      return this.rateOk(ev.from + ':rematch', now, RESPAWN_RATE_MAX);
    }
    if (ev.kind === 'respawn') {
      // Cosmetic, but not a free spam channel: live matches only, and cap
      // respawn lines per sender.
      if (!ctx.live) return false;
      return this.rateOk(ev.from + ':respawn', now, RESPAWN_RATE_MAX);
    }
    if (!ctx.live) return false;                       // no dmg outside a match
    if (ev.kind === 'hit') {
      if (ev.target !== ctx.myId || ctx.grace) return false;
      if (!(ev.dmg >= 1) || ev.dmg > MAX_EVENT_DMG) return false;
    } else if (ev.kind === 'botHit') {
      if (!Number.isInteger(ev.target) || ev.target < 0 || ev.target > 15) return false;
      if (!(ev.dmg >= 1) || ev.dmg > MAX_EVENT_DMG) return false;
    } else if (ev.kind === 'ko') {
      // Victim reports own death to me: credit only if I damaged them lately.
      if (ev.target !== ctx.myId) return false;
      const t = this.dealt.get(ev.from);
      if (t === undefined || now - t > KO_CREDIT_WINDOW_MS) return false;
      this.dealt.delete(ev.from);                      // one credit per kill
      return true;
    } else if (ev.kind !== 'shot') {
      return false;
    }
    return this.rateOk(ev.from, now, EVENT_RATE_MAX);
  }
  // Sliding 1s window per key. Also sweeps expired keys so a flood of
  // distinct sender ids cannot grow the maps without bound.
  rateOk(key, now, max) {
    if (this.hits.size > 64) for (const [k, a] of this.hits)
      if (!a.length || now - a[a.length - 1] >= 1000) this.hits.delete(k);
    if (this.dealt.size > 64) for (const [k, t] of this.dealt)
      if (now - t > KO_CREDIT_WINDOW_MS) this.dealt.delete(k);
    const arr = (this.hits.get(key) || []).filter((t) => now - t < 1000);
    if (arr.length >= max) { this.hits.set(key, arr); return false; }
    arr.push(now); this.hits.set(key, arr);
    return true;
  }
}
