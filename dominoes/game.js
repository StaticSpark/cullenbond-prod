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
 * spinner. Two outs at first — left board[0][0] and right
 * board[last][1]. Once BOTH sides of the spinner have been played on,
 * the 3rd and 4th outs open: the up arm ('center', branch tiles
 * oriented inner->outer) and the down arm ('down', branchDown). An
 * empty arm's out is the spinner's value.
 * Scoring (auto, in-play All Fives): after every play the open ends
 * are added up; a total that is a multiple of 5 scores that many
 * points for the player who just played. A double sitting on an open
 * end counts BOTH halves (5-5 on an end = 10); once it is played on
 * it stops counting and only the new end counts. The spinner counts
 * both halves until both its sides are covered, then counts
 * nothing itself — but each empty arm still counts the spinner value
 * (Cullen's house rule: ends 2 + 3 + up 5 + down 5 = 15 scores 15).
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
 * the boneyard until they hold one, if needed).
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

function shuffle(tiles, rand) {
  var random = typeof rand === 'function' ? rand : Math.random;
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
    if (p.bot) copy.bot = true;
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
  // locked stake and target carry over, highest double opens.
  if (state.phase === 'matchOver' || state.matchWinnerId) {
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
 * Are the spinner's up/down arms open? Classic All Fives: only after
 * tiles have been played on BOTH long sides of the spinner. (A branch
 * that already has tiles proves the arms opened.)
 */
function armsOpen(board, branch, centerValue, branchDown, centerIndex) {
  if (centerValue == null || !board || board.length === 0) return false;
  if ((branch && branch.length) || (branchDown && branchDown.length)) return true;
  var idx = centerIndexOf(board, centerValue, centerIndex);
  if (idx == null) return false;
  return idx > 0 && idx < board.length - 1;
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
    center: center, // up arm (3rd out), null while locked
    down: down, // down arm (4th out), null while locked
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
  if (board.length === 1) {
    // Lone tile (the spinner, or a manual lead): both halves count.
    parts.push({
      end: centerValue != null ? 'spinner' : 'lead',
      outer: leftTile[0],
      double: leftTile[0] === leftTile[1],
      value: leftTile[0] + leftTile[1],
    });
  } else if (centerValue == null) {
    // Plain line, no spinner.
    parts.push(endPart('left', leftTile, leftTile[0]));
    parts.push(endPart('right', rightTile, rightTile[1]));
  } else {
    var idx = centerIndexOf(board, centerValue, centerIndex);
    var leftCovered = idx != null && idx > 0;
    var rightCovered = idx != null && idx < board.length - 1;
    if (leftCovered && rightCovered) {
      // Spinner sides are open: ALL FOUR ends count. An arm with no
      // tile yet still counts the spinner value (Cullen's table rule:
      // ends 2 + 3 + up 5 + down 5 = 15 scores 15).
      parts.push(endPart('left', leftTile, leftTile[0]));
      parts.push(endPart('right', rightTile, rightTile[1]));
      if (branch && branch.length) {
        parts.push(endPart('center', branch[branch.length - 1], branch[branch.length - 1][1]));
      } else {
        parts.push({ end: 'center', outer: centerValue, double: false, value: centerValue, emptyArm: true });
      }
      if (branchDown && branchDown.length) {
        parts.push(endPart('down', branchDown[branchDown.length - 1], branchDown[branchDown.length - 1][1]));
      } else {
        parts.push({ end: 'down', outer: centerValue, double: false, value: centerValue, emptyArm: true });
      }
    } else {
      // Spinner still on an end: both halves count (once), plus the
      // far end of whichever side has been played on.
      parts.push({
        end: 'spinner', outer: centerValue, double: true, value: centerValue * 2,
      });
      if (leftCovered) parts.push(endPart('left', leftTile, leftTile[0]));
      if (rightCovered) parts.push(endPart('right', rightTile, rightTile[1]));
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
 * One line explaining the auto-score, e.g.
 * "Count 3 + (5+5) = 13 \u00b7 double = both halves" or
 * "Count 3 + 2 = 5 → +5 \u00b7 double = both halves".
 */
function scoreLine(state) {
  if (!state || !state.board || state.board.length === 0) return RULE_LINE;
  var count = countOf(state);
  var sum = count.parts.map(partLabel).join(' + ');
  var scored = state.lastScore && state.lastScore.points > 0 &&
    state.lastScore.total === count.total;
  var tail = scored ? ' → +' + state.lastScore.points : '';
  var locked = '';
  if (state.centerValue != null && state.board.length > 1 &&
      !armsOpen(state.board, state.branch, state.centerValue, state.branchDown, state.centerIndex)) {
    locked = ' \u00b7 \u2191/\u2193 locked until both sides of center are played';
  }
  return 'Count: ' + sum + ' = ' + count.total + tail + locked;
}

/** Tap the boneyard to draw your own tile (drawing phase). */
function drawOwn(state, playerId) {
  if (!state || state.phase !== 'drawing') return state;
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
      // the game. deal() redeals to prevent this; this covers manual /
      // restored states.
      var yardEmpty = !state.boneyard || state.boneyard.length === 0;
      if (yardEmpty) {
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

function drawTile(state, playerId) {
  if (!state || state.turn !== playerId) return state;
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
  if (!state || state.turn !== playerId) return state;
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
    // it covers an empty hand.)
    next.turn = nextPlayerId(next, playerId);
    next.openingLeaderId = next.turn;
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
  if (!state || state.turn !== playerId) return state;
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
 * sides, up/down off its ends). Tiles are 2:1 rectangles; doubles sit
 * crosswise. Arms run straight, bending pinwheel-style only after 4
 * tiles so long arms stay on the table. Coordinates are tile units
 * (1 = tile width, 2 = tile length), centers at x/y.
 * Returns { placements: [{tile:[first,second] display order (west or
 * north half first), x, y, dir:'h'|'v', end, spinner}], bounds }.
 */
function crossLayout(state) {
  var board = (state && state.board) || [];
  var placements = [];
  if (!board.length) return { placements: placements, bounds: null };
  var idx = centerIndexOf(board, state.centerValue, state.centerIndex);
  var GAP = 0.08;
  var DIRS = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] };
  var TURN = { right: 'down', down: 'left', left: 'up', up: 'right' };
  var OPPOSITE = { right: 'left', left: 'right', up: 'down', down: 'up' };
  function rectOf(x, y, dir) {
    var hw = dir === 'h' ? 1 : 0.5; var hh = dir === 'h' ? 0.5 : 1;
    return [x - hw, y - hh, x + hw, y + hh];
  }
  function overlaps(rect) {
    var n = 0;
    placements.forEach(function (p) {
      var r = rectOf(p.x, p.y, p.dir);
      // Shrink a hair so tiles that merely touch don't count.
      if (rect[0] < r[2] - 0.02 && rect[2] > r[0] + 0.02 &&
          rect[1] < r[3] - 0.02 && rect[3] > r[1] + 0.02) n += 1;
    });
    return n;
  }
  function walk(end, tiles, startX, startY) {
    var heading = end;
    var cx = startX; var cy = startY; var inSegment = 0;
    tiles.forEach(function (t) {
      var isDouble = t.tile[0] === t.tile[1];
      var along = isDouble ? 1 : 2;
      // Bend pinwheel-style after 4 tiles — but earlier, or the other
      // way, when the preferred spot would land on a neighbouring arm.
      var preferred = inSegment >= 4 ? TURN[heading] : heading;
      var candidates = [preferred, TURN[heading], TURN[OPPOSITE[heading]], heading]
        .filter(function (h, i, a) { return a.indexOf(h) === i; });
      var best = null;
      candidates.forEach(function (h) {
        var d = DIRS[h];
        var x = cx + d[0] * (along / 2); var y = cy + d[1] * (along / 2);
        var horiz = h === 'right' || h === 'left';
        var dir = isDouble ? (horiz ? 'v' : 'h') : (horiz ? 'h' : 'v');
        var hits = overlaps(rectOf(x, y, dir));
        if (!best || hits < best.hits) {
          best = { heading: h, x: x, y: y, dir: dir, hits: hits };
        }
      });
      var turned = best.heading !== heading;
      heading = best.heading;
      var firstFirst = heading === 'right' || heading === 'down';
      placements.push({
        tile: firstFirst ? [t.inner, t.outer] : [t.outer, t.inner],
        x: best.x, y: best.y, dir: best.dir, end: end, spinner: false,
      });
      var dd = DIRS[heading];
      cx = best.x + dd[0] * (along / 2 + GAP);
      cy = best.y + dd[1] * (along / 2 + GAP);
      inSegment = turned ? 1 : inSegment + 1;
    });
  }
  if (idx == null) {
    walk('right', board.map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), -1, 0);
  } else {
    placements.push({ tile: board[idx].slice(), x: 0, y: 0, dir: 'v', end: 'spinner', spinner: true });
    walk('right', board.slice(idx + 1).map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), 0.5 + GAP, 0);
    walk('left', board.slice(0, idx).reverse().map(function (t) { return { tile: t, inner: t[1], outer: t[0] }; }), -0.5 - GAP, 0);
    walk('up', (state.branch || []).map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), 0, -1 - GAP);
    walk('down', (state.branchDown || []).map(function (t) { return { tile: t, inner: t[0], outer: t[1] }; }), 0, 1 + GAP);
  }
  var bounds = { minX: 1e9, maxX: -1e9, minY: 1e9, maxY: -1e9 };
  placements.forEach(function (p) {
    var hw = p.dir === 'h' ? 1 : 0.5; var hh = p.dir === 'h' ? 0.5 : 1;
    bounds.minX = Math.min(bounds.minX, p.x - hw); bounds.maxX = Math.max(bounds.maxX, p.x + hw);
    bounds.minY = Math.min(bounds.minY, p.y - hh); bounds.maxY = Math.max(bounds.maxY, p.y + hh);
  });
  return { placements: placements, bounds: bounds };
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
  if (!o.isMyTurn || o.phase === 'roundOver') return '';
  if (o.phase === 'opening') {
    var why = o.openingReason === 'winner'
      ? 'Winner starts'
      : o.openingDouble != null && o.openingDouble >= 0
        ? 'Highest double ' + o.openingDouble + '-' + o.openingDouble + ' starts'
        : 'Highest double starts';
    if (o.openingReason === 'highestDouble' && o.openingDouble != null && o.openingDouble >= 0) {
      return 'Play your highest double ' + o.openingDouble + '-' + o.openingDouble + ' (gold tile)';
    }
    return moves && moves.length > 0
      ? why + ' — pick a double for the center'
      : why + ' — no double, draw from the boneyard';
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
  var who = lp.playerId === myId ? 'You' : nameFor(state, lp.playerId);
  var verb = lp.playerId === myId ? 'played' : 'played';
  if (lp.opening) {
    return who + ' opened with double-' + lp.tile[0] +
      (state.openingReason === 'highestDouble' ? ' (highest double)' : '') +
      (lp.points ? ' · +' + lp.points : '');
  }
  return who + ' ' + verb + ' ' + lp.tile[0] + '-' + lp.tile[1] +
    (lp.points ? ' · +' + lp.points + ' pts' : '');
}

function nameFor(state, id) {
  var p = (state.players || []).filter(function (x) { return x.id === id; })[0];
  return p ? p.name : 'Player';
}

/** Round/match banner: fives + leftover breakdown, never under-reports. */
function roundBanner(state, myId) {
  if (!state || (state.phase !== 'roundOver' && state.phase !== 'matchOver')) return '';
  var winnerId = state.matchWinnerId || state.winnerId ||
    (state.roundResult && state.roundResult.winnerId);
  var name = winnerId === myId ? 'You' : nameFor(state, winnerId);
  var verb = winnerId === myId ? 'win' : 'wins';
  var rr = state.roundResult || { points: 0, fivesPoints: 0, blocked: false };
  var gain = (rr.points || 0) + (rr.fivesPoints || 0);
  var parts = [];
  if (rr.fivesPoints) parts.push('+' + rr.fivesPoints + ' fives');
  if (rr.points) parts.push('+' + rr.points + (rr.blocked ? ' blocked pips' : ' leftover pips'));
  var detail = parts.length > 1 || rr.fivesPoints
    ? ' (' + parts.join(' + ') + (parts.length > 1 ? ' = +' + gain + ' pts' : '') + ')'
    : gain ? ' +' + gain + ' pts' : '';
  if (state.phase === 'matchOver') {
    return name + ' ' + verb + ' the match — first to ' +
      normalizeMatchTarget(state.matchTarget) + detail;
  }
  return name + ' ' + verb + ' the round' + (rr.blocked ? ' (blocked)' : '') + detail;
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
  if (state.openingReason === 'winner') {
    return mine ? 'You won last round — you lead: play a double'
      : name + ' won last round — they lead with a double';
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
  TURN_SECONDS: TURN_SECONDS,
  timerState: timerState,
};

if (typeof window !== 'undefined') { window.DominoGame = module.exports; }
