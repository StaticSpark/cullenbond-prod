// Pure game logic for the virtual darts website.
// No DOM, no storage — plain functions over plain state, testable with
// `node --test`. Loads in the browser as window.DartsLogic and in Node
// via module.exports. The app worker uses the identical geometry spec.
//
// Geometry (shared spec): logic coords x right, y up, double-ring outer
// radius = 1. Segment order clockwise from top:
//   [20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5]
// Each segment is 18 degrees, centered on its number, angle clockwise
// from top. Radii (WDF mm/170): bullseye r<=0.0374 (50, double for
// checkout), outer bull r<=0.0935 (25), triple 0.5847-0.6318 (x3),
// double 0.9529-1.0 (x2), r>1 miss, else single.
//
// Rules: 501/301, 2-4 players (human/bot), 3 darts a turn, double-out.
// Bust (below 0, exactly 1, or 0 without a double) voids the whole turn.
// Legs + match, first to 2 legs by default, leg starter alternates.
//
// Free game: points decide matches. Local score history lives in
// local-stats.js, on the device only.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.DartsLogic = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const RADII = {
    bullseye: 0.0374, // 6.35mm / 170mm (WDF: 12.7mm dia)
    outerBull: 0.0935, // 15.9 / 170 (31.8mm dia)
    tripleInner: 0.5847, // 99.4 / 170
    tripleOuter: 0.6318, // 107.4 / 170
    doubleInner: 0.9529, // 162 / 170 (8mm ring)
    doubleOuter: 1.0,
  };
  const ROOM_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I/L/O — easy to read aloud
  const START_SCORES = [301, 501, 'cricket', 'countup'];
  const COUNTUP_ROUNDS = 8; // Count-Up: 8 rounds each, highest total wins; tied leaders play extra rounds
  const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15, 25];
  function emptyMarks() { var m = {}; CRICKET_NUMBERS.forEach(function (n) { m[n] = 0; }); return m; }
  function markSymbol(n) { return n >= 3 ? '⊗' : n === 2 ? '✕' : n === 1 ? '/' : '·'; }
  function cricketMaps(players) { var marks = {}, points = {}; players.forEach(function (p) { marks[p.id] = emptyMarks(); points[p.id] = 0; }); return { marks: marks, points: points }; }
  // Gaussian sigma in logic coords; same as app DEFAULT_BOT_SIGMA.
  // 0.06 was elite-pro: sim avg turn 87, T20 on 27% of darts, 100+ on
  // 48% of turns. 0.095 + occasional T19 cover (below): avg turn ~61,
  // T20 ~11%, 100+ ~11%, 180 ~0.1% — a decent pub player, beatable.
  const BOT_SPREAD = 0.13; // same as app DEFAULT_BOT_SIGMA. Sim: avg turn ~49,
  // T20 ~4.9%/dart, 100+ ~3.5% — weaker than a random-release human in
  // the sweet zone (~63/turn aiming T20), far weaker than a timed one.
  // The bot was never hacking; the human throw was broken (see slingSigma).
  const BOT_COVER_T19 = 0.35; // scoring darts aimed at T19 instead of T20

  // ---- geometry -------------------------------------------------------

  // Score one dart at logic coords (x right, y up).
  // Returns { score, label, segment, multiplier, isDouble, x, y }.
  // segment is the board number (25 for outer bull, 50 for bullseye,
  // 0 for a miss). Bullseye counts as a double for checkout.
  function scoreAt(x, y) {
    const r = Math.hypot(x, y);
    if (r <= RADII.bullseye) {
      return { score: 50, label: 'Bull', segment: 50, multiplier: 2, isDouble: true, x, y };
    }
    if (r <= RADII.outerBull) {
      return { score: 25, label: '25', segment: 25, multiplier: 1, isDouble: false, x, y };
    }
    if (r > RADII.doubleOuter) {
      return { score: 0, label: 'Miss', segment: 0, multiplier: 0, isDouble: false, x, y };
    }
    // Angle clockwise from top, in degrees, 0..360.
    let deg = Math.atan2(x, y) * 180 / Math.PI;
    if (deg < 0) deg += 360;
    const idx = Math.floor(((deg + 9) % 360) / 18);
    const segment = SEGMENTS[idx];
    if (r >= RADII.tripleInner && r <= RADII.tripleOuter) {
      return { score: segment * 3, label: 'T' + segment, segment, multiplier: 3, isDouble: false, x, y };
    }
    if (r >= RADII.doubleInner && r <= RADII.doubleOuter) {
      return { score: segment * 2, label: 'D' + segment, segment, multiplier: 2, isDouble: true, x, y };
    }
    return { score: segment, label: String(segment), segment, multiplier: 1, isDouble: false, x, y };
  }

  // Center point of a target: pointFor(20, 3) is the middle of T20,
  // pointFor(50) the bullseye, pointFor(25) the outer bull.
  function pointFor(segment, multiplier) {
    if (segment === 50) return { x: 0, y: 0 };
    if (segment === 25) return { x: 0, y: (RADII.bullseye + RADII.outerBull) / 2 };
    const idx = SEGMENTS.indexOf(segment);
    if (idx === -1) return { x: 0, y: 0 };
    let r;
    if (multiplier === 3) r = (RADII.tripleInner + RADII.tripleOuter) / 2;
    else if (multiplier === 2) r = (RADII.doubleInner + RADII.doubleOuter) / 2;
    else r = 0.79; // fat single, between triple and double rings
    const rad = idx * 18 * Math.PI / 180; // clockwise from top
    return { x: r * Math.sin(rad), y: r * Math.cos(rad) };
  }

  // Aim point for a checkout label like 'T20', 'D16', 'Bull', '25', '11'.
  function pointForLabel(label) {
    if (label === 'Bull') return pointFor(50);
    if (label === '25') return pointFor(25);
    if (label[0] === 'T') return pointFor(parseInt(label.slice(1), 10), 3);
    if (label[0] === 'D') return pointFor(parseInt(label.slice(1), 10), 2);
    return pointFor(parseInt(label, 10), 1);
  }

  // ---- checkout -------------------------------------------------------

  // Every dart that can be thrown, for checkout search.
  function allDarts() {
    const darts = [];
    for (let n = 1; n <= 20; n += 1) {
      darts.push({ score: n, label: String(n), isDouble: false });
      darts.push({ score: n * 2, label: 'D' + n, isDouble: true });
      darts.push({ score: n * 3, label: 'T' + n, isDouble: false });
    }
    darts.push({ score: 25, label: '25', isDouble: false });
    darts.push({ score: 50, label: 'Bull', isDouble: true });
    return darts;
  }

  // Lower is a more natural setup dart: T20 first, then T19/T18,
  // fat singles, then the rest. Bull as a setup dart is a last resort.
  function setupRank(dart) {
    if (dart.label === 'T20') return 0;
    if (dart.label === 'T19') return 1;
    if (dart.label === 'T18') return 2;
    if (dart.label[0] === 'T') return 9;
    if (dart.label === 'Bull') return 12;
    if (dart.label === '25') return 8;
    if (dart.label[0] === 'D') return 10;
    return 3 + (20 - dart.score) / 100; // singles, 20 down
  }

  // Lower is a more natural finishing double: D20, D16, D18, then
  // doubles that split kindly, Bull in the middle of the pack.
  function finishRank(dart) {
    const order = ['D20', 'D16', 'D18', 'D12', 'D10', 'Bull', 'D8', 'D4', 'D2', 'D1'];
    const i = order.indexOf(dart.label);
    if (i !== -1) return i;
    return 10 + (20 - dart.score / 2) / 100;
  }

  // Checkout hint: array of labels finishing `remaining` in at most
  // `dartsLeft` darts (double-out), or null if it can't be done
  // (bogey numbers 169/168/166/165/163/162/159, or not enough darts).
  function checkoutHint(remaining, dartsLeft) {
    const darts = dartsLeft == null ? 3 : dartsLeft;
    if (!Number.isFinite(remaining) || remaining < 2 || darts < 1) return null;
    const all = allDarts();
    const finishers = all.filter((d) => d.isDouble);
    let best = null;
    let bestRank = null;
    function consider(combo) {
      // Fewest darts first, then most natural route: setup darts and
      // the finishing double weighted together, so 60 is 20-D20,
      // not T18-D3, and 80 stays T20-D10, not D20-D20.
      let weight = finishRank(combo[combo.length - 1]);
      combo.slice(0, -1).forEach((d) => { weight += setupRank(d); });
      const rank = [combo.length, weight];
      if (!bestRank || rank[0] < bestRank[0] ||
          (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
        best = combo;
        bestRank = rank;
      }
    }
    for (const fin of finishers) {
      if (fin.score === remaining) consider([fin]);
    }
    if (darts >= 2) {
      for (const a of all) {
        for (const fin of finishers) {
          if (a.score + fin.score === remaining) consider([a, fin]);
        }
      }
    }
    if (darts >= 3) {
      for (const a of all) {
        for (const b of all) {
          const left = remaining - a.score - b.score;
          if (left < 2) continue;
          for (const fin of finishers) {
            if (fin.score === left) consider([a, b, fin]);
          }
        }
      }
    }
    return best ? best.map((d) => d.label) : null;
  }

  // ---- match state ----------------------------------------------------
  //
  // State shape:
  // {
  //   roomCode, players: [{ id, name, type: 'human'|'bot' }],
  //   startScore: 301|501, legsToWin,
  //   phase: 'setup'|'playing'|'legOver'|'matchOver',
  //   legNumber, legStarterIdx, currentIdx,
  //   remaining: { [playerId]: score }, legsWon: { [playerId]: n },
  //   turnDarts: [scoreAt result], turnStartRemaining,
  //   lastTurn: null | { playerId, darts, bust, checkout },
  //   legWinnerId, matchWinnerId,
  // }

  function clone(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function cleanPlayers(list) {
    const src = Array.isArray(list) ? list.slice(0, 4) : [];
    while (src.length < 2) src.push({});
    return src.map((p, i) => {
      const type = p && p.type === 'bot' ? 'bot' : 'human';
      const name = p && typeof p.name === 'string' && p.name.trim()
        ? p.name.trim().slice(0, 24)
        : (type === 'bot' ? 'Bot ' + (i + 1) : 'Player ' + (i + 1));
      return { id: 'p' + (i + 1), name, type };
    });
  }

  function createInitialState() {
    const players = cleanPlayers([
      { name: 'You', type: 'human' },
      { name: 'Bot', type: 'bot' },
    ]);
    const remaining = {};
    const legsWon = {};
    players.forEach((p) => { remaining[p.id] = 501; legsWon[p.id] = 0; });
    return {
      roomCode: null,
      players,
      startScore: 501,
      legsToWin: 2,
      phase: 'setup',
      legNumber: 1,
      legStarterIdx: 0,
      currentIdx: 0,
      remaining,
      legsWon,
      turnDarts: [],
      turnStartRemaining: 501,
      marks: cricketMaps(players).marks,
      points: cricketMaps(players).points,
      turns: {},
      lastTurn: null,
      legWinnerId: null,
      matchWinnerId: null,
    };
  }

  // Replace the table (2-4 players).
  function setPlayers(state, list) {
    const next = clone(state);
    next.players = cleanPlayers(list);
    next.phase = 'setup';
    next.remaining = {};
    next.legsWon = {};
    next.players.forEach((p) => {
      next.remaining[p.id] = (next.startScore === 'cricket' || next.startScore === 'countup') ? 0 : next.startScore;
      next.legsWon[p.id] = 0;
    });
    next.currentIdx = 0;
    next.legStarterIdx = 0;
    next.legNumber = 1;
    next.turnDarts = [];
    next.marks = cricketMaps(next.players).marks;
    next.points = cricketMaps(next.players).points;
    next.turns = {};
    next.lastTurn = null;
    next.legWinnerId = null;
    next.matchWinnerId = null;
    return next;
  }

  function setStartScore(state, score) {
    if (!START_SCORES.includes(score)) return state;
    const next = clone(state);
    next.startScore = score;
    if (next.phase === 'setup') {
      next.players.forEach((p) => { next.remaining[p.id] = (score === 'cricket' || score === 'countup') ? 0 : score; });
      next.turnStartRemaining = (score === 'cricket' || score === 'countup') ? 0 : score;
    }
    return next;
  }

  function setLegsToWin(state, n) {
    if (![1, 2, 3].includes(n)) return state;
    const next = clone(state);
    next.legsToWin = n;
    return next;
  }

  // Start (or restart) the match. Keeps players and settings.
  function startMatch(state) {
    const next = clone(state);
    next.phase = 'playing';
    next.legNumber = 1;
    next.legStarterIdx = 0;
    next.currentIdx = 0;
    next.remaining = {};
    next.legsWon = {};
    next.players.forEach((p) => {
      next.remaining[p.id] = (next.startScore === 'cricket' || next.startScore === 'countup') ? 0 : next.startScore;
      next.legsWon[p.id] = 0;
    });
    next.marks = cricketMaps(next.players).marks;
    next.points = cricketMaps(next.players).points;
    next.turns = {};
    next.turnDarts = [];
    next.turnStartRemaining = (next.startScore === 'cricket' || next.startScore === 'countup') ? 0 : next.startScore;
    next.lastTurn = null;
    next.legWinnerId = null;
    next.matchWinnerId = null;
    return next;
  }

  function currentPlayer(state) {
    return state.players[state.currentIdx] || null;
  }

  function dartsLeft(state) {
    return 3 - state.turnDarts.length;
  }

  function advanceTurn(next) {
    next.currentIdx = (next.currentIdx + 1) % next.players.length;
    next.turnDarts = [];
    const id = next.players[next.currentIdx].id;
    next.turnStartRemaining = next.remaining[id];
  }

  // Cricket dart on an already-cloned state. Web geometry: bullseye
  // segment 50 (2 marks), outer bull 25 (1 mark).
  function throwCricketDart(next, player, dart) {
    if (!next.marks) { var cm = cricketMaps(next.players); next.marks = cm.marks; next.points = cm.points; }
    var num = dart.segment === 50 ? 25 : dart.segment;
    if (CRICKET_NUMBERS.indexOf(num) !== -1) {
      var hits = dart.segment === 50 ? 2 : dart.segment === 25 ? 1 : dart.multiplier;
      var before = next.marks[player.id][num] || 0;
      var extra = hits - Math.min(hits, Math.max(0, 3 - before));
      next.marks[player.id][num] = Math.min(3, before + hits);
      var opponentOpen = next.players.some(function (p) {
        return p.id !== player.id && (next.marks[p.id][num] || 0) < 3;
      });
      if (extra > 0 && opponentOpen) next.points[player.id] += extra * num;
    }
    var closedAll = CRICKET_NUMBERS.every(function (n) { return (next.marks[player.id][n] || 0) >= 3; });
    var lead = next.players.every(function (p) {
      return p.id === player.id || next.points[player.id] >= next.points[p.id];
    });
    if (closedAll && lead) {
      next.legsWon[player.id] += 1;
      next.legWinnerId = player.id;
      next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: false, checkout: true };
      if (next.legsWon[player.id] >= next.legsToWin) {
        next.phase = 'matchOver';
        next.matchWinnerId = player.id;
      } else next.phase = 'legOver';
      return next;
    }
    if (next.turnDarts.length >= 3) {
      next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: false, checkout: false };
      advanceTurn(next);
    }
    return next;
  }

  // Count-Up dart on an already-cloned state: score adds up, highest
  // total after COUNTUP_ROUNDS turns each wins the leg; tied leaders
  // play extra rounds (turns stay equal). No bust.
  function throwCountupDart(next, player, dart) {
    if (!next.points) { var cm = cricketMaps(next.players); next.marks = cm.marks; next.points = cm.points; }
    if (!next.turns) next.turns = {};
    next.points[player.id] = (next.points[player.id] || 0) + dart.score;
    if (next.turnDarts.length < 3) return next;
    next.turns[player.id] = (next.turns[player.id] || 0) + 1;
    next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: false, checkout: false };
    var allDone = next.players.every(function (p) { return (next.turns[p.id] || 0) >= COUNTUP_ROUNDS; })
      && next.players.every(function (p) { return (next.turns[p.id] || 0) === (next.turns[next.players[0].id] || 0); });
    if (allDone) {
      var best = Math.max.apply(null, next.players.map(function (p) { return next.points[p.id] || 0; }));
      var leaders = next.players.filter(function (p) { return (next.points[p.id] || 0) === best; });
      if (leaders.length === 1) {
        var winner = leaders[0];
        next.legsWon[winner.id] += 1;
        next.legWinnerId = winner.id;
        if (next.legsWon[winner.id] >= next.legsToWin) {
          next.phase = 'matchOver';
          next.matchWinnerId = winner.id;
        } else next.phase = 'legOver';
        return next;
      }
    }
    advanceTurn(next);
    return next;
  }

  // Throw one dart at logic coords. Handles bust (turn void, score
  // restored), checkout (leg/match win), and turn rotation.
  function throwDart(state, x, y) {
    if (state.phase !== 'playing') return state;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return state;
    if (!Array.isArray(state.turnDarts) || state.turnDarts.length >= 3) return state; // no 4th dart
    const next = clone(state);
    const player = next.players[next.currentIdx];
    const dart = scoreAt(x, y);
    next.turnDarts.push(dart);
    if (next.startScore === 'cricket') return throwCricketDart(next, player, dart);
    if (next.startScore === 'countup') return throwCountupDart(next, player, dart);
    const left = next.remaining[player.id] - dart.score;

    const bust = left < 0 || left === 1 || (left === 0 && !dart.isDouble);
    if (bust) {
      next.remaining[player.id] = next.turnStartRemaining;
      next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: true, checkout: false };
      advanceTurn(next);
      return next;
    }
    next.remaining[player.id] = left;

    if (left === 0) { // dart.isDouble is guaranteed here
      next.legsWon[player.id] += 1;
      next.legWinnerId = player.id;
      next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: false, checkout: true };
      if (next.legsWon[player.id] >= next.legsToWin) {
        next.phase = 'matchOver';
        next.matchWinnerId = player.id;
      } else {
        next.phase = 'legOver';
      }
      return next;
    }

    if (next.turnDarts.length >= 3) {
      next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: false, checkout: false };
      advanceTurn(next);
    }
    return next;
  }

  // Practice: solo, unlimited darts — but the 501 countdown counts.
  // Player 0 always throws (seat 2 is a dummy that never scores); bust
  // reverts as usual, a double-out checkout is counted in legsWon and
  // immediately resets to a fresh 501 instead of ending a leg/match.
  // (2026-12-21: practice previously bypassed throwDart entirely, so
  // points never counted. Mirrors RN applyPracticeDart.)
  function applyPracticeDart(state, x, y) {
    const pinned = state.currentIdx === 0 ? state : { ...state, currentIdx: 0 };
    const next = throwDart(pinned, x, y);
    if (next === pinned) return state; // not playing / bad coords / 4th dart
    if (next.phase === 'legOver' || next.phase === 'matchOver') {
      const start = (next.startScore === 'cricket' || next.startScore === 'countup') ? 0 : next.startScore;
      next.remaining[next.players[0].id] = start;
      next.currentIdx = 0;
      next.turnDarts = [];
      next.turnStartRemaining = start;
      next.phase = 'playing';
      next.legNumber += 1;
      next.legWinnerId = null;
      next.matchWinnerId = null;
      next.banner = 'CHECKOUT';
      return next;
    }
    next.banner = null;
    if (next.currentIdx !== 0) {
      // Turn ended (3 darts or bust): hand it straight back to player 0.
      next.currentIdx = 0;
      next.turnStartRemaining = next.remaining[next.players[0].id];
    }
    return next;
  }

  // Next leg after a leg win: scores reset, starter alternates.
  function nextLeg(state) {
    if (state.phase !== 'legOver') return state;
    const next = clone(state);
    next.legNumber += 1;
    next.legStarterIdx = (next.legStarterIdx + 1) % next.players.length;
    next.currentIdx = next.legStarterIdx;
    next.players.forEach((p) => { next.remaining[p.id] = (next.startScore === 'cricket' || next.startScore === 'countup') ? 0 : next.startScore; });
    next.marks = cricketMaps(next.players).marks;
    next.points = cricketMaps(next.players).points;
    next.turns = {};
    next.turnDarts = [];
    next.turnStartRemaining = (next.startScore === 'cricket' || next.startScore === 'countup') ? 0 : next.startScore;
    next.lastTurn = null;
    next.legWinnerId = null;
    next.phase = 'playing';
    return next;
  }

  // ---- bots -----------------------------------------------------------

  // Standard-normal sample (Box-Muller) from an injectable rng.
  function gaussian(rng) {
    const r = typeof rng === 'function' ? rng : Math.random;
    let u = 0;
    let v = 0;
    while (u === 0) u = r();
    while (v === 0) v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // Where a bot aims: first dart of the checkout if there is one,
  // a leave-a-double single late, otherwise T20 — with an occasional
  // T19 cover shot on scoring darts when an rng is passed (bot throws
  // pass one; plain botAim(state) stays deterministic T20). Never on
  // a checkout or low enough for T19 to bust.
  function botAim(state, rng) {
    const player = currentPlayer(state);
    if (state.startScore === 'countup') return pointFor(20, 3);
    if (state.startScore === 'cricket' && state.marks) {
      for (var i = 0; i < CRICKET_NUMBERS.length; i += 1) {
        var n = CRICKET_NUMBERS[i];
        if ((state.marks[player.id][n] || 0) < 3) return n === 25 ? pointFor(50) : pointFor(n, 3);
      }
      for (var j = 0; j < CRICKET_NUMBERS.length; j += 1) {
        var m = CRICKET_NUMBERS[j];
        var open = state.players.some(function (p) { return p.id !== player.id && (state.marks[p.id][m] || 0) < 3; });
        if (open) return m === 25 ? pointFor(50) : pointFor(m, 3);
      }
      return pointFor(50);
    }
    const remaining = state.remaining[player.id];
    const hint = checkoutHint(remaining, dartsLeft(state));
    if (hint) return pointForLabel(hint[0]);
    if (remaining <= 70) {
      // Leave 32 or 40 if a single can do it; else leave an even double.
      for (const leave of [32, 40, 36, 24, 16]) {
        const single = remaining - leave;
        if (single >= 1 && single <= 20) return pointFor(single, 1);
      }
      if (remaining % 2 === 1 && remaining > 2) return pointFor(1, 1);
    }
    if (typeof rng === 'function' && remaining > 70 && rng() < BOT_COVER_T19) {
      return pointFor(19, 3);
    }
    return pointFor(20, 3);
  }

  // One bot dart: aim plus Gaussian spread. rng injectable for tests.
  function botThrow(state, rng, spread) {
    if (state.phase !== 'playing') return state;
    const aim = botAim(state, rng);
    const sigma = spread == null ? BOT_SPREAD : spread;
    return throwDart(
      state,
      aim.x + gaussian(rng) * sigma,
      aim.y + gaussian(rng) * sigma
    );
  }

  // A whole bot turn: up to 3 darts, stopping on bust/checkout
  // (throwDart rotates the turn, so watch whose turn it is).
  function botTakeTurn(state, rng, spread) {
    let next = state;
    const who = next.currentIdx;
    let guard = 0;
    while (next.phase === 'playing' && next.currentIdx === who && guard < 3) {
      next = botThrow(next, rng, spread);
      guard += 1;
    }
    return next;
  }

  // ---- room codes -----------------------------------------------------

  // ---------------------------------------------------------------------------
  // Slingshot throw: pull back (drag down) to charge power, release to throw.
  // Power 0..1. Weak pulls drop low; the sweet zone (0.45-0.78) is steadiest;
  // overpulling grows wobble fast. Steer is a logic-x offset from pulling
  // sideways (pull left -> dart goes right, like a real slingshot).
  // ---------------------------------------------------------------------------

  // maxDragPx is the CSS-px pull for full power. 110, not 160/170:
  // the pouch sits ~85px above the viewport bottom (grabbed at its
  // center), so a 72-125px sweet zone was physically unreachable
  // with a mouse — normal 30-50px pulls always read "weak". At 110
  // the sweet zone is a 50-86px pull and drop ends at ~39px.
  const SLING = { minPower: 0.1, sweetLow: 0.35, sweetHigh: 0.8, maxDragPx: 160 }; // real pull-back: sweet 56-120px

  function pullPower(dragDownPx, maxDragPx) {
    const max = Number.isFinite(maxDragPx) && maxDragPx > 0 ? maxDragPx : SLING.maxDragPx;
    const d = Number.isFinite(dragDownPx) ? dragDownPx : 0;
    return Math.max(0, Math.min(1, d / max));
  }

  function slingSigma(power) {
    const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0));
    // Weak pulls are WILD, not precise: the old curve made a 16px pull
    // (p=0.1, sigma 0.061) drop a T20 aim straight into the bull 57% of
    // the time for a 65/turn exploit. Now sigma blows up below sweet
    // (p=0.1 -> 0.235), so drop-compensating a weak pull hits Bull ~1%.
    // Sweet zone is flat-ish (0.085 -> 0.105): the old 0.09 -> 0.14 made
    // the far half of "green" a trap (turn 65 at p=0.35, 43 at p=0.75).
    if (p < SLING.sweetLow) return 0.1 + 0.6 * (SLING.sweetLow - p);
    if (p <= SLING.sweetHigh) return 0.1 + 0.02 * ((p - SLING.sweetLow) / (SLING.sweetHigh - SLING.sweetLow));
    return 0.12 * Math.exp(6 * (p - SLING.sweetHigh));
  }
  
  // The ONE wobble formula: crosshair display and release landing must
  // use this exact offset, or timing the crosshair is a lie (the app
  // once displayed sin(t/85ms)/cos(t/110ms) but released on this curve).
  // Residual gaussian on release is WOBBLE_RESIDUAL * sigma, so a
  // well-timed release can hit every number (triples/doubles ~38%,
  // bull ~28% in sim) while a random release stays rough (~13%/19%/5%).
  const WOBBLE_RESIDUAL = 0.65; // v20261218u: timed T20 was 34% (too easy); now ~23% High
  function wobbleOffset(nowMs, sigma) {
    const sg = Number.isFinite(sigma) ? sigma : 0;
    const t = (Number.isFinite(nowMs) ? nowMs : 0) / 1000;
    const amp = 0.8 + 0.4 * Math.sin(t * 1.9); // breathing ring: release when it shrinks (v20261218u)
  return { x: Math.sin(t * 2.7) * sg * amp, y: Math.sin(t * 3.9 + 1.3) * sg * amp, sigma: sg };
  }

  function slingDrop(power) {
    const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0));
    if (p < 0.35) return (0.35 - p) * 2.2; // weak pull drops low
    if (p > SLING.sweetHigh) return -0.06 * (1 - Math.exp(-(p - SLING.sweetHigh) / 0.08)); // soft cap: max pull = just above double ring, never launched (v20261218u) // Dec18: D20 shot really high; gentler overshoot
    return 0;
  }

  function slingZone(power) {
    const p = Number.isFinite(power) ? power : 0;
    if (p < SLING.minPower) return 'tap';
    if (p < SLING.sweetLow) return 'weak';
    if (p <= SLING.sweetHigh) return 'sweet';
    return 'wild';
  }

  // Landing point for a slingshot release at an aim point.
  // Aim assist (Pro Darts-style): scales wobble sigma only, never sold.
  const ASSIST = { high: 0.95, med: 1.15, off: 1.6 }; // v20261218u: High timed T20 34%->23%, random ~10%
  function assistScale(name) {
    return Object.prototype.hasOwnProperty.call(ASSIST, name) ? ASSIST[name] : 1.0;
  }

  // Flick-up alternate throw: upward velocity (px/ms) -> same 0..1 power
  // curve as the slingshot pull. Sweet is ~0.78-1.24 px/ms (an 80px
  // flick in ~100ms); the old 0.92-1.45 window read normal mouse
  // flicks (60-100px in 100-150ms) as weak.
  function flickPower(velocityPxPerMs, dragUpPx) {
    const v = Number.isFinite(velocityPxPerMs) ? velocityPxPerMs : 0;
    const d = Number.isFinite(dragUpPx) ? dragUpPx : 0;
    if (d < 12 || v < 0.12) return 0;
    return Math.max(0, Math.min(1, (v - 0.05) / 0.9)); // short flick sweet
  }

  // Board budget: min(width-16, 62vh, 560) — no-scroll game screen.
  function boardSizeFor(width, height) {
    const w = Number.isFinite(width) ? width : 390;
    const h = Number.isFinite(height) ? height : 844;
    return Math.max(180, Math.floor(h >= w ? Math.min(w - 48, h * 0.44, 460) : Math.min(w * 0.42, h - 110, 460))); // portrait-first 2026-12-21
  }

  function slingLanding(aim, power, steer, rng, assist) {
    const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0));
    const scale = Number.isFinite(assist) ? Math.max(0.2, Math.min(1.6, assist)) /* floor < High residual 0.2625: High<Med<Off spread */ : 1;
    const sigma = slingSigma(p) * scale;
    const x = aim.x + (Number.isFinite(steer) ? steer : 0) + gaussian(rng) * sigma;
    const y = aim.y - slingDrop(p) + gaussian(rng) * sigma;
    return { ...scoreAt(x, y), power: p, sigma };
  }

  function cryptoRng() {
    try {
      const c = typeof globalThis !== 'undefined' && globalThis.crypto;
      if (c && typeof c.getRandomValues === 'function') {
        const a = new Uint32Array(1); c.getRandomValues(a);
        return a[0] / 0x100000000;
      }
    } catch (e) { /* fallback below */ }
    return Math.random();
  }
  function genRoomCode(rng) {
    const r = typeof rng === 'function' ? rng : cryptoRng;
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += ROOM_LETTERS[Math.floor(r() * ROOM_LETTERS.length) % ROOM_LETTERS.length];
    }
    return code;
  }

  function normalizeRoomCode(input) {
    if (typeof input !== 'string') return null;
    const s = input.trim().toUpperCase();
    // Pasted join link / spaced or hyphenated code still joins; generated
    // codes never contain I/L/O, so those fail fast instead of a 36s
    // broker rotation chasing a room that cannot exist.
    const m = s.match(/(?:JOIN=|JOIN\/)([A-Z0-9]{2}-[A-Z0-9]{2}|[A-Z0-9]{4})(?![A-Z0-9-])/);
    const code = m ? m[1].replace(/-/g, '') : s.replace(/[\s-]/g, '');
    /*gn-fix2-20261224: digit party codes (FX24) join as-is; legacy letter codes
      still fail fast on I/L/O. */
    if (/[0-9]/.test(code)) return /^[A-Z0-9]{4}$/.test(code) ? code : null;
    return /^[A-Z]{4}$/.test(code) && !/[ILO]/.test(code) ? code : null;
  }

  return {
    SEGMENTS, RADII, ROOM_LETTERS,
    START_SCORES, COUNTUP_ROUNDS, CRICKET_NUMBERS, BOT_SPREAD, BOT_COVER_T19, SLING,
    emptyMarks, markSymbol, scoreAt, pointFor, pointForLabel,
    checkoutHint, createInitialState, setPlayers, setStartScore,
    setLegsToWin, startMatch, currentPlayer, dartsLeft, throwDart, applyPracticeDart,
    nextLeg, gaussian, botAim, botThrow, botTakeTurn,
    pullPower, slingSigma, slingDrop, slingZone, slingLanding,
    WOBBLE_RESIDUAL, wobbleOffset,
    ASSIST, assistScale, flickPower, boardSizeFor,
    genRoomCode, normalizeRoomCode,
  };
});
