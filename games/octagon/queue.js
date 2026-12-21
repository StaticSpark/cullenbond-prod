// Octagon online queue / lobby logic (staged 2026-12-18, leg A).
// Pure, dependency-free ES module: no DOM, no THREE, no transport.
// net.js (MQTT) moves the bytes; index.html owns the UI; this file decides
// who is waiting, who leads, and when a match may start. No bot fill:
// multiplayer is real people only; practice bots live in solo PLAY.
//
// Protocol on one queue topic per mode (see queueTopic; casual and ranked
// are separate topics so the two queues can never merge into one match):
//   {type:'q',      id, name, map, mode, elo} heartbeat, ~1 Hz
//   {type:'qleave', id, name, mode}        explicit leave
//   {type:'qstart', from, matchId, roomCode, map, members:[id...], bots, mode}
// `elo` in a heartbeat is the sender's LOCAL practice rating (ranks.js):
// self-reported over a public relay, shown for flavour, never trusted for
// matchmaking decisions a cheater could profit from.
//                                          leader-only, when count >= MIN_HUMANS
// Roster is heartbeat-based: an entry with no heartbeat for STALE_MS is
// gone (tab closed / crashed), so no server and no retained messages.

export const MATCH_SIZE = 6;    // max humans in a casual match
export const MIN_HUMANS = 2;    // match auto-starts at this many waiting
export const MAX_BOTS = 5;      // solo practice bot cap / qstart validation bound
export const STALE_MS = 3500;   // >3 missed 1 Hz heartbeats = left
export const COUNTDOWN_MS = 3000;

// Scope: 'public' by default; ?queue=XXXX isolates a queue (family/test).
// Only [a-z0-9-] survive, so a scope can never inject MQTT wildcards (+/#)
// or extra topic levels (/).
export function cleanQueueScope(scope) {
  const s = String(scope == null ? '' : scope).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  return s || 'public';
}
export function queueTopic(scope, mode) {
  const m = mode === 'ranked' ? '-ranked1v1' : '';
  return 'cullen-octagon-queue-v1/' + cleanQueueScope(scope) + m + '/lobby';
}
export const cleanQueueMode = (m) => (m === 'ranked' ? 'ranked' : 'casual');
// Self-reported local Elo: integer-clamped, null when absent/garbage.
export const cleanQueueElo = (e) =>
  Number.isFinite(e) ? Math.max(0, Math.min(4000, Math.round(e))) : null;

const cleanId = (id) => (typeof id === 'string' && /^[A-Za-z0-9-]{4,32}$/.test(id) ? id : '');
const cleanNameQ = (n) => String(n == null ? '' : n).replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 16) || 'Player';
const cleanMap = (m) => (m === 'splash' ? 'splash' : 'octagon');

// Validate an untrusted queue payload. Returns a normalized copy or null.
export function cleanQueueMsg(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.type === 'q' || m.type === 'qleave') {
    const id = cleanId(m.id);
    if (!id) return null;
    return { type: m.type, id, name: cleanNameQ(m.name), map: cleanMap(m.map),
             mode: cleanQueueMode(m.mode), elo: cleanQueueElo(m.elo) };
  }
  if (m.type === 'qstart') {
    const from = cleanId(m.from);
    const members = Array.isArray(m.members) ? [...new Set(m.members.map(cleanId).filter(Boolean))] : [];
    const roomCode = String(m.roomCode == null ? '' : m.roomCode).toUpperCase();
    if (!from || members.length < MIN_HUMANS || members.length > MATCH_SIZE) return null;
    if (!members.includes(from)) return null;
    if (cleanQueueMode(m.mode) === 'ranked' && members.length !== 2) return null;
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(roomCode)) return null;
    const bots = Number.isFinite(m.bots) ? Math.max(0, Math.min(MAX_BOTS, Math.floor(m.bots))) : 0;
    const koTarget = [3, 5, 10].includes(m.koTarget) ? m.koTarget : 10;
    const mode = cleanQueueMode(m.mode);
    return {
      type: 'qstart', from, members, roomCode, koTarget, map: cleanMap(m.map), mode,
      // No bots in multiplayer, ever (2026-12-19): a forged qstart
      // cannot smuggle bot fill into any queue match. Practice bots
      // live only in solo PLAY, labelled.
      bots: 0,
      matchId: typeof m.matchId === 'string' ? m.matchId.slice(0, 40) : '',
    };
  }
  return null;
}

