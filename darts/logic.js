// Pure game logic for the virtual darts mock-money website.
// No DOM, no storage — plain functions over plain state, testable with
// `node --test`. Loads in the browser as window.DartsLogic and in Node
// via module.exports. The app worker uses the identical geometry spec.
//
// Geometry (shared spec): logic coords x right, y up, double-ring outer
// radius = 1. Segment order clockwise from top:
//   [20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5]
// Each segment is 18 degrees, centered on its number, angle clockwise
// from top. Radii: bullseye r<=0.037 (50, counts as double for
// checkout), outer bull r<=0.094 (25, not a double), triple ring
// 0.582-0.629 (x3), double ring 0.953-1.0 (x2), r>1 miss, else single.
//
// Rules: 501/301, 2-4 players (human/bot), 3 darts a turn, double-out.
// Bust (below 0, exactly 1, or 0 without a double) voids the whole turn.
// Legs + match, first to 2 legs by default, leg starter alternates.
//
// Mock money: every player starts with $20 mock. Balance = 20 + net
// (+ any mock top-ups). No real money ever moves.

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
    bullseye: 0.037,
    outerBull: 0.094,
    tripleInner: 0.582,
    tripleOuter: 0.629,
    doubleInner: 0.953,
    doubleOuter: 1.0,
  };
  const ROOM_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I/L/O — easy to read aloud
  const STAKES = [1, 5];
  const START_BALANCE = 20; // mock dollars
  const TOP_UP = 20; // mock dollars per top-up tap
  const START_SCORES = [301, 501, 'cricket'];
  const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15, 25];
  function emptyMarks() { var m = {}; CRICKET_NUMBERS.forEach(function (n) { m[n] = 0; }); return m; }
  function markSymbol(n) { return n >= 3 ? '⊗' : n === 2 ? '✕' : n === 1 ? '/' : '·'; }
  function cricketMaps(players) { var marks = {}, points = {}; players.forEach(function (p) { marks[p.id] = emptyMarks(); points[p.id] = 0; }); return { marks: marks, points: points }; }
  const BOT_SPREAD = 0.045; // Gaussian sigma in logic coords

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
  //   pot, ledger, topUps,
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
      lastTurn: null,
      legWinnerId: null,
      matchWinnerId: null,
      pot: null,
      ledger: [],
      topUps: {},
    };
  }

  // Replace the table (2-4 players). Any pot is cleared — the people
  // changed — but the mock ledger/top-ups stay by seat id.
  function setPlayers(state, list) {
    const next = clone(state);
    next.players = cleanPlayers(list);
    next.pot = null;
    next.phase = 'setup';
    next.remaining = {};
    next.legsWon = {};
    next.players.forEach((p) => {
      next.remaining[p.id] = next.startScore;
      next.legsWon[p.id] = 0;
    });
    next.currentIdx = 0;
    next.legStarterIdx = 0;
    next.legNumber = 1;
    next.turnDarts = [];
    next.marks = cricketMaps(next.players).marks;
    next.points = cricketMaps(next.players).points;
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
      next.players.forEach((p) => { next.remaining[p.id] = score === 'cricket' ? 0 : score; });
      next.turnStartRemaining = score === 'cricket' ? 0 : score;
    }
    return next;
  }

  function setLegsToWin(state, n) {
    if (![1, 2, 3].includes(n)) return state;
    const next = clone(state);
    next.legsToWin = n;
    return next;
  }

  // Start (or restart) the match. Keeps players, pot, ledger, top-ups.
  function startMatch(state) {
    const next = clone(state);
    next.phase = 'playing';
    next.legNumber = 1;
    next.legStarterIdx = 0;
    next.currentIdx = 0;
    next.remaining = {};
    next.legsWon = {};
    next.players.forEach((p) => {
      next.remaining[p.id] = next.startScore === 'cricket' ? 0 : next.startScore;
      next.legsWon[p.id] = 0;
    });
    next.marks = cricketMaps(next.players).marks;
    next.points = cricketMaps(next.players).points;
    next.turnDarts = [];
    next.turnStartRemaining = next.startScore === 'cricket' ? 0 : next.startScore;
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
        if (next.pot && next.pot.inIds.length >= 2 && next.pot.inIds.includes(player.id)) {
          return pickWinner(next, player.id);
        }
      } else next.phase = 'legOver';
      return next;
    }
    if (next.turnDarts.length >= 3) {
      next.lastTurn = { playerId: player.id, darts: next.turnDarts, bust: false, checkout: false };
      advanceTurn(next);
    }
    return next;
  }

  // Throw one dart at logic coords. Handles bust (turn void, score
  // restored), checkout (leg/match win), and turn rotation.
  function throwDart(state, x, y) {
    if (state.phase !== 'playing') return state;
    const next = clone(state);
    const player = next.players[next.currentIdx];
    const dart = scoreAt(x, y);
    next.turnDarts.push(dart);
    if (next.startScore === 'cricket') return throwCricketDart(next, player, dart);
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
        // Winner takes the pot, if they were in it.
        if (next.pot && next.pot.inIds.length >= 2 && next.pot.inIds.includes(player.id)) {
          return pickWinner(next, player.id);
        }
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

  // Next leg after a leg win: scores reset, starter alternates.
  function nextLeg(state) {
    if (state.phase !== 'legOver') return state;
    const next = clone(state);
    next.legNumber += 1;
    next.legStarterIdx = (next.legStarterIdx + 1) % next.players.length;
    next.currentIdx = next.legStarterIdx;
    next.players.forEach((p) => { next.remaining[p.id] = next.startScore === 'cricket' ? 0 : next.startScore; });
    next.marks = cricketMaps(next.players).marks;
    next.points = cricketMaps(next.players).points;
    next.turnDarts = [];
    next.turnStartRemaining = next.startScore === 'cricket' ? 0 : next.startScore;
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
  // a leave-a-double single late, otherwise T20.
  function botAim(state) {
    const player = currentPlayer(state);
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
    return pointFor(20, 3);
  }

  // One bot dart: aim plus Gaussian spread. rng injectable for tests.
  function botThrow(state, rng, spread) {
    if (state.phase !== 'playing') return state;
    const aim = botAim(state);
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

  const SLING = { minPower: 0.08, sweetLow: 0.45, sweetHigh: 0.78, maxDragPx: 220 };

  function pullPower(dragDownPx, maxDragPx) {
    const max = Number.isFinite(maxDragPx) && maxDragPx > 0 ? maxDragPx : SLING.maxDragPx;
    const d = Number.isFinite(dragDownPx) ? dragDownPx : 0;
    return Math.max(0, Math.min(1, d / max));
  }

  function slingSigma(power) {
    const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0));
    let sigma = 0.012 + 0.1 * Math.pow(p, 2.5);
    if (p >= SLING.sweetLow && p <= SLING.sweetHigh) sigma *= 0.7;
    return sigma;
  }

  function slingDrop(power) {
    const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0));
    if (p < 0.35) return (0.35 - p) * 1.1; // weak: falls low
    if (p > 0.9) return -(p - 0.9) * 0.5; // overpowered: sails high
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
  function slingLanding(aim, power, steer, rng) {
    const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0));
    const sigma = slingSigma(p);
    const x = aim.x + (Number.isFinite(steer) ? steer : 0) + gaussian(rng) * sigma;
    const y = aim.y - slingDrop(p) + gaussian(rng) * sigma;
    return { x, y, ...scoreAt(x, y), power: p, sigma };
  }

  function genRoomCode(rand) {
    const r = typeof rand === 'function' ? rand : Math.random;
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += ROOM_LETTERS[Math.floor(r() * ROOM_LETTERS.length) % ROOM_LETTERS.length];
    }
    return code;
  }

  function normalizeRoomCode(input) {
    if (typeof input !== 'string') return null;
    const code = input.trim().toUpperCase();
    return /^[A-Z]{4}$/.test(code) ? code : null;
  }

  // ---- mock pot / balances (same math as dominoes-web) ----------------

  function nextId(prefix, items) {
    let max = 0;
    items.forEach((item) => {
      const n = parseInt(String(item.id).slice(prefix.length), 10);
      if (Number.isFinite(n) && n > max) max = n;
    });
    return prefix + (max + 1);
  }

  function startPot(state, stake) {
    if (!STAKES.includes(stake)) return state;
    const next = clone(state);
    // Everyone starts IN; tap to sit out.
    next.pot = { stake, inIds: next.players.map((p) => p.id) };
    return next;
  }

  function togglePotPlayer(state, playerId) {
    if (!state.pot) return state;
    if (!state.players.some((p) => p.id === playerId)) return state;
    const next = clone(state);
    next.pot.inIds = next.pot.inIds.includes(playerId)
      ? next.pot.inIds.filter((id) => id !== playerId)
      : [...next.pot.inIds, playerId];
    return next;
  }

  function cancelPot(state) {
    if (!state.pot) return state;
    const next = clone(state);
    next.pot = null;
    return next;
  }

  function potTotal(pot) {
    if (!pot) return 0;
    return pot.stake * pot.inIds.length;
  }

  // Settle the pot: winner takes the whole pot. Needs 2+ players in,
  // and the winner must be one of them. Ledger only — no money moves.
  function pickWinner(state, winnerId) {
    if (!state.pot) return state;
    if (state.pot.inIds.length < 2) return state;
    if (!state.pot.inIds.includes(winnerId)) return state;
    const next = clone(state);
    next.ledger.push({
      id: nextId('l', next.ledger),
      winnerId,
      stake: next.pot.stake,
      inIds: [...next.pot.inIds],
      pot: potTotal(next.pot),
    });
    next.pot = null;
    return next;
  }

  // Per-player net across settled pots. Winner nets pot minus their own
  // stake; everyone else in nets minus their stake. Always sums to zero.
  function netLedger(state) {
    const net = {};
    state.players.forEach((p) => { net[p.id] = 0; });
    state.ledger.forEach((entry) => {
      entry.inIds.forEach((id) => {
        if (!(id in net)) net[id] = 0;
        net[id] -= entry.stake;
      });
      if (!(entry.winnerId in net)) net[entry.winnerId] = 0;
      net[entry.winnerId] += entry.pot;
    });
    return state.players.map((p) => ({ id: p.id, name: p.name, net: net[p.id] || 0 }));
  }

  // Mock top-up: +$20 mock when a balance runs low. Free, unlimited, fake.
  function topUp(state, playerId) {
    if (!state.players.some((p) => p.id === playerId)) return state;
    const next = clone(state);
    next.topUps[playerId] = (next.topUps[playerId] || 0) + TOP_UP;
    return next;
  }

  // Mock balance per player: $20 start + net + top-ups.
  function balances(state) {
    return netLedger(state).map((row) => ({
      id: row.id,
      name: row.name,
      net: row.net,
      balance: START_BALANCE + row.net + (state.topUps[row.id] || 0),
    }));
  }

  function formatMoney(amount) {
    if (amount > 0) return '+$' + amount;
    if (amount < 0) return '-$' + Math.abs(amount);
    return '$0';
  }

  return {
    SEGMENTS,
    RADII,
    STAKES,
    START_BALANCE,
    TOP_UP,
    START_SCORES,
    CRICKET_NUMBERS,
    emptyMarks,
    markSymbol,
    BOT_SPREAD,
    scoreAt,
    pointFor,
    pointForLabel,
    checkoutHint,
    createInitialState,
    setPlayers,
    setStartScore,
    setLegsToWin,
    startMatch,
    currentPlayer,
    dartsLeft,
    throwDart,
    nextLeg,
    gaussian,
    SLING,
    pullPower,
    slingSigma,
    slingDrop,
    slingZone,
    slingLanding,
    botAim,
    botThrow,
    botTakeTurn,
    genRoomCode,
    normalizeRoomCode,
    startPot,
    togglePotPlayer,
    cancelPot,
    potTotal,
    pickWinner,
    netLedger,
    topUp,
    balances,
    formatMoney,
  };
});
