// Local score history (Cullen Dec 20 2026: local score /
// local storage instead of the old demo store). Pure logic, shared verbatim by the
// website (local-stats.js) and the app (src/localStats.js). Stats live
// only on the device (localStorage / AsyncStorage) — no account, no
// server, nothing sent anywhere. No money path of any kind.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DartsLocalStats = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var STATS_KEY = 'darts-local-stats-v1';
  var MATCH_KEY = 'darts-local-stats-match-v1';
  var RECENT_CAP = 20;
  var MODES = [301, 501, 'cricket', 'countup'];

  function intIn(v, lo, hi) {
    var n = Math.floor(Number(v));
    if (!isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
  }
  function cleanMode(m) { return MODES.indexOf(m) !== -1 ? m : 501; }
  function avgOf(points, darts) {
    return darts > 0 ? Math.round((points / darts) * 3 * 10) / 10 : null;
  }

  function emptyStats() {
    return { v: 1, matches: 0, wins: 0, losses: 0, darts: 0, points: 0,
      oneEighties: 0, bestCheckout: 0, recent: [] };
  }
  function cleanRecent(r) {
    if (!r || typeof r !== 'object') return null;
    var darts = intIn(r.darts, 0, 100000);
    var points = intIn(r.points, 0, darts * 60);
    return {
      at: intIn(r.at, 0, 9007199254740991),
      mode: cleanMode(r.mode),
      won: !!r.won,
      legsFor: intIn(r.legsFor, 0, 99),
      legsAgainst: intIn(r.legsAgainst, 0, 99),
      darts: darts, points: points, avg: avgOf(points, darts),
      oneEighties: intIn(r.oneEighties, 0, 10000),
      bestCheckout: intIn(r.bestCheckout, 0, 170),
    };
  }
  function normalizeStats(raw) {
    var s = emptyStats();
    if (!raw || typeof raw !== 'object') return s;
    s.matches = intIn(raw.matches, 0, 1000000);
    s.wins = intIn(raw.wins, 0, s.matches);
    s.losses = intIn(raw.losses, 0, s.matches);
    s.darts = intIn(raw.darts, 0, 100000000);
    s.points = intIn(raw.points, 0, s.darts * 60);
    s.oneEighties = intIn(raw.oneEighties, 0, 1000000);
    s.bestCheckout = intIn(raw.bestCheckout, 0, 170);
    s.recent = (Array.isArray(raw.recent) ? raw.recent : [])
      .map(cleanRecent).filter(Boolean).slice(0, RECENT_CAP);
    return s;
  }

  // result: {at, mode, won, legsFor, legsAgainst, darts, points,
  //          oneEighties, bestCheckout} — points excludes bust turns.
  function recordMatch(stats, result) {
    var s = normalizeStats(stats);
    var entry = cleanRecent(result || {});
    if (!entry) entry = cleanRecent({});
    s.matches += 1;
    if (entry.won) s.wins += 1; else s.losses += 1;
    s.darts += entry.darts;
    s.points += entry.points;
    s.oneEighties += entry.oneEighties;
    if (entry.bestCheckout > s.bestCheckout) s.bestCheckout = entry.bestCheckout;
    s.recent = [entry].concat(s.recent).slice(0, RECENT_CAP);
    return s;
  }

  function summarize(stats) {
    var s = normalizeStats(stats);
    return {
      matches: s.matches, wins: s.wins, losses: s.losses,
      winPct: s.matches ? Math.round((s.wins / s.matches) * 100) : null,
      threeDartAvg: avgOf(s.points, s.darts),
      oneEighties: s.oneEighties, bestCheckout: s.bestCheckout,
      recent: s.recent.slice(0, 5),
    };
  }

  // ---- in-match accumulator -------------------------------------------
  // Apps feed normalized snapshots on every state change:
  // {phase, mode, currentPlayerId, turnDarts:[{score}], turnStartRemaining,
  //  lastTurn:{playerId,darts,bust,checkout}|null, matchWinnerId,
  //  legsFor, legsAgainst}
  // observeMatch returns {acc, finished} where finished is a recordMatch
  // result exactly once, on the transition into matchOver.
  function emptyMatch(playerId, mode) {
    return { playerId: playerId || null, mode: cleanMode(mode), darts: 0,
      points: 0, turnPoints: 0, oneEighties: 0, bestCheckout: 0 };
  }
  function normalizeMatch(raw) {
    if (!raw || typeof raw !== 'object' || !raw.playerId) return null;
    var a = emptyMatch(String(raw.playerId), raw.mode);
    a.darts = intIn(raw.darts, 0, 100000);
    a.points = intIn(raw.points, 0, a.darts * 60);
    a.turnPoints = intIn(raw.turnPoints, 0, 180);
    a.oneEighties = intIn(raw.oneEighties, 0, 10000);
    a.bestCheckout = intIn(raw.bestCheckout, 0, 170);
    return a;
  }
  function sameTurn(a, b) {
    if (!a || !b) return a === b;
    return a.playerId === b.playerId && !!a.bust === !!b.bust &&
      !!a.checkout === !!b.checkout &&
      JSON.stringify((a.darts || []).map(function (d) { return d.score; })) ===
      JSON.stringify((b.darts || []).map(function (d) { return d.score; }));
  }

  function observeMatch(acc, prev, next, playerId, now) {
    if (!next || !playerId) return { acc: acc || null, finished: null };
    var a = normalizeMatch(acc);
    if (next.phase === 'setup') return { acc: null, finished: null };
    var freshNext = next.phase === 'playing' && !next.lastTurn &&
      !(next.turnDarts || []).length && !next.legsFor && !next.legsAgainst &&
      (next.legNumber || 1) === 1;
    var prevProgress = prev && (prev.phase !== 'playing' || prev.lastTurn ||
      (prev.turnDarts || []).length || prev.legsFor || prev.legsAgainst ||
      (prev.legNumber || 1) > 1);
    var starting = next.phase === 'playing' && prev &&
      (prev.phase === 'setup' || prev.phase === 'matchOver' ||
       (freshNext && prevProgress));
    if (starting || !a || a.playerId !== playerId) {
      // Fresh match (or first sight of one, e.g. resumed/guest join):
      // start counting from here; earlier darts are not invented.
      if (next.phase === 'playing' || next.phase === 'legOver') {
        a = emptyMatch(playerId, next.mode);
      } else if (!a) {
        a = emptyMatch(playerId, next.mode);
      }
    }
    if (!prev) return { acc: a, finished: null };

    // Which darts were thrown between prev and next, and did a turn end?
    var thrown = [], turnEnded = null, throwerId = null;
    var prevDarts = Array.isArray(prev.turnDarts) ? prev.turnDarts : [];
    var nextDarts = Array.isArray(next.turnDarts) ? next.turnDarts : [];
    if (next.lastTurn && !sameTurn(prev.lastTurn, next.lastTurn)) {
      turnEnded = next.lastTurn;
      throwerId = next.lastTurn.playerId;
      var all = Array.isArray(next.lastTurn.darts) ? next.lastTurn.darts : [];
      // If prev was mid-turn for this player, only the new darts are
      // uncounted; if the whole turn arrived in one update, count it all.
      thrown = prev.currentPlayerId === throwerId ? all.slice(prevDarts.length) : all.slice();
    } else if (nextDarts.length > prevDarts.length) {
      throwerId = next.currentPlayerId;
      thrown = prev.currentPlayerId === throwerId
        ? nextDarts.slice(prevDarts.length) : nextDarts.slice();
    }

    if (throwerId === playerId && thrown.length) {
      thrown.forEach(function (d) {
        var score = intIn(d && d.score, 0, 60);
        a.darts += 1;
        a.points += score;
        a.turnPoints += score;
      });
    }
    if (turnEnded && throwerId === playerId) {
      var total = (turnEnded.darts || []).reduce(function (sum, d) {
        return sum + intIn(d && d.score, 0, 60);
      }, 0);
      if (turnEnded.bust) a.points -= a.turnPoints; // bust turn scores 0
      else if (total === 180) a.oneEighties += 1;
      if (turnEnded.checkout && (a.mode === 301 || a.mode === 501) &&
          prev.currentPlayerId === playerId) {
        // Checkout = remaining at the start of the finishing turn.
        var out = intIn(prev.turnStartRemaining, 0, 170);
        if (out > a.bestCheckout) a.bestCheckout = out;
      }
      a.turnPoints = 0;
    } else if (turnEnded) {
      a.turnPoints = 0;
    }

    if (prev.phase !== 'matchOver' && next.phase === 'matchOver') {
      var finished = {
        at: now || Date.now(), mode: a.mode,
        won: next.matchWinnerId === playerId,
        legsFor: intIn(next.legsFor, 0, 99),
        legsAgainst: intIn(next.legsAgainst, 0, 99),
        darts: a.darts, points: a.points,
        oneEighties: a.oneEighties, bestCheckout: a.bestCheckout,
      };
      return { acc: null, finished: finished };
    }
    return { acc: a, finished: null };
  }

  return { STATS_KEY: STATS_KEY, MATCH_KEY: MATCH_KEY, RECENT_CAP: RECENT_CAP,
    emptyStats: emptyStats, normalizeStats: normalizeStats,
    recordMatch: recordMatch, summarize: summarize,
    emptyMatch: emptyMatch, normalizeMatch: normalizeMatch,
    observeMatch: observeMatch };
});