// roster: Map<id, {id,name,map,elo,seen}>. Drop stale entries; returns removed ids.
export function pruneQueue(roster, nowMs, staleMs = STALE_MS) {
  const removed = [];
  for (const [id, e] of roster) {
    if (!e || !Number.isFinite(e.seen) || nowMs - e.seen > staleMs) { roster.delete(id); removed.push(id); }
  }
  return removed;
}

// Deterministic leader: lowest id wins, every client computes the same one
// from the same roster, so exactly one client broadcasts qstart.
export function leaderId(roster) {
  const ids = [...roster.keys()].sort();
  return ids.length ? ids[0] : null;
}
export function isQueueLeader(myId, roster) {
  return roster.size >= MIN_HUMANS && leaderId(roster) === myId;
}
export function shouldStart(roster) {
  return roster.size >= MIN_HUMANS;
}
// Members taken into a match: ranked 1v1 takes the first two (sorted, so
// every client agrees); casual takes everyone waiting up to MATCH_SIZE.
export function matchMembers(roster, mode) {
  const ids = [...roster.keys()].sort();
  return mode === 'ranked' ? ids.slice(0, 2) : ids.slice(0, MATCH_SIZE);
}
// A qstart only counts for me if I am a named member AND the sender is in
// the roster I can see and leads it. Always -- no small-roster exception:
// a lone waiter must never be dragged into a stranger's room by a forged
// qstart naming their public heartbeat id (code review P1, 2026-12-18).
// rosterStillReady at countdown end still aborts if a named member is not
// actually waiting, which covers a forged from===myId self-start.
export function acceptStart(msg, myId, roster) {
  if (!msg || msg.type !== 'qstart' || !Array.isArray(msg.members)) return false;
  if (!roster || roster.size < MIN_HUMANS) return false;
  // Backlog guard pass: a start naming more people than a match holds, a
  // ranked start that is not exactly 1v1, duplicates, or a sender who is
  // not themselves a member is forged/buggy — never count down to it.
  if (msg.members.length < MIN_HUMANS || msg.members.length > MATCH_SIZE) return false;
  if (new Set(msg.members).size !== msg.members.length) return false;
  if (!msg.members.includes(msg.from)) return false;
  if (msg.mode === 'ranked' && msg.members.length !== 2) return false;
  if (msg.mode !== undefined && msg.mode !== 'casual' && msg.mode !== 'ranked') return false;
  // Defense in depth if a caller bypasses cleanQueueMsg: ranked never
  // carries bot fill, and bots/koTarget/roomCode stay in lobby ranges.
  if (msg.bots !== undefined && (!Number.isInteger(msg.bots) || msg.bots < 0 || msg.bots > MAX_BOTS)) return false;
  if (msg.bots) return false; // no bots in multiplayer
  if (msg.koTarget !== undefined && ![3, 5, 10].includes(msg.koTarget)) return false;
  if (msg.roomCode !== undefined && !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(msg.roomCode)) return false;
  if (!msg.members.includes(myId) || !roster.has(myId)) return false;
  if (!roster.has(msg.from) || leaderId(roster) !== msg.from) return false;
  return true;
}
// At countdown end, every named member (besides me) must still be waiting;
// if someone left mid-countdown the match is called off, back to waiting.
export function rosterStillReady(members, myId, roster) {
  return members.every((id) => id === myId || roster.has(id));
}

// Incoming rate limit: one accepted heartbeat per id per minGap.
// Bounds flood CPU/render from a single sender; many-id floods need
// a server (roster cap in caller bounds memory meanwhile).
export function createRateLimiter(minGapMs = 700) {
  const last = new Map();
  return {
    allow(id, now) {
      if (last.has(id) && now - last.get(id) < minGapMs) return false;
      last.set(id, now); return true;
    },
    prune(now) { for (const [k, v] of last) if (now - v > 60000) last.delete(k); },
  };
}
// Blocked display names (local list): filtered from roster so a
// blocked person cannot be matched with / drag in the blocker.
export const blockKey = (name) => cleanNameQ(name).toLowerCase();
export function isBlockedName(name, blocked) {
  return Array.isArray(blocked) && blocked.some((b) => b && b.nameKey === blockKey(name));
}
