/* Vendored from dominoes/src/game.js with browser wrapper. */
var module = typeof module !== 'undefined' ? module : { exports: {} };
'use strict';
/**
 * Pure dominoes game logic (double-6/9/12, draw game, virtual hands).
 * CommonJS, no Node-only APIs: works with `node --test`, React Native
 * (Babel interop), and in a browser behind a tiny `module` wrapper.
 *
 * Tiles are [a, b]. In a hand/boneyard a <= b. On the board a tile is
 * oriented so touching ends match: board[i][1] === board[i + 1][0].
 * Cross board (All Fives spinner): the opening double is the center
 * spinner and ALL FOUR outs are open from the start (Cullen's rule,
 * 2026-12-18) — left board[0][0], right board[last][1], the up arm
 * ('center', branch tiles oriented inner->outer) and the down arm
 * ('down', branchDown). An empty arm's out is the spinner's value.
 * Scoring (auto, in-play All Fives): after every play the open ends
 * are added up; a total that is a multiple of 5 scores that many
 * points for the player who just played. A double sitting on an open
 * end counts BOTH halves (5-5 on an end = 10); once it is played on
 * it stops counting and only the new end counts. The spinner counts
 * both halves until two of its arms are covered; from then on all
 * four ends count and each empty arm counts the spinner value
 * (Cullen's house rule: ends 2 + 3 + up 5 + down 5 = 15 scores 15).
 * This preserves every pre-2026-12-18 total: lone spinner 5+5=10,
 * one arm played 10+end, two opposite sides 2+3+5+5=15.
 * Round end still scores exact leftover pips (house rule).
 * Points win the match: first to matchTarget (default 150), checked
 * the moment points land, even mid-hand. Separate from points, the
 * mock-$ balance ledger tallies a friend bet (default $5/round,
 * locked before the match starts; no real money, bots never tally).
 * Dominoes has no credits; a supporter unlock is not credits.
 * Who starts: round 1 whoever holds the HIGHEST double must play
 * THAT double (only legal opening tile; UI names holder + tile).
 * No double in any hand -> redeal. Later rounds the winner of the
 * last round leads, picking a double for the spinner (drawing from
 * the boneyard until they hold one, if needed). If the boneyard
 * cannot supply a legal opening double (empty, or every double sits
 * in another hand), the leader may lead any tile instead of drawing
 * the whole boneyard or deadlocking.
 * Phases: 'drawing' (each player taps the boneyard to draw their own
 * hand) -> 'opening' (starter picks a double) -> 'playing'
 * -> 'roundOver'.
 *
 * Every transition returns a NEW state and never mutates its input.
 * An illegal transition returns the input state unchanged (same reference),
 * so callers can check `next === state` to detect rejection.
 */

var SET_SIZES = [6, 9, 12];
// Cullen's draw rules, every set: 2 players draw 9, 3 draw 7, 4 draw 5.
// Bigger sets (double-9/12) just leave more tiles in the boneyard.
var DRAW_COUNTS = {
  6: { 2: 9, 3: 7, 4: 5 },
  9: { 2: 9, 3: 7, 4: 5 },
  12: { 2: 9, 3: 7, 4: 5 },
};
function normalizeSetSize(v){ return SET_SIZES.indexOf(Number(v))>=0 ? Number(v) : 6; }
function drawCountFor(setSize, playerCount){ return DRAW_COUNTS[normalizeSetSize(setSize)][playerCount] || null; }
function setTileCount(setSize){ var n=normalizeSetSize(setSize); return (n+1)*(n+2)/2; }

// Points = how you win. First to MATCH_TARGET takes the match.
var MATCH_TARGET = 150;
function normalizeMatchTarget(v){
  var n = Number(v);
  return n > 0 && isFinite(n) ? Math.floor(n) : MATCH_TARGET;
}
// Mock-$ friend bet, locked pre-match. 0 = tally off.
var DEFAULT_STAKE = 5;
var STAKES = [0, 1, 5, 10];
function normalizeStake(v){
  if (v == null) return DEFAULT_STAKE;
  var n = Number(v);
  return STAKES.indexOf(n) >= 0 ? n : DEFAULT_STAKE;
}
function isBotPlayer(p){ return !p || !!p.bot || p.type === 'bot'; }
function createBalance(stake){ return { stake: normalizeStake(stake), entries: [] }; }
function cloneBalance(balance, stakeFallback){
  var b = balance && typeof balance === 'object' ? balance : null;
  var entries = b && Array.isArray(b.entries) ? b.entries.map(function (e) {
    return {
      id: String(e.id || e.roundKey || ''), roundKey: String(e.roundKey || e.id || ''),
      round: e.round || null, kind: e.kind === 'settle' ? 'settle' : 'round',
      winnerId: e.winnerId || null, winnerName: String(e.winnerName || ''),
      stake: Number(e.stake) || 0,
      debts: (Array.isArray(e.debts) ? e.debts : []).map(function (d) {
        return { fromId: d.fromId, fromName: String(d.fromName || d.fromId),
          toId: d.toId, toName: String(d.toName || d.toId), amount: Number(d.amount) || 0 };
      }),
      deltas: Object.assign({}, e.deltas || {}),
    };
  }) : [];
  return { stake: normalizeStake(b ? b.stake : stakeFallback), entries: entries };
}
// Net mock-$ per player id: + = owed to them, - = they owe.
function balanceNet(balance){
  var net = {};
  cloneBalance(balance).entries.forEach(function (e) {
    e.debts.forEach(function (d) {
      net[d.fromId] = (net[d.fromId] || 0) - d.amount;
      net[d.toId] = (net[d.toId] || 0) + d.amount;
    });
  });
  return net;
}
function money(n){
  var v = Math.round((Number(n) || 0) * 100) / 100;
  return (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(v % 1 ? 2 : 0);
}
// Record one round in the mock-$ ledger (mutates the cloned state).
// Each other human owes the winner the locked stake; bots never tally
// and a bot winner collects nothing. Idempotent per round number.
function recordBalanceRound(state, winnerId){
  var stake = state.balance ? state.balance.stake : DEFAULT_STAKE;
  if (!(stake > 0)) return;
  var winner = state.players.filter(function (p) { return p.id === winnerId; })[0];
  if (!winner || isBotPlayer(winner)) return;
  var humans = state.players.filter(function (p) { return !isBotPlayer(p); });
  if (humans.length < 2) return;
  var roundKey = 'r' + (state.roundNumber || 1);
  if (state.balance.entries.some(function (e) { return e.roundKey === roundKey; })) return;
  var debts = humans.filter(function (p) { return p.id !== winnerId; }).map(function (p) {
    return { fromId: p.id, fromName: p.name, toId: winnerId, toName: winner.name, amount: stake };
  });
  var deltas = {};
  debts.forEach(function (d) {
    deltas[d.fromId] = (deltas[d.fromId] || 0) - d.amount;
    deltas[d.toId] = (deltas[d.toId] || 0) + d.amount;
  });
  state.balance.entries.push({
    id: roundKey, roundKey: roundKey, round: state.roundNumber || 1,
    kind: 'round', winnerId: winnerId, winnerName: winner.name,
    stake: stake, debts: debts, deltas: deltas,
  });
}
// Mark a pair settled in person: offsetting entry, history kept.
function settleBalance(state, fromId, toId){
  if (!state || !state.balance) return state;
  var pairNet = 0; var fromName = fromId; var toName = toId;
  state.balance.entries.forEach(function (e) {
    e.debts.forEach(function (d) {
      if (d.fromId === fromId && d.toId === toId) { pairNet += d.amount; fromName = d.fromName; toName = d.toName; }
      if (d.fromId === toId && d.toId === fromId) { pairNet -= d.amount; toName = d.fromName; fromName = d.toName; }
    });
  });
  if (pairNet <= 0) return state;
  var next = cloneState(state);
  var key = 'settle:' + fromId + '->' + toId + ':' + next.balance.entries.length;
  var deltas = {}; deltas[fromId] = pairNet; deltas[toId] = -pairNet;
  next.balance.entries.push({
    id: key, roundKey: key, round: null, kind: 'settle',
    winnerId: null, winnerName: '', stake: 0,
    debts: [{ fromId: toId, fromName: toName, toId: fromId, toName: fromName, amount: pairNet }],
    deltas: deltas,
  });
  next.lastAction = 'settleBalance';
  return next;
}
function leaderOf(state){
  if (!state || !state.players || !state.players.length) return null;
  var best = null;
  state.players.forEach(function (p) {
    var score = (state.scores && state.scores[p.id]) || 0;
    if (!best || score > best.score) best = { id: p.id, name: p.name, score: score, tied: false };
    else if (score === best.score) best.tied = true;
  });
  return best;
}

// The one-line rule shown in-game.
var RULE_LINE =
  'Ends add to 5, 10, 15\u2026 to score \u00b7 double = both halves';

function createSet(setSize) {
  var max = normalizeSetSize(setSize);
  var tiles = [];
  for (var a = 0; a <= max; a++) {
    for (var b = a; b <= max; b++) tiles.push([a, b]);
  }
  return tiles; // double-6:28, double-9:55, double-12:91
}

// CSPRNG rand for shuffling (orchestrator 2026-12-19): a Math.random
// deal is predictable and hands are secret. Math.random fallback below
// is reachable only in PRACTICE: party/host creation already fails
// loudly without a CSPRNG (genRoomCode/randomToken throw), so no
// multiplayer deal can silently use the weak path. Tests inject rand.
function secureRand() {
  var c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c && typeof c.getRandomValues === 'function') {
    return c.getRandomValues(new Uint32Array(1))[0] / 4294967296;
  }
  if (typeof require === 'function') {
    try {
      var Crypto = require('expo-crypto');
      if (Crypto && Crypto.getRandomBytes) {
        var b = Crypto.getRandomBytes(4);
        return ((b[0] << 24) >>> 0) / 4294967296 + (b[1] << 16) / 4294967296
          + (b[2] << 8) / 4294967296 + b[3] / 4294967296;
      }
    } catch (e) { /* fall through */ }
  }
  return Math.random(); // practice-only, see above
}

