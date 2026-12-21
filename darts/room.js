// Darts room sync — pure host/guest protocol logic for the website.
//
// The web speaks the phone app's exact wire protocol (same MQTT topics
// via net.js namespace cullen-darts-v1, same messages), so a web host
// and an app guest — or an app host and a web guest — play in one room:
//   guest -> host  join:   { token, name }
//   host  -> guest hand/<token>: { kind:'you', playerId } | { kind:'full' }
//   host  -> all   public: { kind:'lobby', lobby:{players,mode,legsToWin,started} }
//                          { kind:'game', state:<app state shape> }
//   guest -> host  action: { token, type:'throw', x, y }
// The host is authoritative: it validates token + turn and recomputes
// every score from coordinates (logic.js throwDart). Guests only ever
// send coordinates and render the host's broadcast.
//
// State shapes differ between web logic.js (remaining/legsWon maps,
// currentIdx, startScore) and app logic (per-player remaining/legsWon,
// current, mode); toWireState/fromWireState convert, so the broadcast
// is byte-compatible with the app's publicState().
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DartsRoom = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_PLAYERS = 4;
  var PHASES = ['setup', 'playing', 'legOver', 'matchOver'];

  function clampNum(n, lo, hi, fallback) {
    n = Number(n);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, n));
  }
  var BLOCKED_NAME = ['fuck','shit','bitch','nigger','nigga','faggot','cunt','whore','slut','rape','porn','sex','nude','kill','kys'];
  function cleanName(name, fallback) {
    // Same filter as RN safety.cleanDisplayName: names are the only
    // UGC, so contact info / links / profanity never reach a roster.
    var s = typeof name === 'string' ? name
      .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/gi, ' ')
      .replace(/\+?\d[\d\s().-]{6,}\d/g, ' ')
      .replace(/[^\p{L}\p{N} _.'-]/gu, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 16).trim() : '';
    var squashed = s.toLowerCase().replace(/[^a-z]/g, '');
    if (!s || BLOCKED_NAME.some(function (w) { return squashed.indexOf(w) >= 0; })) return fallback;
    return s;
  }
  function cleanDart(d) {
    if (!d || typeof d !== 'object') return null;
    return {
      x: clampNum(d.x, -1.3, 1.3, 0),
      y: clampNum(d.y, -1.3, 1.3, 0),
      score: Math.round(clampNum(d.score, 0, 60, 0)),
      label: typeof d.label === 'string' ? d.label.slice(0, 8) : 'Miss',
      isDouble: d.isDouble === true,
      segment: d.segment == null ? null : Math.round(clampNum(d.segment, 0, 25, 0)),
      multiplier: Math.round(clampNum(d.multiplier, 0, 3, 0)),
    };
  }
  function cleanMarks(m) {
    var out = {};
    [20, 19, 18, 17, 16, 15, 25].forEach(function (n) {
      out[n] = Math.round(clampNum(m && m[n], 0, 3, 0));
    });
    return out;
  }
  function cleanDarts(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 3).map(cleanDart).filter(Boolean);
  }

  // Web state -> app wire state (what the app broadcasts as publicState).
  function toWireState(s) {
    return {
      mode: s.startScore,
      legsToWin: s.legsToWin,
      players: s.players.map(function (p) {
        return {
          id: p.id, name: p.name, type: p.type,
          remaining: s.remaining[p.id], legsWon: s.legsWon[p.id],
          marks: s.marks ? s.marks[p.id] : undefined,
          points: s.points ? s.points[p.id] : 0,
          turns: s.turns ? (s.turns[p.id] || 0) : 0,
        };
      }),
      current: s.currentIdx,
      legStarter: s.legStarterIdx,
      legNumber: s.legNumber,
      turnDarts: s.turnDarts,
      turnStartRemaining: s.turnStartRemaining,
      lastTurn: s.lastTurn ? {
        playerId: s.lastTurn.playerId,
        darts: s.lastTurn.darts,
        total: s.lastTurn.darts.reduce(function (a, d) { return a + d.score; }, 0),
        bust: !!s.lastTurn.bust,
        checkout: !!s.lastTurn.checkout,
      } : null,
      phase: s.phase,
      legWinnerId: s.legWinnerId,
      matchWinnerId: s.matchWinnerId,
      banner: null,
    };
  }

  // App wire state -> web state, or null if it isn't a usable game.
  // Everything off the public broker is untrusted: clamp and whitelist.
  function fromWireState(wire, roomCode) {
    if (!wire || typeof wire !== 'object' || !Array.isArray(wire.players)) return null;
    var players = wire.players.slice(0, MAX_PLAYERS).map(function (p, i) {
      if (!p || typeof p !== 'object') return null;
      return {
        id: typeof p.id === 'string' && p.id ? p.id.slice(0, 16) : 'p' + (i + 1),
        name: cleanName(p.name, 'Player ' + (i + 1)),
        type: p.type === 'bot' ? 'bot' : 'human',
        _remaining: Math.round(clampNum(p.remaining, 0, 501, 501)),
        _legsWon: Math.round(clampNum(p.legsWon, 0, 5, 0)),
        _marks: cleanMarks(p.marks),
        _points: Math.round(clampNum(p.points, 0, 9999, 0)),
        _turns: Math.round(clampNum(p.turns, 0, 99, 0)),
      };
    }).filter(Boolean);
    if (players.length < 2) return null;
    var remaining = {};
    var legsWon = {};
    var marks = {};
    var points = {};
    var turns = {};
    players.forEach(function (p) {
      remaining[p.id] = p._remaining;
      legsWon[p.id] = p._legsWon;
      marks[p.id] = p._marks;
      points[p.id] = p._points;
      turns[p.id] = p._turns;
      delete p._remaining;
      delete p._legsWon;
      delete p._marks;
      delete p._points;
      delete p._turns;
    });
    var phase = PHASES.indexOf(wire.phase) !== -1 ? wire.phase : 'playing';
    var currentIdx = Math.round(clampNum(wire.current, 0, players.length - 1, 0));
    return {
      roomCode: roomCode || null,
      players: players,
      startScore: wire.mode === 'cricket' ? 'cricket' : wire.mode === 'countup' ? 'countup' : wire.mode === 301 ? 301 : 501,
      marks: marks,
      points: points,
      turns: turns,
      legsToWin: [1, 2, 3, 5].indexOf(wire.legsToWin) !== -1 ? wire.legsToWin : 2,
      phase: phase,
      legNumber: Math.round(clampNum(wire.legNumber, 1, 99, 1)),
      legStarterIdx: Math.round(clampNum(wire.legStarter, 0, players.length - 1, 0)),
      currentIdx: currentIdx,
      remaining: remaining,
      legsWon: legsWon,
      turnDarts: cleanDarts(wire.turnDarts),
      turnStartRemaining: Math.round(clampNum(
        wire.turnStartRemaining, 0, 501, remaining[players[currentIdx].id])),
      lastTurn: wire.lastTurn && typeof wire.lastTurn === 'object' ? {
        playerId: String(wire.lastTurn.playerId || ''),
        darts: cleanDarts(wire.lastTurn.darts),
        bust: wire.lastTurn.bust === true,
        checkout: wire.lastTurn.checkout === true,
      } : null,
      legWinnerId: wire.legWinnerId || null,
      matchWinnerId: wire.matchWinnerId || null,
    };
  }

  function lobbyFromRoster(roster, mode, legsToWin, started) {
    return {
      players: roster.map(function (p) {
        return { id: p.id, name: p.name, type: p.type };
      }),
      mode: mode === 'cricket' ? 'cricket' : mode === 'countup' ? 'countup' : mode === 301 ? 301 : 501,
      legsToWin: [1, 2, 3].indexOf(legsToWin) !== -1 ? legsToWin : 2,
      started: !!started,
    };
  }

  // Host side of a guest join. Pure: returns the next roster plus the
  // reply to publish on the guest's hand topic. Re-joins with the same
  // token are idempotent (guests re-send join until assigned).
  function hostJoin(roster, msg, started) {
    // Bounded token (real ones are 24 hex): it becomes a topic suffix.
    if (!msg || typeof msg.token !== 'string' || !/^[A-Za-z0-9-]{4,64}$/.test(msg.token)) {
      return { roster: roster, reply: null, changed: false };
    }
    var existing = null;
    roster.forEach(function (p) { if (p.token === msg.token) existing = p; });
    if (existing) {
      return { roster: roster, reply: { kind: 'you', playerId: existing.id }, changed: false };
    }
    if (started || roster.length >= MAX_PLAYERS) {
      return { roster: roster, reply: { kind: 'full' }, changed: false };
    }
    // Both-You fix: default guest name + host-side dedupe, so the
    // scoreboard never shows two identical names (which also made
    // name-keyed match-wins appear on both players).
    var baseName = cleanName(msg.name, 'Guest');
    if (baseName.toLowerCase() === 'you') baseName = 'Guest';
    var taken = {};
    roster.forEach(function (p) { taken[String(p.name).toLowerCase()] = true; });
    var uniqName = baseName; var suffix = 2;
    while (taken[uniqName.toLowerCase()]) { uniqName = baseName + ' ' + suffix; suffix += 1; }
    var entry = {
      id: 'p' + (roster.length + 1),
      name: uniqName,
      type: 'human',
      token: msg.token,
    };
    // Seat ids must stay unique even after bots were added/removed.
    var used = {};
    roster.forEach(function (p) { used[p.id] = true; });
    var n = roster.length + 1;
    while (used['p' + n]) n += 1;
    entry.id = 'p' + n;
    return {
      roster: roster.concat([entry]),
      reply: { kind: 'you', playerId: entry.id },
      changed: true,
    };
  }

  // Host validation of a guest action against the authoritative state.
  // Only the player whose turn it is, with the token they joined with,
  // may throw; coordinates are clamped to just outside the board.
  // seenSeq: {token: lastAcceptedSeq} map owned by the host. Seq is
  // required (both current clients send it): a seq-less packet
  // replayed on the public broker would count again as the next dart.
  function validateThrow(roster, state, msg, seenSeq) {
    if (!msg || msg.type !== 'throw' || typeof msg.token !== 'string') return null;
    if (!state || state.phase !== 'playing') return null;
    if (!Array.isArray(state.turnDarts) || state.turnDarts.length >= 3) return null; // no 4th dart
    var entry = null;
    roster.forEach(function (p) { if (p.token && p.token === msg.token) entry = p; });
    if (!entry) return null;
    var current = state.players[state.currentIdx];
    if (!current || current.id !== entry.id) return null;
    if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) return null;
    var seq = Number.isInteger(msg.seq) && msg.seq >= 1 ? msg.seq : null;
    if (seq === null) return null;
    if (seenSeq && seenSeq[msg.token] >= seq) return null;
    var x = msg.x;
    var y = msg.y;
    var r = Math.hypot(x, y);
    if (r > 1.3) { x = x / r * 1.3; y = y / r * 1.3; }
    if (seenSeq) seenSeq[msg.token] = seq;
    return { playerId: entry.id, x: x, y: y, seq: seq };
  }

  // Guest asks host for rematch / next leg. Host validates token +
  // phase; only the host can actually start it (host-authoritative).
  function validateRematchRequest(roster, state, msg) {
    if (!msg || msg.type !== 'rematch-request' || typeof msg.token !== 'string') return null;
    if (!state || (state.phase !== 'matchOver' && state.phase !== 'legOver')) return null;
    var entry = null;
    roster.forEach(function (p) { if (p.token && p.token === msg.token) entry = p; });
    if (!entry) return null;
    return { playerId: entry.id, name: entry.name, phase: state.phase };
  }

  return {
    MAX_PLAYERS: MAX_PLAYERS,
    validateRematchRequest: validateRematchRequest,
    toWireState: toWireState,
    fromWireState: fromWireState,
    lobbyFromRoster: lobbyFromRoster,
    hostJoin: hostJoin,
    validateThrow: validateThrow,
  };
});
