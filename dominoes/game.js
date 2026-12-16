// Vendored from dominoes dominoes/src/game.js — do not edit here; edit the app source and re-vendor.
(function () {
var module = { exports: {} };
var exports = module.exports;
'use strict';
/**
 * Pure dominoes game logic (double-six, draw game, virtual hands).
 * CommonJS, no Node-only APIs: works with `node --test`, React Native
 * (Babel interop), and in a browser behind a tiny `module` wrapper.
 *
 * Tiles are [a, b]. In a hand/boneyard a <= b. On the board a tile is
 * oriented so touching ends match: board[i][1] === board[i + 1][0].
 * Open ends are board[0][0] (left) and board[board.length - 1][1] (right).
 *
 * Every transition returns a NEW state and never mutates its input.
 * An illegal transition returns the input state unchanged (same reference),
 * so callers can check `next === state` to detect rejection.
 */

var DRAW_COUNTS = { 2: 9, 3: 7, 4: 5 };

function createSet() {
  var tiles = [];
  for (var a = 0; a <= 6; a++) {
    for (var b = a; b <= 6; b++) tiles.push([a, b]);
  }
  return tiles; // 28 tiles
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

function cloneState(state) {
  var hands = {};
  state.players.forEach(function (p) {
    hands[p.id] = copyTiles(state.hands[p.id] || []);
  });
  var scores = {};
  state.players.forEach(function (p) { scores[p.id] = state.scores[p.id] || 0; });
  return {
    players: copyPlayers(state.players),
    hands: hands,
    boneyard: copyTiles(state.boneyard || []),
    board: copyTiles(state.board || []),
    turn: state.turn,
    phase: state.phase,
    winnerId: state.winnerId != null ? state.winnerId : null,
    scores: scores,
    roundResult: state.roundResult
      ? { winnerId: state.roundResult.winnerId, points: state.roundResult.points, blocked: !!state.roundResult.blocked }
      : null,
    passStreak: state.passStreak || 0,
    lastAction: state.lastAction || null,
  };
}

function deal(players, scores, rand) {
  if (!players || players.length < 2 || players.length > 4) {
    throw new Error('dealGame needs 2-4 players');
  }
  var deck = shuffle(createSet(), rand);
  var draw = DRAW_COUNTS[players.length];
  var hands = {};
  var keptScores = {};
  players.forEach(function (p, i) {
    hands[p.id] = deck.slice(i * draw, (i + 1) * draw);
    keptScores[p.id] = scores && scores[p.id] ? scores[p.id] : 0;
  });
  return {
    players: copyPlayers(players),
    hands: hands,
    boneyard: deck.slice(players.length * draw),
    board: [],
    turn: players[0].id,
    phase: 'playing',
    winnerId: null,
    scores: keptScores,
    roundResult: null,
    passStreak: 0,
    lastAction: 'deal',
  };
}

function dealGame(players, rand) {
  return deal(players, null, rand);
}

function startRound(state, rand) {
  return deal(state.players, state.scores, rand);
}

function openEnds(board) {
  if (!board || board.length === 0) return null;
  return { left: board[0][0], right: board[board.length - 1][1] };
}

function legalMoves(state, playerId) {
  if (!state || state.phase !== 'playing' || state.turn !== playerId) return [];
  var hand = state.hands[playerId] || [];
  var ends = openEnds(state.board);
  var moves = [];
  hand.forEach(function (tile, tileIndex) {
    if (!ends) {
      moves.push({ tileIndex: tileIndex, tile: [tile[0], tile[1]], ends: ['left'] });
      return;
    }
    var playable = [];
    if (tile[0] === ends.left || tile[1] === ends.left) playable.push('left');
    if (tile[0] === ends.right || tile[1] === ends.right) playable.push('right');
    if (playable.length) {
      moves.push({ tileIndex: tileIndex, tile: [tile[0], tile[1]], ends: playable });
    }
  });
  return moves;
}

function nextPlayerId(state, playerId) {
  var idx = state.players.findIndex(function (p) { return p.id === playerId; });
  return state.players[(idx + 1) % state.players.length].id;
}

function endRound(state, winnerId, points, blocked) {
  state.phase = 'roundOver';
  state.winnerId = winnerId;
  state.scores[winnerId] = (state.scores[winnerId] || 0) + points;
  state.roundResult = { winnerId: winnerId, points: points, blocked: blocked };
  return state;
}

function playTile(state, playerId, tileIndex, end) {
  var move = legalMoves(state, playerId).filter(function (m) {
    return m.tileIndex === tileIndex && m.ends.indexOf(end) !== -1;
  })[0];
  if (!move) return state; // illegal: unchanged

  var next = cloneState(state);
  var tile = next.hands[playerId].splice(tileIndex, 1)[0];
  var ends = openEnds(next.board);
  if (!ends) {
    next.board = [[tile[0], tile[1]]];
  } else if (end === 'right') {
    // Touching side (left of placed tile) must equal the right open end.
    next.board.push(tile[0] === ends.right ? [tile[0], tile[1]] : [tile[1], tile[0]]);
  } else {
    // Touching side (right of placed tile) must equal the left open end.
    next.board.unshift(tile[1] === ends.left ? [tile[0], tile[1]] : [tile[1], tile[0]]);
  }
  next.passStreak = 0;
  next.lastAction = 'play';

  if (next.hands[playerId].length === 0) {
    var points = 0;
    next.players.forEach(function (p) {
      if (p.id !== playerId) points += pipCount(next.hands[p.id]);
    });
    return endRound(next, playerId, points, false); // turn stays on winner
  }
  next.turn = nextPlayerId(next, playerId);
  return next;
}

function drawTile(state, playerId) {
  if (!state || state.phase !== 'playing' || state.turn !== playerId) return state;
  if (state.boneyard.length === 0) return state;
  if (legalMoves(state, playerId).length > 0) return state;
  var next = cloneState(state);
  next.hands[playerId].push(next.boneyard.pop());
  next.lastAction = 'draw'; // turn stays with the drawer
  return next;
}

function passTurn(state, playerId) {
  if (!state || state.phase !== 'playing' || state.turn !== playerId) return state;
  if (state.boneyard.length > 0) return state;
  if (legalMoves(state, playerId).length > 0) return state;

  var next = cloneState(state);
  next.passStreak = (state.passStreak || 0) + 1;
  next.lastAction = 'pass';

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
 * the highest-pip legal tile (ties: lowest tileIndex; end: 'right' if
 * playable there, else 'left'), or pass if still stuck. Always terminates:
 * each draw shrinks the boneyard, then exactly one play or pass happens.
 * `rand` is accepted for API symmetry; the bot is deterministic.
 */
function botTakeTurn(state, playerId, rand) { // eslint-disable-line no-unused-vars
  if (!state || state.phase !== 'playing' || state.turn !== playerId) return state;
  var next = state;
  while (legalMoves(next, playerId).length === 0 && next.boneyard.length > 0) {
    var drawn = drawTile(next, playerId);
    if (drawn === next) break; // safety: never spin
    next = drawn;
  }
  var moves = legalMoves(next, playerId);
  if (moves.length === 0) return passTurn(next, playerId);
  var best = moves[0];
  moves.forEach(function (m) {
    if (m.tile[0] + m.tile[1] > best.tile[0] + best.tile[1]) best = m;
  });
  var end = best.ends.indexOf('right') !== -1 ? 'right' : 'left';
  return playTile(next, playerId, best.tileIndex, end);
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
    players: copyPlayers(state.players),
    board: copyTiles(state.board || []),
    turn: state.turn,
    phase: state.phase,
    winnerId: state.winnerId != null ? state.winnerId : null,
    roundResult: state.roundResult
      ? { winnerId: state.roundResult.winnerId, points: state.roundResult.points, blocked: !!state.roundResult.blocked }
      : null,
    scores: scores,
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

/** Big end-cap labels, arrows pointing outward. Null on an empty board. */
function endLabels(board) {
  var ends = openEnds(board);
  if (!ends) return null;
  return { left: '◀ ' + ends.left, right: ends.right + ' ▶' };
}

/**
 * One short hint line for the player whose turn it is.
 * moves: legalMoves(state, playerId). opts: { isMyTurn, phase, boneyardCount }.
 * Returns '' when it is not your turn or the round is over.
 */
function turnHint(board, moves, opts) {
  var o = opts || {};
  if (!o.isMyTurn || o.phase === 'roundOver') return '';
  var ends = openEnds(board);
  if (!ends) return 'Play any gold tile';
  if (moves && moves.length > 0) {
    return ends.left === ends.right
      ? 'Play a gold tile — match ' + ends.left
      : 'Play a gold tile — match ' + ends.left + ' or ' + ends.right;
  }
  return o.boneyardCount > 0 ? 'No match — draw' : 'No match — pass';
}

module.exports = {
  createSet: createSet,
  shuffle: shuffle,
  dealGame: dealGame,
  startRound: startRound,
  openEnds: openEnds,
  legalMoves: legalMoves,
  playTile: playTile,
  drawTile: drawTile,
  passTurn: passTurn,
  pipCount: pipCount,
  botTakeTurn: botTakeTurn,
  publicState: publicState,
  handFor: handFor,
  boardChain: boardChain,
  endLabels: endLabels,
  turnHint: turnHint,
};

window.DominoGame = module.exports;
})();