function shuffle(tiles, rand) {
  var random = typeof rand === 'function' ? rand : secureRand;
  var out = tiles.map(function (t) { return [t[0], t[1]]; });
  for (var i = out.length - 1; i > 0; i--) {
    var j = Math.floor(random() * (i + 1));
    if (j < 0) j = 0;
    if (j > i) j = i;
    var tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}

function pipCount(hand) {
  var sum = 0;
  for (var i = 0; i < hand.length; i++) sum += hand[i][0] + hand[i][1];
  return sum;
}

function copyTiles(tiles) {
  return tiles.map(function (t) { return [t[0], t[1]]; });
}

function copyPlayers(players) {
  return players.map(function (p) {
    var copy = { id: p.id, name: p.name };
    if (p.bot || p.type === 'bot') copy.bot = true;
    return copy;
  });
}

function sortHand(hand) {
  hand.sort(function (a, b) {
    return (b[0] + b[1]) - (a[0] + a[1]) || b[0] - a[0];
  });
  return hand;
}

function cloneState(state) {
  var hands = {};
  state.players.forEach(function (p) {
    hands[p.id] = copyTiles(state.hands[p.id] || []);
  });
  var scores = {};
  state.players.forEach(function (p) { scores[p.id] = state.scores[p.id] || 0; });
  return {
    setSize: normalizeSetSize(state.setSize),
    players: copyPlayers(state.players),
    hands: hands,
    boneyard: copyTiles(state.boneyard || []),
    board: copyTiles(state.board || []),
    branch: copyTiles(state.branch || []),
    branchDown: copyTiles(state.branchDown || []),
    centerValue: state.centerValue != null ? state.centerValue : null,
    centerIndex: centerIndexOf(state.board, state.centerValue, state.centerIndex),
    openingLeaderId: state.openingLeaderId || null,
    openingReason: state.openingReason || null,
    openingDouble: state.openingDouble != null ? state.openingDouble : null,
    lastScore: state.lastScore
      ? { playerId: state.lastScore.playerId, points: state.lastScore.points, total: state.lastScore.total }
      : null,
    lastPlay: state.lastPlay
      ? { playerId: state.lastPlay.playerId, tile: state.lastPlay.tile.slice(), end: state.lastPlay.end, points: state.lastPlay.points || 0, opening: !!state.lastPlay.opening }
      : null,
    paused: !!state.paused,
    pauseRequestedBy: state.pauseRequestedBy || null,
    turn: state.turn,
    phase: state.phase,
    winnerId: state.winnerId != null ? state.winnerId : null,
    scores: scores,
    roundResult: state.roundResult
      ? {
          winnerId: state.roundResult.winnerId,
          points: state.roundResult.points,
          blocked: !!state.roundResult.blocked,
          fivesPoints: state.roundResult.fivesPoints || 0,
          leftovers: (state.roundResult.leftovers || []).map(function (l) {
            return { playerId: l.playerId, name: l.name, pips: l.pips };
          }),
        }
      : null,
    passStreak: state.passStreak || 0,
    roundNumber: state.roundNumber || 1,
    lastAction: state.lastAction || null,
    lastActionBy: state.lastActionBy || null,
    matchTarget: normalizeMatchTarget(state.matchTarget),
    matchWinnerId: state.matchWinnerId || null,
    balance: cloneBalance(state.balance),
  };
}

// Index of the spinner (opening double) inside board. Stored on state
// and shifted when tiles are prepended; inferred for older/manual
// states by finding the unique [d, d] tile.
function centerIndexOf(board, centerValue, stored) {
  if (!board || board.length === 0 || centerValue == null) return null;
  if (stored != null && board[stored] &&
      board[stored][0] === centerValue && board[stored][1] === centerValue) {
    return stored;
  }
  for (var i = 0; i < board.length; i++) {
    if (board[i][0] === centerValue && board[i][1] === centerValue) return i;
  }
  return null;
}

function deal(players, scores, rand, opening, options) {
  var roundNumber = (options && options.roundNumber) || 1;
  var setSize = normalizeSetSize(options && options.setSize);
  if (!players || players.length < 2 || players.length > 4) {
    throw new Error('dealGame needs 2-4 players');
  }
  // Auto-deal (Cullen): tiles are pulled for you — 9/7/5 by player
  // count, sorted, boneyard keeps the rest. No click-drawing.
  var target = drawCountFor(setSize, players.length);
  var leaderId = opening && opening.leaderId ? opening.leaderId : null;
  var deck; var hands; var best = null;
  for (var attempt = 0; attempt < 50; attempt++) {
    deck = shuffle(createSet(setSize), rand);
    hands = {};
    players.forEach(function (pl) {
      hands[pl.id] = sortHand(deck.splice(0, target));
    });
    if (leaderId) {
      // Winner leads with a double: only accept a deal where they hold
      // one or can draw one. Otherwise every double sits in opponents'
      // hands and the opening deadlocks (no play, no draw, no pass).
      var leaderCanOpen =
        (hands[leaderId] || []).some(function (t) { return t[0] === t[1]; }) ||
        deck.some(function (t) { return t[0] === t[1]; });
      if (leaderCanOpen) break;
      continue; // redeal automatically
    }
    best = highestDoubleHolder({ players: players, hands: hands });
    if (best) break;
    // Nobody holds a double: redeal automatically.
  }
  var keptScores = {};
  players.forEach(function (p) {
    keptScores[p.id] = scores && scores[p.id] ? scores[p.id] : 0;
  });
  return {
    setSize: setSize,
    players: copyPlayers(players),
    hands: hands,
    boneyard: deck,
    board: [],
    branch: [],
    branchDown: [],
    centerValue: null,
    centerIndex: null,
    openingLeaderId: leaderId || (best ? best.id : players[0].id),
    openingReason: opening && opening.reason ? opening.reason : 'highestDouble',
    openingDouble: leaderId ? null : best ? best.value : -1, // -1: redeal cap, any double may open
    lastScore: null,
    lastPlay: null,
    paused: false,
    pauseRequestedBy: null,
    turn: leaderId || (best ? best.id : players[0].id),
    phase: 'opening',
    winnerId: null,
    scores: keptScores,
    roundResult: null,
    passStreak: 0,
    roundNumber: roundNumber,
    lastAction: 'deal',
    lastActionBy: null,
    matchTarget: normalizeMatchTarget(options && options.matchTarget),
    matchWinnerId: null,
    balance: options && options.balance
      ? cloneBalance(options.balance)
      : createBalance(options && options.stakePerRound),
  };
}

function dealGame(players, rand, options) {
  if (rand && typeof rand === 'object') { options = rand; rand = null; }
  return deal(players, null, rand, null, options);
}

function startRound(state, rand) {
  // Match over -> a fresh match: points and mock-$ tally reset, the
  // locked stake and target carry over, highest double opens. A score
  // already at the target counts too (restored/legacy state that
  // never got its matchOver phase): first to the target won, so the
  // next round is a new match, never a round past the target.
  var target = normalizeMatchTarget(state.matchTarget);
  var reachedTarget = state.players.some(function (p) {
    return ((state.scores && state.scores[p.id]) || 0) >= target;
  });
  if (state.phase === 'matchOver' || state.matchWinnerId || reachedTarget) {
    return deal(state.players, null, rand, null, {
      setSize: state.setSize, roundNumber: 1,
      matchTarget: state.matchTarget,
      balance: createBalance(state.balance ? state.balance.stake : undefined),
    });
  }
  // Winner of the last round plays first next round (picks the opening
  // double). No winner yet (fresh match): highest double starts.
  var opening = state.winnerId
    ? { leaderId: state.winnerId, reason: 'winner' }
    : null;
  return deal(state.players, state.scores, rand, opening, {
    setSize: state.setSize, roundNumber: (state.roundNumber || 1) + 1,
    matchTarget: state.matchTarget, balance: state.balance,
  });
}

/** Highest double in any hand: { id, value } or null if nobody has one. */
function highestDoubleHolder(state) {
  var best = null;
  state.players.forEach(function (p) {
    (state.hands[p.id] || []).forEach(function (t) {
      if (t[0] === t[1] && (best === null || t[0] > best.value)) {
        best = { id: p.id, value: t[0] };
      }
    });
  });
  return best;
}

function drawTarget(state) {
  return drawCountFor(state.setSize, state.players.length);
}

/**
 * Are the spinner's up/down arms open? Yes — from the moment the
 * first double lands (Cullen's rule, 2026-12-18: "The first double
 * you should be able to go up and down"). No locking, ever, while a
 * spinner is on the board.
 */
function armsOpen(board, branch, centerValue, branchDown, centerIndex) {
  return centerValue != null && !!board && board.length > 0;
}

function openEnds(board, branch, centerValue, branchDown, centerIndex) {
  if (!board || board.length === 0) return null;
  var open = armsOpen(board, branch, centerValue, branchDown, centerIndex);
  var center = null;
  var down = null;
  if (open) {
    center = branch && branch.length ? branch[branch.length - 1][1] : centerValue;
    down = branchDown && branchDown.length
      ? branchDown[branchDown.length - 1][1]
      : centerValue;
  }
  return {
    left: board[0][0],
    right: board[board.length - 1][1],
    center: center, // up arm (3rd out), open from the first double
    down: down, // down arm (4th out), open from the first double
    armsOpen: open,
  };
}

function endsOf(state) {
  return openEnds(
    state.board, state.branch, state.centerValue, state.branchDown, state.centerIndex
  );
}

// What one open end contributes to the count: a double on the end
// counts both halves, any other tile only its outer half.
function endPart(end, tile, outer) {
  var isDouble = tile[0] === tile[1];
  return {
    end: end,
    outer: outer,
    double: isDouble,
    value: isDouble ? outer * 2 : outer,
  };
}

/**
 * All Fives count of the layout: { total, points, parts }.
 * points = total when total is a positive multiple of 5, else 0.
 * parts lists each counted end so the UI can show the addition.
 */
function countEnds(board, branch, centerValue, branchDown, centerIndex) {
  if (!board || board.length === 0) return { total: 0, points: 0, parts: [] };
  var parts = [];
  var leftTile = board[0];
  var rightTile = board[board.length - 1];
  if (centerValue == null) {
    if (board.length === 1) {
      // Lone manual lead: both halves count.
      parts.push({
        end: 'lead', outer: leftTile[0],
        double: leftTile[0] === leftTile[1],
        value: leftTile[0] + leftTile[1],
      });
    } else {
      // Plain line, no spinner.
      parts.push(endPart('left', leftTile, leftTile[0]));
      parts.push(endPart('right', rightTile, rightTile[1]));
    }
  } else {
    var idx = centerIndexOf(board, centerValue, centerIndex);
    var covered = {
      left: idx != null && idx > 0,
      right: idx != null && idx < board.length - 1,
      center: !!(branch && branch.length),
      down: !!(branchDown && branchDown.length),
    };
    var coveredCount = (covered.left ? 1 : 0) + (covered.right ? 1 : 0) +
      (covered.center ? 1 : 0) + (covered.down ? 1 : 0);
    var armPart = function (end) {
      if (end === 'left' && covered.left) return endPart('left', leftTile, leftTile[0]);
      if (end === 'right' && covered.right) return endPart('right', rightTile, rightTile[1]);
      if (end === 'center' && covered.center) {
        return endPart('center', branch[branch.length - 1], branch[branch.length - 1][1]);
      }
      if (end === 'down' && covered.down) {
        return endPart('down', branchDown[branchDown.length - 1], branchDown[branchDown.length - 1][1]);
      }
      return { end: end, outer: centerValue, double: false, value: centerValue, emptyArm: true };
    };
    if (coveredCount >= 2) {
      // Two or more arms covered: ALL FOUR ends count. An arm with no
      // tile yet still counts the spinner value (Cullen's table rule:
      // ends 2 + 3 + up 5 + down 5 = 15 scores 15).
      parts.push(armPart('left'));
      parts.push(armPart('right'));
      parts.push(armPart('center'));
      parts.push(armPart('down'));
    } else {
      // Lone spinner, or one arm played: spinner counts both halves
      // (once), plus the far end of the one played arm, if any.
      parts.push({
        end: 'spinner', outer: centerValue, double: true, value: centerValue * 2,
      });
      ['left', 'right', 'center', 'down'].forEach(function (end) {
        if (covered[end]) parts.push(armPart(end));
      });
    }
  }
  var total = parts.reduce(function (sum, part) { return sum + part.value; }, 0);
  return {
    total: total,
    points: total > 0 && total % 5 === 0 ? total : 0,
    parts: parts,
  };
}

function countOf(state) {
  return countEnds(
    state.board, state.branch, state.centerValue, state.branchDown, state.centerIndex
  );
}

function partLabel(part) {
  var arrow = part.end === 'center' ? '↑ ' : part.end === 'down' ? '↓ '
    : part.end === 'left' ? '← ' : part.end === 'right' ? '→ ' : '';
  if (part.end === 'spinner') return 'center (' + part.outer + '+' + part.outer + ')';
  if (part.double) return arrow + '(' + part.outer + '+' + part.outer + ')';
  return arrow + part.outer + (part.emptyArm ? ' (center)' : '');
}

/**
 * Designer fix 2 (backlog 2026-12-18b): the count equation is deleted.
 * End caps already show the open ends on the board; the only score
 * narration left is lastPlayLine ("Bot 1 played 4-6 · +15") plus the
 * floating +N over the played tile. Empty board still teaches the rule.
 */
function scoreLine(state) {
  if (!state || !state.board || state.board.length === 0) return RULE_LINE;
  return '';
}

/** Tap the boneyard to draw your own tile (drawing phase). */
function drawOwn(state, playerId) {
  if (!state || state.paused || state.phase !== 'drawing') return state;
  if (!state.hands[playerId]) return state;
  if (state.hands[playerId].length >= drawTarget(state)) return state;
  if (state.boneyard.length === 0) return state;
  var next = cloneState(state);
  next.hands[playerId].push(next.boneyard.pop());
  sortHand(next.hands[playerId]);
  next.lastAction = 'drawOwn';
  var allFull = next.players.every(function (p) {
    return next.hands[p.id].length >= drawTarget(next);
  });
  if (allFull) {
    next.phase = 'opening';
    if (next.openingLeaderId) {
      // Winner of the last round plays first: they pick the opening
      // double (drawing until they hold one, if they have none).
      next.turn = next.openingLeaderId;
    } else {
      // Round 1: highest-double holder must play that double.
      // Nobody holds a double -> redeal (standard All Fives variant).
      var best = highestDoubleHolder(next);
      if (!best) {
        next.players.forEach(function (pl) { next.hands[pl.id] = []; });
        next.boneyard = shuffle(createSet(next.setSize));
        next.phase = 'drawing';
        next.openingLeaderId = null;
        next.openingReason = 'redeal';
        next.openingDouble = null;
        next.turn = next.players[0].id;
        next.lastAction = 'redealNoDouble';
        return next;
      }
      next.openingLeaderId = best.id;
      next.openingReason = 'highestDouble';
      next.openingDouble = best.value;
      next.turn = best.id;
    }
  }
  return next;
}

/** Bot helper: draw a full hand in one go. */
function botDrawHand(state, playerId) {
  var next = state;
  while (next.phase === 'drawing' && next.hands[playerId] &&
         next.hands[playerId].length < drawTarget(next)) {
    var drawn = drawOwn(next, playerId);
    if (drawn === next) break;
    next = drawn;
  }
  return next;
}

/** Request / release a pause (turn timer). Any player, any live phase. */
function togglePause(state, playerId) {
  if (!state || state.phase === 'roundOver' || state.phase === 'matchOver') return state;
  if (!state.players.some(function (p) { return p.id === playerId; })) return state;
  var next = cloneState(state);
  next.paused = !state.paused;
  next.pauseRequestedBy = next.paused ? playerId : null;
  next.lastAction = next.paused ? 'pause' : 'resume';
  return next;
}

function legalMoves(state, playerId) {
  if (!state || state.turn !== playerId) return [];
  var hand = state.hands[playerId] || [];
  var moves = [];
  if (state.phase === 'opening') {
    // Round 1: ONLY the highest double is legal. Winner-led rounds:
    // any double (spinner). Other tiles dim in UI (not highlighted).
    hand.forEach(function (tile, tileIndex) {
      if (tile[0] === tile[1] &&
          (state.openingReason !== 'highestDouble' ||
           tile[0] === state.openingDouble || state.openingDouble === -1)) {
        moves.push({ tileIndex: tileIndex, tile: [tile[0], tile[1]], ends: ['center'] });
      }
    });
    if (moves.length === 0) {
      // Deadlock guard: leader holds no (legal) double and the boneyard
      // cannot supply one — let them lead any tile rather than freeze
      // the game or force them to draw the whole boneyard first. The
      // boneyard cannot supply one when it is empty OR when every
      // (legal) double sits in another hand. deal() redeals to prevent
      // this; this covers manual / restored / drawOwn states. A
      // length-only boneyard (guest reconstruction, faces hidden)
      // cannot prove it has no double, so the guard stays off there.
      var yard = state.boneyard;
      var yardCanSupply = false;
      if (yard && yard.length > 0) {
        yardCanSupply = !Array.isArray(yard) || yard.some(function (t) {
          return Array.isArray(t) && t[0] === t[1] &&
            (state.openingReason !== 'highestDouble' ||
             state.openingDouble === -1 || t[0] === state.openingDouble);
        });
      }
      if (!yardCanSupply) {
        hand.forEach(function (tile, tileIndex) {
          moves.push({ tileIndex: tileIndex, tile: [tile[0], tile[1]], ends: ['center'] });
        });
      }
    }
    return moves;
  }
  if (state.phase !== 'playing') return [];
  var ends = endsOf(state);
  hand.forEach(function (tile, tileIndex) {
    if (!ends) return;
    var playable = [];
    if (tile[0] === ends.left || tile[1] === ends.left) playable.push('left');
    if (ends.center != null && (tile[0] === ends.center || tile[1] === ends.center)) {
      playable.push('center'); // up arm, 3rd out
    }
    if (ends.down != null && (tile[0] === ends.down || tile[1] === ends.down)) {
      playable.push('down'); // down arm, 4th out
    }
    if (tile[0] === ends.right || tile[1] === ends.right) playable.push('right');
    if (playable.length) {
      moves.push({ tileIndex: tileIndex, tile: [tile[0], tile[1]], ends: playable });
    }
  });
  return moves;
}

/** Available moves for UI highlighting (gold tiles + which ends). */
function availableMoves(state, playerId) { return legalMoves(state, playerId); }
function nextPlayerId(state, playerId) {
  var idx = state.players.findIndex(function (p) { return p.id === playerId; });
  return state.players[(idx + 1) % state.players.length].id;
}

function endRound(state, winnerId, points, blocked, fivesPoints) {
  state.winnerId = winnerId;
  state.scores[winnerId] = (state.scores[winnerId] || 0) + points;
  state.roundResult = {
    winnerId: winnerId, points: points, blocked: blocked,
    fivesPoints: fivesPoints || 0,
    // 21h: every hand's leftover pips, so the round-end screen can
    // show each hand's leftover pips instead of one mystery total.
    leftovers: state.players.map(function (p) {
      return { playerId: p.id, name: p.name,
        pips: pipCount((state.hands && state.hands[p.id]) || []) };
    }),
  };
  recordBalanceRound(state, winnerId);
  if (state.scores[winnerId] >= normalizeMatchTarget(state.matchTarget)) {
    state.phase = 'matchOver';
    state.matchWinnerId = winnerId;
  } else {
    state.phase = 'roundOver';
  }
  return state;
}

function playTile(state, playerId, tileIndex, end) {
  if (!state || state.paused) return state;
  var move = legalMoves(state, playerId).filter(function (m) {
    return m.tileIndex === tileIndex && m.ends.indexOf(end) !== -1;
  })[0];
  if (!move) return state; // illegal: unchanged

  var next = cloneState(state);
  var tile = next.hands[playerId].splice(tileIndex, 1)[0];
  var ends = endsOf(next);
  if (!ends) {
    // Opening double becomes the center spinner of the cross. A
    // non-double can only open via the deadlock guard: plain lead,
    // no spinner arms.
    next.board = [[tile[0], tile[1]]];
    next.centerValue = tile[0] === tile[1] ? tile[0] : null;
    next.centerIndex = tile[0] === tile[1] ? 0 : null;
    next.branch = [];
    next.branchDown = [];
    next.phase = 'playing';
  } else if (end === 'center') {
    // Up arm off the spinner, oriented inner -> outer.
    next.branch.push(tile[0] === ends.center ? [tile[0], tile[1]] : [tile[1], tile[0]]);
  } else if (end === 'down') {
    // Down arm off the spinner, oriented inner -> outer.
    next.branchDown.push(tile[0] === ends.down ? [tile[0], tile[1]] : [tile[1], tile[0]]);
  } else if (end === 'right') {
    // Touching side (left of placed tile) must equal the right open end.
    next.board.push(tile[0] === ends.right ? [tile[0], tile[1]] : [tile[1], tile[0]]);
  } else {
    // Touching side (right of placed tile) must equal the left open end.
    next.board.unshift(tile[1] === ends.left ? [tile[0], tile[1]] : [tile[1], tile[0]]);
    if (next.centerIndex != null) next.centerIndex += 1;
  }
  next.passStreak = 0;
  next.lastAction = 'play';
  next.lastActionBy = playerId;

  // Auto-score (All Fives): open ends adding to a multiple of 5 score
  // immediately for the player who just played. A double on an end
  // counts both halves; played on, it stops counting (see countEnds).
  var count = countOf(next);
  next.lastScore = count.points > 0
    ? { playerId: playerId, points: count.points, total: count.total }
    : null;
  if (count.points > 0) {
    next.scores[playerId] = (next.scores[playerId] || 0) + count.points;
  }
  next.lastPlay = {
    playerId: playerId, tile: tile.slice(), end: end,
    points: count.points || 0, opening: !ends,
  };

  if (next.hands[playerId].length === 0) {
    var points = 0;
    next.players.forEach(function (p) {
      if (p.id !== playerId) points += pipCount(next.hands[p.id]);
    });
    return endRound(next, playerId, points, false, count.points); // turn stays on winner
  }
  // First to the target wins the match the moment the points land.
  if (count.points > 0 &&
      next.scores[playerId] >= normalizeMatchTarget(next.matchTarget)) {
    return endRound(next, playerId, 0, false, count.points);
  }
  next.turn = nextPlayerId(next, playerId);
  return next;
}


/**
 * Pre-move scoring preview (backlog 2026-12-19k): for every legal
 * tile/end, what playing there scores RIGHT NOW, before tapping.
 * points = All Fives points that play earns (0 = no score);
 * total = the open-end count after the play; endsRound = the play
 * empties the hand. Simulated with playTile itself, so preview can
 * never disagree with the real scoring. Guest states (boneyard as
 * {length}, other hands hidden) are normalized for simulation;
 * moves are taken from the ORIGINAL state first, so the opening
 * deadlock guard still evaluates on real data. Round-end leftover
 * pips are not in points (unknown to a guest) — endsRound flags it.
 */
function previewMoves(state, playerId) {
  if (!state) return [];
  var moves = legalMoves(state, playerId);
  if (!moves.length) return [];
  var sim = Object.assign({}, state, {
    scores: state.scores || {},
    hands: state.hands || {},
    boneyard: Array.isArray(state.boneyard) ? state.boneyard
      : (state.boneyard && state.boneyard.length > 0 ? [[0, 1]] : []),
  });
  return moves.map(function (m) {
    return {
      tileIndex: m.tileIndex,
      tile: m.tile.slice(),
      ends: m.ends.map(function (end) {
        var next = playTile(sim, playerId, m.tileIndex, end);
        var ok = next !== sim && next.lastPlay &&
          next.lastPlay.playerId === playerId;
        return {
          end: end,
          points: ok ? (next.lastPlay.points || 0) : 0,
          total: ok ? countOf(next).total : 0,
          endsRound: ok && (next.phase === 'roundOver' ||
            next.phase === 'matchOver'),
        };
      }),
    };
  });
}
// Best preview points for one tile across its ends (hand badge).
function previewBest(preview, tileIndex) {
  var best = 0;
  (preview || []).forEach(function (m) {
    if (m.tileIndex !== tileIndex) return;
    m.ends.forEach(function (e) { if (e.points > best) best = e.points; });
  });
  return best;
}

/**
 * Four-pieces board data (Cullen 2026-12-19 mock, behind flag):
 * four straight arms, one per piece, never wrapping/rotating.
 * Arms list tiles spinner-outward; open = value to match on that
 * arm (spinner value while the arm is empty). Renderer NOT wired:
 * 2x2-pieces vs plus-sign choice is Cullen's tap. This pure layout
 * is what either renderer consumes; flag stays false until then.
 */
var FOUR_PIECES_BOARD = false;
function fourPiecesLayout(state) {
  var board = (state && state.board) || [];
  var branch = (state && state.branch) || [];
  var branchDown = (state && state.branchDown) || [];
  var centerValue = state && state.centerValue != null ? state.centerValue : null;
  var ends = openEnds(board, branch, centerValue, branchDown,
    state && state.centerIndex);
  var arm = function (tiles, open) {
    return { tiles: copyTiles(tiles), open: open, straight: true };
  };
  if (!board.length || centerValue == null) {
    return {
      spinner: null, straight: true, totalTiles: board.length,
      arms: {
        left: arm([], ends ? ends.left : null),
        right: arm(board, ends ? ends.right : null),
        center: arm([], null), down: arm([], null),
      },
    };
  }
  var idx = centerIndexOf(board, centerValue, state.centerIndex);
  if (idx == null) idx = 0;
  // Left arm outward = board tiles left of spinner, nearest first,
  // halves flipped so each tile reads inner -> outer.
  var leftTiles = board.slice(0, idx).reverse().map(function (t) {
    return [t[1], t[0]];
  });
  return {
    spinner: [centerValue, centerValue], straight: true,
    totalTiles: board.length + branch.length + branchDown.length,
    arms: {
      left: arm(leftTiles, ends.left),
      right: arm(board.slice(idx + 1), ends.right),
      center: arm(branch, ends.center),
      down: arm(branchDown, ends.down),
    },
  };
}

function drawTile(state, playerId) {
  if (!state || state.paused || state.turn !== playerId) return state;
  if (state.phase !== 'playing' && state.phase !== 'opening') return state;
  if (state.boneyard.length === 0) return state;
  if (legalMoves(state, playerId).length > 0) return state;
  var next = cloneState(state);
  next.hands[playerId].push(next.boneyard.pop());
  sortHand(next.hands[playerId]);
  next.lastScore = null;
  next.lastAction = 'draw'; // turn stays with the drawer
  next.lastActionBy = playerId;
  return next;
}

function passTurn(state, playerId) {
  if (!state || state.paused || state.turn !== playerId) return state;
  if (state.phase !== 'playing' && state.phase !== 'opening') return state;
  if (state.boneyard.length > 0) return state;
  if (legalMoves(state, playerId).length > 0) return state;

  var next = cloneState(state);
  next.lastScore = null;
  next.lastAction = 'pass';
  next.lastActionBy = playerId;
  if (state.phase === 'opening') {
    // Leader cannot open and cannot draw: hand the lead on instead of
    // deadlocking. (legalMoves' any-tile guard normally pre-empts this;
    // it covers an empty hand.) The new leader did not win the last
    // round, so the opening reason changes with the lead.
    next.passStreak = (state.passStreak || 0) + 1;
    var nobodyHoldsTile = next.players.every(function (p) {
      return !(next.hands[p.id] || []).length;
    });
    if (nobodyHoldsTile) {
      // Nobody holds a tile and the boneyard is empty (pass requires
      // it): rotating the lead would loop forever. Redeal the same
      // round (points, mock-$ tally, target, stake kept) rather than
      // inventing a round winner.
      return deal(next.players, next.scores, null, null, {
        setSize: next.setSize, roundNumber: next.roundNumber || 1,
        matchTarget: next.matchTarget, balance: next.balance,
      });
    }
    next.turn = nextPlayerId(next, playerId);
    next.openingLeaderId = next.turn;
    next.openingReason = 'passedLead';
    next.openingDouble = null;
    return next;
  }
  next.passStreak = (state.passStreak || 0) + 1;

  if (next.passStreak >= next.players.length) {
    // Blocked: lowest pip hand wins; earliest player breaks a tie.
    var winnerId = next.players[0].id;
    var winnerPips = pipCount(next.hands[winnerId]);
    next.players.forEach(function (p) {
      var pips = pipCount(next.hands[p.id]);
      if (pips < winnerPips) { winnerId = p.id; winnerPips = pips; }
    });
    var others = 0;
    next.players.forEach(function (p) {
      if (p.id !== winnerId) others += pipCount(next.hands[p.id]);
    });
    return endRound(next, winnerId, Math.max(0, others - winnerPips), true);
  }
  next.turn = nextPlayerId(next, playerId);
  return next;
}

/**
 * One full bot turn: draw until playable (or boneyard empties), then play
 * the move that scores the most All Fives points, breaking ties with the
 * highest-pip tile (then lowest tileIndex / first end), or pass if still
 * stuck. Always terminates:
 * each draw shrinks the boneyard, then exactly one play or pass happens.
 * `rand` is accepted for API symmetry; the bot is deterministic.
 */
function botTakeTurn(state, playerId, rand) { // eslint-disable-line no-unused-vars
  if (!state || state.paused || state.turn !== playerId) return state;
  if (state.phase === 'drawing') return botDrawHand(state, playerId);
  if (state.phase !== 'playing' && state.phase !== 'opening') return state;
  var next = state;
  while (legalMoves(next, playerId).length === 0 && next.boneyard.length > 0) {
    var drawn = drawTile(next, playerId);
    if (drawn === next) break; // safety: never spin
    next = drawn;
  }
  var moves = legalMoves(next, playerId);
  if (moves.length === 0) return passTurn(next, playerId);
  var best = null;
  moves.forEach(function (m) {
    m.ends.forEach(function (end) {
      var trial = playTile(next, playerId, m.tileIndex, end);
      var scored = trial.lastScore ? trial.lastScore.points : 0;
      var pips = m.tile[0] + m.tile[1];
      if (!best || scored > best.scored ||
          (scored === best.scored && pips > best.pips)) {
        best = { tileIndex: m.tileIndex, end: end, scored: scored, pips: pips };
      }
    });
  });
  return playTile(next, playerId, best.tileIndex, best.end);
}

/** Everything every player may see. No hand faces, no boneyard faces. */
function publicState(state) {
  var counts = {};
  var scores = {};
  state.players.forEach(function (p) {
    counts[p.id] = (state.hands[p.id] || []).length;
    scores[p.id] = state.scores[p.id] || 0;
  });
  return {
    setSize: normalizeSetSize(state.setSize),
    players: copyPlayers(state.players),
    board: copyTiles(state.board || []),
    branch: copyTiles(state.branch || []),
    branchDown: copyTiles(state.branchDown || []),
    centerValue: state.centerValue != null ? state.centerValue : null,
    centerIndex: centerIndexOf(state.board, state.centerValue, state.centerIndex),
    openingLeaderId: state.openingLeaderId || null,
    openingReason: state.openingReason || null,
    openingDouble: state.openingDouble != null ? state.openingDouble : null,
    lastScore: state.lastScore
      ? { playerId: state.lastScore.playerId, points: state.lastScore.points, total: state.lastScore.total }
      : null,
    lastPlay: state.lastPlay
      ? { playerId: state.lastPlay.playerId, tile: state.lastPlay.tile.slice(), end: state.lastPlay.end, points: state.lastPlay.points || 0, opening: !!state.lastPlay.opening }
      : null,
    count: countOf(state),
    paused: !!state.paused,
    pauseRequestedBy: state.pauseRequestedBy || null,
    drawTarget: drawTarget(state),
    turn: state.turn,
    phase: state.phase,
    winnerId: state.winnerId != null ? state.winnerId : null,
    roundResult: state.roundResult
      ? {
          winnerId: state.roundResult.winnerId,
          points: state.roundResult.points,
          blocked: !!state.roundResult.blocked,
          fivesPoints: state.roundResult.fivesPoints || 0,
          leftovers: (state.roundResult.leftovers || []).map(function (l) {
            return { playerId: l.playerId, name: l.name, pips: l.pips };
          }),
        }
      : null,
    scores: scores,
    roundNumber: state.roundNumber || 1,
    matchTarget: normalizeMatchTarget(state.matchTarget),
    matchWinnerId: state.matchWinnerId || null,
    leaderId: leaderOf(state) ? leaderOf(state).id : null,
    balance: cloneBalance(state.balance),
    passStreak: state.passStreak || 0,
    lastAction: state.lastAction || null,
    lastActionBy: state.lastActionBy || null,
    boneyardCount: (state.boneyard || []).length,
    // Deadlock-guard lead (web guest reconstruction): the leader may
    // lead any tile because no legal double is in hand or boneyard.
    // Guests only see a boneyard count, which cannot prove this.
    openingAnyTile: state.phase === 'opening' &&
      legalMoves(state, state.turn).length > 0 &&
      legalMoves(state, state.turn).every(function (m) {
        return m.tile[0] !== m.tile[1];
      }),
    counts: counts,
  };
}

function handFor(state, playerId) {
  return copyTiles((state.hands && state.hands[playerId]) || []);
}

/**
 * Board as a snaking chain for a phone screen. Returns rows top-to-bottom;
 * each row is in visual left-to-right order. Row 0 runs left-to-right,
 * row 1 right-to-left (tiles flipped so touching pips still match), etc.
 * Each cell: { index, tile: [displayLeft, displayRight], double,
 * isLeftEnd, isRightEnd }. Doubles are flagged so the UI can lay them
 * crosswise. `perRow` defaults to 4 (fits a phone with end caps).
 */
function boardChain(board, perRow) {
  var width = perRow && perRow > 0 ? Math.floor(perRow) : 4;
  var tiles = board || [];
  var rows = [];
  for (var start = 0; start < tiles.length; start += width) {
    var rowIndex = rows.length;
    var slice = tiles.slice(start, start + width);
    var cells = slice.map(function (tile, k) {
      var index = start + k;
      var flipped = rowIndex % 2 === 1;
      return {
        index: index,
        tile: flipped ? [tile[1], tile[0]] : [tile[0], tile[1]],
        double: tile[0] === tile[1],
        isLeftEnd: index === 0,
        isRightEnd: index === tiles.length - 1,
      };
    });
    if (rowIndex % 2 === 1) cells.reverse();
    rows.push({ direction: rowIndex % 2 === 1 ? 'rtl' : 'ltr', cells: cells });
  }
  return rows;
}


/**
 * Cross layout around the spinner, like a real table: spinner vertical
 * in the center, four arms branching off it (left/right off its long
 * sides, up/down off its ends). Tiles are 2:1 rectangles (1 unit =
 * tile width, 2 = tile length, centers at x/y); doubles sit crosswise.
 *
 * Straighter board (2026-12-19d, Cullen: "curving too much"): three
 * candidate shapes compete — fully straight arms, "lane" arms (at
 * most ONE bend per arm, turning into a long straight lane along the
 * board's long dimension: top/bottom lanes in landscape, side lanes
 * in portrait), and the old multi-bend snake as fallback for very
 * long arms. Each bend costs ~12% of tile size in the comparison, so
 * a straighter board wins unless curling buys decisively bigger
 * tiles. The target box comes from opts.aspect (board-area
 * width/height; landscape ~2-4, portrait ~1).
 * Returns { placements: [{tile:[first,second] display order (west or
 * north half first), x, y, dir:'h'|'v', end, heading, spinner}], bounds,
 * caps: [{end, x, y, w, h, heading, compact}], rotated }.
 * `heading` is the arm's direction at that tile. End caps (ghost slots)
 * are placed here, not in the renderers: a bent arm can snake back
 * beside another arm (the PRGJ square), and the old renderer-side
 * "shrink the ghost to a pill" still drew that pill on top of a tile.
 * Caps search outward from the ideal slot past the tip for the nearest
 * spot that overlaps no tile and no other cap, and bounds include the
 * caps, so the renderers' auto-fit scale/zoom frames everything with
 * nothing stacked. When rotating the whole cross 90 degrees buys at
 * least 25% bigger tiles for the board aspect, placements+caps rotate
 * together (headings/arrows stay truthful).
 */
function crossLayout(state, opts) {
  var board = (state && state.board) || [];
  var placements = [];
  if (!board.length) return { placements: placements, bounds: null, caps: [], rotated: false };
  var idx = centerIndexOf(board, state.centerValue, state.centerIndex);
  var GAP = 0.08;
  var DIRS = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] };
  var TURN = { right: 'down', down: 'left', left: 'up', up: 'right' };
  var OPPOSITE = { right: 'left', left: 'right', up: 'down', down: 'up' };
  var total = board.length + (state.branch || []).length +
    (state.branchDown || []).length;
  var aspect = Math.max(0.55, Math.min(4.5,
    (opts && opts.aspect > 0) ? opts.aspect : 1.5));
  // Target box: tile area is 2 sq units each; a cross wastes roughly
  // half its bounding box, so budget ~2.1x the tile area.
  var area = Math.max(30, total * 2 * 2.1);
  var baseHalfW = Math.max(4.6, Math.sqrt(area * aspect) / 2);
  var baseHalfH = Math.max(2.6, (area / Math.sqrt(area * aspect)) / 2);
  var halfW = baseHalfW; var halfH = baseHalfH;
  var straightOnly = false;
  var maxBends = 99; // lane mode: at most one bend per arm
  var compact = false; // compact snake: old cheap-bend scoring
  function rectOf(x, y, dir) {
    var hw = dir === 'h' ? 1 : 0.5; var hh = dir === 'h' ? 0.5 : 1;
    return [x - hw, y - hh, x + hw, y + hh];
  }
  function walk(end, tiles, startX, startY) {
    // Candidate placements for one tile, best first. Corner geometry:
    // the turning tile's near half sits in the cell ahead of the tip,
    // its far half in the cell beside that. Centering it on the tip
    // axis (the old code) overlaps the previous tile, so bends were
    // always rejected and arms ran straight off the table. Doubles
    // turn crosswise, one full unit ahead of the tip.
    function candidates(t, cx, cy, heading, inSegment, placed, bends) {
      var isDouble = t.tile[0] === t.tile[1];
      var along = isDouble ? 1 : 2;
      var out = [];
      (straightOnly || (bends || 0) >= maxBends ? [heading]
        : [heading, TURN[heading], TURN[OPPOSITE[heading]]]).forEach(function (h) {
        var d = DIRS[h];
        var x, y;
        if (h === heading) {
          x = cx + d[0] * (along / 2); y = cy + d[1] * (along / 2);
        } else {
          var od = DIRS[heading];
          var tx = cx - od[0] * GAP; var ty = cy - od[1] * GAP;
          var fwd = along === 2 ? 0.5 : 1;
          var side = (along - 1) / 2;
          x = tx + od[0] * fwd + d[0] * side;
          y = ty + od[1] * fwd + d[1] * side;
        }
        var horiz = h === 'right' || h === 'left';
        var dir = isDouble ? (horiz ? 'v' : 'h') : (horiz ? 'h' : 'v');
        var rect = rectOf(x, y, dir);
        var hits = 0;
        placed.forEach(function (p) {
          var r = rectOf(p.x, p.y, p.dir);
          if (rect[0] < r[2] - 0.02 && rect[2] > r[0] + 0.02 &&
              rect[1] < r[3] - 0.02 && rect[3] > r[1] + 0.02) hits += 1;
        });
        var overflow = Math.max(0, Math.abs(x) + (rect[2] - rect[0]) / 2 - halfW) +
          Math.max(0, Math.abs(y) + (rect[3] - rect[1]) / 2 - halfH);
        var turned = h !== heading;
        // First tile of an arm must run straight out of the spinner.
        // Bends are expensive and late (19d): overflow alone no longer
        // curls an arm after 1-2 tiles. A lane bend heads along the
        // board's long dimension (horizontal lanes in landscape).
        var bendCost = compact
          ? (!turned ? (inSegment >= 4 ? 0.9 * (inSegment - 3) : 0)
            : inSegment === 0 ? 100 : inSegment < 2 ? 1.4
            : inSegment >= 4 ? -0.4 : 0.35)
          : turned && straightOnly ? 1000
          : !turned
          ? (inSegment >= 6 ? 0.3 * (inSegment - 5) : 0)
          : inSegment === 0 ? 100
          : inSegment < 2 ? 4.5
          : inSegment === 2 ? 1.9
          : inSegment === 3 ? 1.1
          : inSegment === 4 ? 0.65 : 0.4;
        var laneBonus = turned &&
          ((aspect > 1.3 && (h === 'left' || h === 'right')) ||
           (aspect < 0.77 && (h === 'up' || h === 'down'))) ? -0.35 : 0;
        out.push({
          heading: h, x: x, y: y, dir: dir, hits: hits, along: along,
          turned: turned,
          score: overflow * (compact ? 3 : 0.85) + bendCost +
            (compact ? 0 : laneBonus) +
            0.005 * (Math.abs(x) + Math.abs(y)),
        });
      });
      return out.sort(function (a, b) { return a.score - b.score; });
    }
    function placement(t, c) {
      var firstFirst = c.heading === 'right' || c.heading === 'down';
      return {
        tile: firstFirst ? [t.inner, t.outer] : [t.outer, t.inner],
        // Up arm is the 'center' end everywhere else (legalMoves,
        // openEnds, caps): tagging it 'up' hid its end cap behind
        // the branch tile in both apps.
        x: c.x, y: c.y, dir: c.dir, end: end === 'up' ? 'center' : end,
        heading: c.heading, spinner: false,
      };
    }
    // Backtracking search: greedy bends snake into neighbouring arms,
    // so search for a zero-overlap path (candidates in score order,
    // failed states memoised, node budget bounded). Greedy fallback
    // below only runs if the budget is exhausted.
    var budget = 4000;
    var failed = {};
    function search(i, cx, cy, heading, inSegment, chosen, bends) {
      if (i >= tiles.length) return chosen;
      if (budget-- <= 0) return null;
      var key = i + '|' + cx.toFixed(2) + '|' + cy.toFixed(2) + '|' +
        heading + '|' + Math.min(inSegment, 5) + '|' + Math.min(bends || 0, 2);
      if (failed[key]) return null;
      var placed = placements.concat(chosen);
      var cands = candidates(tiles[i], cx, cy, heading, inSegment, placed, bends);
      for (var k = 0; k < cands.length; k++) {
        var c = cands[k];
        if (c.hits > 0) continue;
        var dd = DIRS[c.heading];
        var got = search(i + 1,
          c.x + dd[0] * (c.along / 2 + GAP),
          c.y + dd[1] * (c.along / 2 + GAP),
          c.heading, c.turned ? 1 : inSegment + 1,
          chosen.concat([placement(tiles[i], c)]),
          (bends || 0) + (c.turned ? 1 : 0));
        if (got) return got;
        if (budget <= 0) return null;
      }
      failed[key] = true;
      return null;
    }
    var found = search(0, startX, startY, end, 0, [], 0);
    if (found) {
      found.forEach(function (p) { placements.push(p); });
      return;
    }
    var heading = end;
    var cx = startX; var cy = startY; var inSegment = 0; var bends = 0;
    tiles.forEach(function (t) {
      var cands = candidates(t, cx, cy, heading, inSegment, placements, bends);
      cands.sort(function (a, b) {
        return (a.hits * 100 + a.score) - (b.hits * 100 + b.score);
      });
      var best = cands[0];
      placements.push(placement(t, best));
      var dd = DIRS[best.heading];
      cx = best.x + dd[0] * (best.along / 2 + GAP);
      cy = best.y + dd[1] * (best.along / 2 + GAP);
      inSegment = best.turned ? 1 : inSegment + 1;
      if (best.turned) bends += 1;
      heading = best.heading;
    });
  }
  function attempt(scale, mode) {
    straightOnly = mode === true || mode === 'straight';
    maxBends = mode === 'lane' ? 1 : 99;
    compact = mode === 'compact';
    placements = [];
    halfW = baseHalfW * scale; halfH = baseHalfH * scale;
    if (idx == null) {
      walk('right', board.map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), -1, 0);
    } else {
      placements.push({ tile: board[idx].slice(), x: 0, y: 0, dir: 'v', end: 'spinner', heading: 'up', spinner: true });
      walk('right', board.slice(idx + 1).map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), 0.5 + GAP, 0);
      walk('left', board.slice(0, idx).reverse().map(function (t) { return { tile: t, inner: t[1], outer: t[0] }; }), -0.5 - GAP, 0);
      walk('up', (state.branch || []).map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), 0, -1 - GAP);
      walk('down', (state.branchDown || []).map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), 0, 1 + GAP);
    }
    var hits = 0;
    for (var i = 0; i < placements.length; i++) {
      for (var j = i + 1; j < placements.length; j++) {
        var a = rectOf(placements[i].x, placements[i].y, placements[i].dir);
        var b = rectOf(placements[j].x, placements[j].y, placements[j].dir);
        if (a[0] < b[2] - 0.02 && a[2] > b[0] + 0.02 &&
            a[1] < b[3] - 0.02 && a[3] > b[1] + 0.02) hits += 1;
      }
    }
    return hits;
  }
  // Shape competition (19d): straight vs lane (<=1 bend/arm) vs
  // snake. Value = tile fit for the board aspect (either orientation,
  // caps margin included) discounted 4% per bend, so straight rows
  // win unless curling buys much bigger tiles. Overlap disqualifies.
  function shapeOf(pl) {
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, bends = 0;
    var lastHead = {};
    pl.forEach(function (p) {
      var hw = p.dir === 'h' ? 1 : 0.5, hh = p.dir === 'h' ? 0.5 : 1;
      minX = Math.min(minX, p.x - hw); maxX = Math.max(maxX, p.x + hw);
      minY = Math.min(minY, p.y - hh); maxY = Math.max(maxY, p.y + hh);
      if (!p.spinner) {
        if (lastHead[p.end] && lastHead[p.end] !== p.heading) bends += 1;
        lastHead[p.end] = p.heading;
      }
    });
    var bw = maxX - minX + 1.8, bh = maxY - minY + 1.8;
    var fit = Math.max(Math.min(aspect / bw, 1 / bh),
      Math.min(aspect / bh, 1 / bw));
    return { bends: bends, fit: fit, value: fit * Math.pow(0.96, bends) };
  }
  var cands = [];
  function consider(mode, hits) {
    var sh = shapeOf(placements);
    cands.push({ mode: mode, hits: hits, placements: placements.slice(),
      fit: sh.fit, bends: sh.bends, value: sh.value });
  }
  // Straight arms can never overlap; lane/snake retry roomier boxes
  // (arms bend later) until a zero-overlap shape is found.
  consider('straight', attempt(4.5, 'straight'));
  [1, 1.3, 1.7, 2.3, 3.2].forEach(function (scale) {
    consider('lane', attempt(scale, 'lane'));
  });
  [1, 1.3, 1.7, 2.3, 3.2, 4.5].forEach(function (scale) {
    consider('snake', attempt(scale, 'snake'));
  });
  // Compact snake (cheap early bends) keeps very long arms' tiles
  // readable; it only wins via the hierarchy when lane/straight
  // would shrink tiles below 88% of its fit.
  [1, 1.3, 1.7].forEach(function (scale) {
    consider('snake', attempt(scale, 'compact'));
  });
  function bestOf(mode) {
    var out = null;
    cands.forEach(function (c) {
      if (c.mode !== mode || c.hits > 0) return;
      if (!out || c.value > out.value) out = c;
    });
    return out;
  }
  var straight = bestOf('straight'), lane = bestOf('lane'),
    snake = bestOf('snake');
  // Hierarchy: straight only when tiles stay readable (fit is tile
  // unit / board height; 0.085 ~ 22px on a 260px landscape board) or
  // nearly as big as the lane shape; lane when it keeps >=88% of the
  // snake's tile size; snake only for very long arms. A pure
  // bend-discount let straight win with ~8px tiles on long arms.
  var best = null;
  // Straight must also stay readable vs the lane shape: forcing
  // straight to 20 tiles shrank unbalanced crosses to ~9px units
  // (tall up/down arms on a landscape board). One bend per arm into
  // a lane is straighter to read than a tiny straight cross.
  if (straight && (!snake ||
      straight.fit >= 0.82 * snake.fit) &&
      (!lane || straight.fit >= 0.085 ||
      straight.fit >= 0.93 * lane.fit) &&
      (!lane || straight.fit >= 0.75 * lane.fit)) best = straight;
  else if (lane && (!snake || lane.fit >= 0.88 * snake.fit)) best = lane;
  else best = snake || lane || straight;
  if (!best) { // every shape overlapped: fewest hits wins
    cands.forEach(function (c) {
      if (!best || c.hits < best.hits) best = c;
    });
  }
  placements = best.placements;
  function tileBounds() {
    var b = { minX: 1e9, maxX: -1e9, minY: 1e9, maxY: -1e9 };
    placements.forEach(function (p) {
      var hw = p.dir === 'h' ? 1 : 0.5; var hh = p.dir === 'h' ? 0.5 : 1;
      b.minX = Math.min(b.minX, p.x - hw); b.maxX = Math.max(b.maxX, p.x + hw);
      b.minY = Math.min(b.minY, p.y - hh); b.maxY = Math.max(b.maxY, p.y + hh);
    });
    return b;
  }
  // Auto-rotate: a wide cross on a portrait board (or tall cross in
  // landscape) fits far bigger turned 90 degrees. Only when the gain
  // is decisive, so direction arrows do not flip for a few percent.
  // Caps are placed after rotation, in the rotated frame, so a
  // compact pill stays a readable horizontal pill.
  var tb = tileBounds();
  var bw = tb.maxX - tb.minX; var bh = tb.maxY - tb.minY;
  var fit = Math.min(aspect / bw, 1 / bh);
  var fitRotated = Math.min(aspect / bh, 1 / bw);
  var rotated = fitRotated > fit * 1.35; // 19d: long arms into landscape lanes sooner
  var ROT = { right: 'down', down: 'left', left: 'up', up: 'right' };
  var headFor = { left: 'left', right: 'right', center: 'up', down: 'down' };
  if (rotated) {
    placements = placements.map(function (p) {
      return {
        // CW in screen coords (x,y)->(-y,x): a vertical tile's top
        // half lands on the right, so its display order flips; a
        // horizontal tile's left half lands on top, order kept.
        tile: p.dir === 'v' ? [p.tile[1], p.tile[0]] : p.tile.slice(),
        x: -p.y, y: p.x, dir: p.dir === 'h' ? 'v' : 'h',
        end: p.end, heading: ROT[p.heading] || p.heading,
        spinner: p.spinner,
      };
    });
    Object.keys(headFor).forEach(function (k) { headFor[k] = ROT[headFor[k]]; });
  }
  // End caps: nearest free slot to the ideal ghost past each arm tip.
  // Full ghost tile first, compact pill when the arm bent back into
  // traffic; the search grid reaches well past the board, and the
  // final fallback parks the pill outside the tile bounds, so a cap
  // can never overlap a tile or another cap.
  function rectHits(x, y, w, h, rects) {
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (Math.abs(x - r[0]) < (w + r[2]) / 2 - 0.02 &&
          Math.abs(y - r[1]) < (h + r[3]) / 2 - 0.02) return true;
    }
    return false;
  }
  var tileRects = placements.map(function (p) {
    return [p.x, p.y, p.dir === 'h' ? 2 : 1, p.dir === 'h' ? 1 : 2];
  });
  var caps = [];
  var capEnds = idx == null ? ['left', 'right']
    : ['left', 'right', 'center', 'down'];
  capEnds.forEach(function (end) {
    var anchor = null;
    placements.forEach(function (p) { if (p.end === end) anchor = p; });
    var armTip = !!anchor;
    if (!anchor) anchor = placements.filter(function (p) { return p.spinner; })[0];
    // No spinner yet (any-tile lead): the chain's first/last tile is
    // the left/right tip.
    if (!anchor && idx == null) {
      anchor = end === 'left' ? placements[0]
        : placements[placements.length - 1];
      armTip = !!anchor;
    }
    if (!anchor) return;
    // Empty arm: head out this end's direction, not the spinner's 'up'.
    var head = armTip ? (anchor.heading || headFor[end]) : headFor[end];
    var d = DIRS[head];
    var tip = d[0] ? (anchor.dir === 'h' ? 1 : 0.5)
      : (anchor.dir === 'h' ? 0.5 : 1);
    var idealX = anchor.x + d[0] * (tip + 1.08);
    var idealY = anchor.y + d[1] * (tip + 1.08);
    var sizes = [
      { w: d[0] ? 2 : 1, h: d[0] ? 1 : 2, compact: false, penalty: 0 },
      { w: 1.25, h: 0.6, compact: true, penalty: 0.45 },
    ];
    var blockers = tileRects.concat(caps.map(function (c) {
      return [c.x, c.y, c.w, c.h];
    }));
    var cands = [];
    sizes.forEach(function (sz) {
      var step = sz.compact ? 0.25 : 0.5;
      var reach = sz.compact ? 4.5 : 3;
      for (var ox = -reach; ox <= reach + 0.001; ox += step) {
        for (var oy = -reach; oy <= reach + 0.001; oy += step) {
          cands.push({
            x: idealX + ox, y: idealY + oy, w: sz.w, h: sz.h,
            compact: sz.compact,
            score: Math.sqrt(ox * ox + oy * oy) + sz.penalty,
          });
        }
      }
    });
    cands.sort(function (a, b) { return a.score - b.score; });
    var chosen = null;
    for (var i = 0; i < cands.length; i++) {
      if (!rectHits(cands[i].x, cands[i].y, cands[i].w, cands[i].h, blockers)) {
        chosen = cands[i]; break;
      }
    }
    if (!chosen) {
      var maxX = -1e9;
      tileRects.forEach(function (r) { maxX = Math.max(maxX, r[0] + r[2] / 2); });
      chosen = { x: maxX + 0.75, y: anchor.y, w: 1.25, h: 0.6, compact: true };
      while (rectHits(chosen.x, chosen.y, chosen.w, chosen.h, blockers)) {
        chosen.y += 0.75;
      }
    }
    caps.push({
      end: end, x: chosen.x, y: chosen.y, w: chosen.w, h: chosen.h,
      heading: head, compact: chosen.compact,
    });
  });
  var bounds = tileBounds();
  caps.forEach(function (c) {
    bounds.minX = Math.min(bounds.minX, c.x - c.w / 2);
    bounds.maxX = Math.max(bounds.maxX, c.x + c.w / 2);
    bounds.minY = Math.min(bounds.minY, c.y - c.h / 2);
    bounds.maxY = Math.max(bounds.maxY, c.y + c.h / 2);
  });
  return { placements: placements, bounds: bounds, caps: caps, rotated: rotated };
}
/** Big end-cap labels, arrows pointing outward. Null on an empty board. */
function endLabels(board, branch, centerValue, branchDown, centerIndex) {
  var ends = openEnds(board, branch, centerValue, branchDown, centerIndex);
  if (!ends) return null;
  return {
    left: '← ' + ends.left,
    right: ends.right + ' →',
    center: ends.center != null ? '↑ ' + ends.center : null,
    down: ends.down != null ? '↓ ' + ends.down : null,
    armsOpen: ends.armsOpen,
  };
}

