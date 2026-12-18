// Subtle table feel: pure event diff + sound specs + flight easing,
// shared by the web game and the RN app (src/fx.js is the same file).
// No state, no rules, no network: callers snapshot before/after a
// render and animate a ghost overlay. The real tile is already in
// place underneath, so a failed/skipped animation changes nothing.
(function (root) {
  'use strict';

  // Sound recipes, deliberately quiet (gain <= 0.05) and short.
  // kind: 'knock' wooden tile tap, 'slide' soft boneyard slide,
  // 'tick' selection, 'score' two soft taps when points land.
  var SOUNDS = {
    draw:   { kind: 'slide', gain: 0.022, dur: 0.11, from: 900, to: 420 },
    play:   { kind: 'knock', gain: 0.045, dur: 0.09, from: 210, to: 95 },
    select: { kind: 'tick',  gain: 0.010, dur: 0.035, from: 640, to: 520 },
    score:  { kind: 'knock', gain: 0.032, dur: 0.08, from: 330, to: 170, taps: 2, gap: 0.09 }
  };
  var FLIGHT_MS = { draw: 340, drawOther: 300, play: 380 };

  function tileKey(t) { return t ? t[0] + '-' + t[1] : ''; }
  function sameTile(a, b) {
    return !!a && !!b && ((a[0] === b[0] && a[1] === b[1]) ||
      (a[0] === b[1] && a[1] === b[0]));
  }
  // Snapshot shape (both clients build this from their own view):
  // { hand: [[a,b]..], boardCount, boneyard, phase, round,
  //   counts: {playerId: n}, lastPlay: {playerId, tile, points} | null }
  function lastPlayKey(lp) {
    return lp ? lp.playerId + ':' + tileKey(lp.tile) + ':' + (lp.end || '') : '';
  }
  function addedTile(prevHand, nextHand) {
    var pool = (prevHand || []).map(tileKey);
    var added = null;
    (nextHand || []).forEach(function (t) {
      var i = pool.indexOf(tileKey(t));
      if (i === -1) added = t; else pool.splice(i, 1);
    });
    return added;
  }

  // Events between two snapshots. Empty for first render, lobby,
  // round resets (board shrinks / round changes) and bulk hand syncs
  // (guest joining mid-hand) — never a cascade of ghosts.
  function diffFx(prev, next, myId) {
    if (!prev || !next) return [];
    if (next.phase === 'lobby' || next.phase === 'closed') return [];
    if (prev.round !== next.round) return [];
    if (next.boardCount < prev.boardCount) return [];
    var events = [];
    var played = next.boardCount === prev.boardCount + 1 &&
      next.lastPlay && lastPlayKey(next.lastPlay) !== lastPlayKey(prev.lastPlay);
    if (played) {
      events.push({ type: 'play', tile: next.lastPlay.tile,
        by: next.lastPlay.playerId, mine: next.lastPlay.playerId === myId,
        points: next.lastPlay.points || 0 });
      return events;
    }
    var grew = (next.hand || []).length - (prev.hand || []).length;
    // +1 tile is a real draw even when a guest's hand message lands
    // after the public boneyard count already dropped.
    if (grew === 1 && prev.phase !== 'roundOver' && prev.phase !== 'matchOver') {
      events.push({ type: 'draw', tile: addedTile(prev.hand, next.hand), mine: true });
      return events;
    }
    if (grew === 0 && next.boneyard === prev.boneyard - 1 && next.counts && prev.counts) {
      var ids = Object.keys(next.counts);
      for (var i = 0; i < ids.length; i++) {
        if (ids[i] !== myId && next.counts[ids[i]] === (prev.counts[ids[i]] || 0) + 1) {
          events.push({ type: 'drawOther', by: ids[i], mine: false });
          break;
        }
      }
    }
    return events;
  }

  // Frame-by-frame flight: t 0..1 -> eased progress + a low arc.
  // Subtle on purpose: max +6% scale, -3deg settling to flat,
  // lift is a fraction of the travel distance the caller applies.
  function flightFrame(t) {
    var x = Math.max(0, Math.min(1, t));
    var ease = 1 - Math.pow(1 - x, 3); // easeOutCubic
    var lift = Math.sin(Math.PI * x);
    return {
      progress: ease,
      lift: lift,
      scale: 1 + 0.06 * lift,
      rotate: -3 * (1 - ease) + 0,
      opacity: x < 0.08 ? 0.55 + 0.45 * (x / 0.08) : 1
    };
  }

  function soundFor(event) {
    if (!event) return null;
    if (event.type === 'play') return event.points > 0 ? 'score' : 'play';
    if (event.type === 'draw') return 'draw';
    return null; // opponent draws stay silent — less obvious
  }

  var api = { SOUNDS: SOUNDS, FLIGHT_MS: FLIGHT_MS, tileKey: tileKey,
    sameTile: sameTile, diffFx: diffFx, flightFrame: flightFrame,
    soundFor: soundFor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DominoFx = api;
})(typeof window !== 'undefined' ? window : null);