/**
 * One short hint line for the player whose turn it is.
 * moves: legalMoves(state, playerId). opts: { isMyTurn, phase, boneyardCount }.
 * Returns '' when it is not your turn or the round is over.
 */
function turnHint(board, moves, opts) {
  var o = opts || {};
  if (o.phase === 'drawing') {
    return o.handCount >= o.drawTarget
      ? 'Waiting for everyone to draw…'
      : 'Tap the boneyard to draw your dominoes (' +
          (o.handCount || 0) + '/' + (o.drawTarget || '?') + ')';
  }
  if (!o.isMyTurn || o.phase === 'roundOver' || o.phase === 'matchOver') return '';
  if (o.phase === 'opening') {
    // Deadlock-guard lead: moves exist but none is a double (the
    // boneyard cannot supply one), so any tile may lead.
    var guardLead = moves && moves.length > 0 && moves.every(function (m) {
      return m.tile && m.tile[0] !== m.tile[1];
    });
    if (guardLead) return 'No double available — lead any gold tile';
    return moves && moves.length > 0
      ? 'Play the gold tile'
      : 'No double — draw from the boneyard';
  }
  var ends = openEnds(board, o.branch, o.centerValue, o.branchDown, o.centerIndex);
  if (!ends) return 'Pick a double to start';
  if (moves && moves.length > 0) {
    var outs = [ends.left, ends.center, ends.down, ends.right].filter(function (v, i, a) {
      return v != null && a.indexOf(v) === i;
    });
    return 'Play a gold tile — match ' + outs.join(', ');
  }
  return o.boneyardCount > 0 ? 'No playable tile — tap the boneyard to draw' : 'No match — pass';
}

/** Clear opening banner: who leads and exactly what to play. */
function lastPlayLine(state, myId) {
  var lp = state && state.lastPlay;
  if (!lp) return '';
  // 21h: real name + explicit credit, so a +15 can never read as
  // belonging to the wrong person.
  var who = displayNames(state.players, myId)[lp.playerId] || guestName(lp.playerId);
  var credit = lp.points ? ' \u00b7 +' + lp.points + ' pts to ' + who : '';
  if (lp.opening) {
    if (lp.tile[0] !== lp.tile[1]) {
      return who + ' opened with ' + lp.tile[0] + '-' + lp.tile[1] + credit;
    }
    return who + ' opened with double-' + lp.tile[0] + credit;
  }
  return who + ' played ' + lp.tile[0] + '-' + lp.tile[1] + credit;
}


// 21h names: never "Player", never everyone "You". A missing or
// placeholder name becomes a distinct Guest-XXXX (stable per seat id);
// duplicate nicknames get a seat suffix so every chip is unambiguous.
function guestName(seed) {
  var s = String(seed == null ? Math.random() : seed), h = 0;
  for (var i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
  var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', out = '';
  for (var j = 0; j < 4; j++) { out += chars[h % chars.length]; h = Math.floor(h / chars.length) + 7; }
  return 'Guest-' + out;
}
function displayNames(players, myId) {
  var seen = {}, out = {};
  (players || []).forEach(function (p) {
    var base = String(p && p.name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!base || /^(player|you|guest)$/i.test(base)) base = guestName(p && p.id);
    var name = base, n = 2;
    while (seen[name.toLowerCase()]) { name = (base + ' ' + n).slice(0, 24); n++; }
    seen[name.toLowerCase()] = true;
    out[p.id] = name + (myId && p.id === myId ? ' (you)' : '');
  });
  return out;
}
function nameFor(state, id) {
  var names = displayNames(state && state.players, null);
  return names[id] || guestName(id);
}
// 21h hint: label preview points as points YOU would score, with the
// tile that earns them. preview = previewMoves(state, myId).
function hintLine(preview, myName) {
  var best = null;
  (preview || []).forEach(function (m) {
    (m.ends || []).forEach(function (e) {
      if (e.points > 0 && (!best || e.points > best.points)) {
        best = { points: e.points, tile: m.tile, end: e.end };
      }
    });
  });
  if (!best) return 'Hint: no scoring tile this turn — any gold tile plays.';
  return 'Hint: you\'d score +' + best.points + ' with ' +
    best.tile[0] + '-' + best.tile[1] + ' (' + best.end + ') — +' +
    best.points + ' pts to ' + (myName || 'you') + ', not to them.';
}

/** Round/match banner: 21h — real names, per-hand leftover
 * breakdown (per-hand leftover pips), ranked totals. */
function roundBanner(state, myId) {
  if (!state || (state.phase !== 'roundOver' && state.phase !== 'matchOver')) return '';
  var winnerId = state.matchWinnerId || state.winnerId ||
    (state.roundResult && state.roundResult.winnerId);
  var names = displayNames(state.players, myId);
  var name = names[winnerId] || guestName(winnerId);
  var rr = state.roundResult || { points: 0, fivesPoints: 0, blocked: false };
  var gain = (rr.points || 0) + (rr.fivesPoints || 0);
  function scoreOf(p, i) {
    if (Array.isArray(state.scores)) return state.scores[i] || 0;
    return (state.scores && state.scores[p.id]) || 0;
  }
  var wi = (state.players || []).findIndex(function (p) { return p.id === winnerId; });
  var total = wi >= 0 ? scoreOf(state.players[wi], wi) : null;
  var parts = [];
  if (rr.fivesPoints) parts.push(rr.fivesPoints + ' fives');
  if (rr.points) parts.push(rr.points + (rr.blocked ? ' blocked pips' : ' leftover pips'));
  var detail = '';
  if (total != null && gain > 0 && total - gain >= 0) {
    detail = ' (' + (total - gain) + ' + ' + parts.join(' + ') + ' = ' + total + ')';
  } else if (parts.length) {
    detail = ' (+' + parts.join(' + ') +
      (parts.length > 1 ? ' = +' + gain + ' pts' : '') + ')';
  } else if (total != null) {
    detail = ' (' + total + ' pts)';
  }
  var head = state.phase === 'matchOver'
    ? name + ' wins the match' + (total != null ? ' ' + total : '') +
      ' \u2014 first to ' + normalizeMatchTarget(state.matchTarget) + detail
    : name + ' wins the round' + (rr.blocked ? ' (blocked)' : '') + detail;
  var lines = [head];
  var leftovers = rr.leftovers || [];
  if (leftovers.length) { // always show each hand, even fives-only finish
    leftovers.forEach(function (l) {
      var who = names[l.playerId] || l.name || guestName(l.playerId);
      if (l.playerId === winnerId) {
        lines.push(who + ' had ' + l.pips + ' left' +
          (rr.blocked ? ' (lowest hand wins)' : ' (went out)'));
      } else {
        lines.push(who + ' had ' + l.pips + ' \u2192 +' + l.pips + ' to ' + name);
      }
    });
  }
  var ranked = (state.players || []).map(function (p, i) {
    return { name: names[p.id] || guestName(p.id), score: scoreOf(p, i) };
  }).sort(function (a, b) { return b.score - a.score; });
  if (ranked.length) {
    lines.push('Totals: ' + ranked.map(function (r) {
      return r.name + ' ' + r.score;
    }).join(' \u00b7 '));
  }
  return lines.join('\n');
}

function openingLine(state, myId) {
  if (!state) return '';
  if (state.phase === 'drawing' && state.openingReason === 'redeal') {
    return 'No doubles dealt — redeal! Draw again';
  }
  if (state.phase !== 'opening') return '';
  var leader = state.players.filter(function (p) { return p.id === state.turn; })[0];
  var name = leader ? leader.name : 'Leader';
  var mine = state.turn === myId;
  // Deadlock-guard lead: no double available to the leader (hand and
  // boneyard cannot supply one), so any tile may lead. Known from the
  // public openingAnyTile flag, or from the leader's hand + boneyard
  // faces when the caller may see them (host/solo, or the leader).
  var leaderHand = state.leaderHand ||
    (state.hands && state.hands[state.turn]) || null;
  var yardCannotSupply = Array.isArray(state.boneyard)
    ? !state.boneyard.some(function (t) { return t[0] === t[1]; })
    : state.boneyardCount === 0;
  var guardLead = !!state.openingAnyTile ||
    !!(leaderHand && yardCannotSupply &&
       !leaderHand.some(function (t) { return t[0] === t[1]; }));
  if (guardLead) {
    if (state.openingReason === 'winner') {
      return mine ? 'You won last round — no double available, lead any tile'
        : name + ' won last round — no double available, they lead any tile';
    }
    if (state.openingReason === 'passedLead') {
      return mine ? 'Lead passed to you — no double available, lead any tile'
        : name + ' leads — no double available, they lead any tile';
    }
    return mine ? 'No double available — you lead any tile'
      : name + ' has no double available — they lead any tile';
  }
  if (state.openingReason === 'winner') {
    return mine ? 'You won last round — you lead: play a double'
      : name + ' won last round — they lead with a double';
  }
  if (state.openingReason === 'passedLead') {
    return mine ? 'Lead passed to you — play a double'
      : name + ' leads — they play a double';
  }
  var d = state.openingDouble;
  if (d == null || d < 0) return mine ? 'Highest double — you lead' : name + ' has the highest double';
  return mine
    ? 'You have the highest double ' + d + '-' + d + ' — play it'
    : name + ' has the highest double ' + d + '-' + d + ' — they play it';
}

/** Turn timer: 60s, then beeping until a move or a requested pause. */
var TURN_SECONDS = 60;
function timerState(elapsedSeconds, paused) {
  if (paused) return { secondsLeft: TURN_SECONDS, beeping: false, paused: true };
  var left = Math.max(0, TURN_SECONDS - Math.floor(elapsedSeconds || 0));
  return { secondsLeft: left, beeping: left === 0, paused: false };
}

module.exports = {
  createSet: createSet,
  shuffle: shuffle,
  dealGame: dealGame,
  startRound: startRound,
  openEnds: openEnds,
  legalMoves: legalMoves,
  previewMoves: previewMoves,
  previewBest: previewBest,
  fourPiecesLayout: fourPiecesLayout,
  FOUR_PIECES_BOARD: FOUR_PIECES_BOARD,
  availableMoves: availableMoves,
  SET_SIZES: SET_SIZES,
  normalizeSetSize: normalizeSetSize,
  drawCountFor: drawCountFor,
  setTileCount: setTileCount,
  playTile: playTile,
  drawTile: drawTile,
  passTurn: passTurn,
  pipCount: pipCount,
  botTakeTurn: botTakeTurn,
  publicState: publicState,
  handFor: handFor,
  boardChain: boardChain,
  crossLayout: crossLayout,
  endLabels: endLabels,
  turnHint: turnHint,
  drawOwn: drawOwn,
  botDrawHand: botDrawHand,
  drawTarget: drawTarget,
  togglePause: togglePause,
  endsOf: endsOf,
  armsOpen: armsOpen,
  countEnds: countEnds,
  countOf: countOf,
  scoreLine: scoreLine,
  highestDoubleHolder: highestDoubleHolder,
  openingLine: openingLine,
  lastPlayLine: lastPlayLine,
  RULE_LINE: RULE_LINE,
  MATCH_TARGET: MATCH_TARGET,
  DEFAULT_STAKE: DEFAULT_STAKE,
  STAKES: STAKES,
  normalizeMatchTarget: normalizeMatchTarget,
  normalizeStake: normalizeStake,
  createBalance: createBalance,
  cloneBalance: cloneBalance,
  balanceNet: balanceNet,
  money: money,
  settleBalance: settleBalance,
  leaderOf: leaderOf,
  roundBanner: roundBanner,
  guestName: guestName,
  displayNames: displayNames,
  hintLine: hintLine,
  TURN_SECONDS: TURN_SECONDS,
  timerState: timerState,
};

if (typeof window !== 'undefined') { window.DominoGame = module.exports; }
