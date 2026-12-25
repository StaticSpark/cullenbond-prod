// Pure game logic for the dominoes mock-money website.
// Adapted from ~/workspace/dominoes/src/logic.js (the Expo app) so the web
// and app rules stay identical, plus mock balances for the website.
// No DOM, no storage — plain functions over plain state, testable with
// `node --test`. Loads in the browser as window.DominoesLogic and in Node
// via module.exports.
//
// State shape:
// {
//   roomCode: string | null,            // e.g. "KQXM"
//   players:  [{ id, name }],
//   rounds:   [{ id, playerId, points }],        // one entry per score add
//   pot:      null | { stake: 1|5, inIds: [playerId] },
//   ledger:   [{ id, winnerId, stake, inIds, pot }],
//   topUps:   { [playerId]: dollars },  // mock top-ups, $20 each
// }
//
// Mock money: every player starts with $20 mock. Balance = 20 + net
// (+ any mock top-ups). No real money ever moves.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.DominoesLogic = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const ROOM_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I/L/O — easy to read aloud
  const STAKES = [1, 5];
  const START_BALANCE = 20; // mock dollars
  const TOP_UP = 20; // mock dollars per top-up tap

  function createInitialState() {
    return { roomCode: null, players: [], rounds: [], pot: null, ledger: [], topUps: {} };
  }

  // 6 letters from the 23-letter alphabet = 148M codes (was 4 = 280k,
  // guessable by subscribing). Secure bytes when no rand is injected
  // (tests inject rand); rejection sampling avoids modulo bias.
  function genRoomCode(rand) {
    let code = '';
    if (typeof rand === 'function') {
      for (let n = 0; n < 6; n += 1) {
        code += ROOM_LETTERS[Math.floor(rand() * ROOM_LETTERS.length) % ROOM_LETTERS.length];
      }
      return code;
    }
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    let bytes = null;
    if (c && typeof c.getRandomValues === 'function') {
      bytes = () => c.getRandomValues(new Uint8Array(1))[0];
    } else if (typeof require === 'function') {
      try {
        const Crypto = require('expo-crypto');
        if (Crypto && Crypto.getRandomBytes) bytes = () => Crypto.getRandomBytes(1)[0];
      } catch (e) { /* handled below */ }
    }
    if (!bytes) throw new Error('No secure random source for room code');
    while (code.length < 6) {
      const b = bytes();
      if (b < 230) code += ROOM_LETTERS[b % ROOM_LETTERS.length]; // 230 = 23*10
    }
    return code;
  }

  function normalizeRoomCode(input) {
    if (typeof input !== 'string') return null;
    // Accept new 6-letter codes (typed XXX-XXX or XXXXXX) and legacy
    // 4-letter codes so rooms/links from older builds still join.
    // Join-debug 2026-12-19f: texted codes arrive with trailing
    // punctuation ("KQX-MTP.") and Q gets typed as O/0 (codes never
    // contain O, so O/0 can only mean Q). Strip/map those; I/L still
    // reject (no unambiguous letter they could mean).
    const rawCode = input.trim().toUpperCase()
      .replace(/[.,!;:]+$/, '').replace(/[-\s]/g, '');
    /*gn-fix2-20261224: digit party codes (FX24) pass untouched; legacy letter
      codes keep the O/0->Q typo mapping. */
    if (/[0-9]/.test(rawCode))
      return /^[A-Z0-9]{6}$/.test(rawCode) || /^[A-Z0-9]{4}$/.test(rawCode) ? rawCode : null;
    const code = rawCode.replace(/[O0]/g, 'Q');
    // Generated codes never contain I/L/O: reject fast instead of
    // chasing a room that cannot exist (parity with Darts).
    return (/^[A-Z]{6}$/.test(code) || /^[A-Z]{4}$/.test(code)) && !/[ILO]/.test(code) ? code : null;
  }

  // Parity with app src/logic.js: extract code from a pasted join link
  // (?join=ABC-DEF, join/ABCDEF) or bare/XXX-XXX code; over-long rejects.
  function parseJoinInput(input) {
    if (typeof input !== 'string' || !input.trim()) return null;
    const text = input.trim();
    const m = text.match(/[?&]join=([A-Za-z0-]{4,7})(?![A-Za-z0-9-])/i) || text.match(/join\/([A-Za-z0-]{4,7})(?![A-Za-z0-9-])/i);
    return normalizeRoomCode(m ? m[1] : text);
  }

  // Next unused id like "p3" / "r7" — safe after undo/reset, unlike length+1.
  function nextId(prefix, items) {
    let max = 0;
    items.forEach((item) => {
      const n = parseInt(String(item.id).slice(prefix.length), 10);
      if (Number.isFinite(n) && n > max) max = n;
    });
    return `${prefix}${max + 1}`;
  }

  function addPlayer(state, name) {
    const clean = typeof name === 'string' ? name.trim() : '';
    if (!clean) return state;
    const dupe = state.players.some(
      (p) => p.name.toLowerCase() === clean.toLowerCase()
    );
    if (dupe) return state;
    const player = { id: nextId('p', state.players), name: clean };
    return { ...state, players: [...state.players, player] };
  }

  function playerTotals(players, rounds) {
    return players.map((p) => ({
      id: p.id,
      name: p.name,
      total: rounds
        .filter((r) => r.playerId === p.id)
        .reduce((sum, r) => sum + r.points, 0),
    }));
  }

  // Ids of everyone tied at the top. Empty before anyone has scored,
  // so the whole table doesn't light up at 0-0.
  function leaderIds(players, rounds) {
    const totals = playerTotals(players, rounds);
    if (totals.length === 0) return [];
    const best = Math.max(...totals.map((t) => t.total));
    if (best <= 0) return [];
    return totals.filter((t) => t.total === best).map((t) => t.id);
  }

  function addRound(state, playerId, points) {
    const pts = Number(points);
    if (!state.players.some((p) => p.id === playerId)) return state;
    if (!Number.isFinite(pts) || pts === 0) return state;
    const round = {
      id: nextId('r', state.rounds),
      playerId,
      points: Math.round(pts),
    };
    return { ...state, rounds: [...state.rounds, round] };
  }

  function undoLastRound(state) {
    if (state.rounds.length === 0) return state;
    return { ...state, rounds: state.rounds.slice(0, -1) };
  }

  function startPot(state, stake) {
    if (!STAKES.includes(stake)) return state;
    // Everyone starts IN; tap to sit out.
    return { ...state, pot: { stake, inIds: state.players.map((p) => p.id) } };
  }

  function togglePotPlayer(state, playerId) {
    if (!state.pot) return state;
    if (!state.players.some((p) => p.id === playerId)) return state;
    const inIds = state.pot.inIds.includes(playerId)
      ? state.pot.inIds.filter((id) => id !== playerId)
      : [...state.pot.inIds, playerId];
    return { ...state, pot: { ...state.pot, inIds } };
  }

  function cancelPot(state) {
    return state.pot ? { ...state, pot: null } : state;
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
    const entry = {
      id: nextId('l', state.ledger),
      winnerId,
      stake: state.pot.stake,
      inIds: [...state.pot.inIds],
      pot: potTotal(state.pot),
    };
    return { ...state, pot: null, ledger: [...state.ledger, entry] };
  }

  // Per-player net across all settled pots. Winner nets pot minus their own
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
    const topUps = { ...(state.topUps || {}) };
    topUps[playerId] = (topUps[playerId] || 0) + TOP_UP;
    return { ...state, topUps };
  }

  // Mock balance per player: $20 start + net + top-ups.
  function balances(state) {
    const topUps = state.topUps || {};
    return netLedger(state).map((row) => ({
      id: row.id,
      name: row.name,
      net: row.net,
      balance: START_BALANCE + row.net + (topUps[row.id] || 0),
    }));
  }

  // New game: scores, pot, ledger, and top-ups cleared (balances back to
  // $20 mock); players and room stay.
  function resetGame(state) {
    return { ...state, rounds: [], pot: null, ledger: [], topUps: {} };
  }

  // Cullen's draw rules: 2 players draw 9 chips each, 3 draw 7, 4 draw 5.
  // 5+ is host's choice (null). Fewer than 2: no draw yet.
  function chipsPerPlayer(playerCount) {
    if (playerCount === 2) return 9;
    if (playerCount === 3) return 7;
    if (playerCount === 4) return 5;
    return null;
  }

  function drawLine(playerCount) {
    if (playerCount <= 0) return 'Add players to start';
    if (playerCount === 1) return '1 player · add one more';
    const chips = chipsPerPlayer(playerCount);
    if (chips) return `${playerCount} players · ${chips} chips each`;
    return `${playerCount} players · host picks the draw`;
  }

  function formatMoney(amount) {
    if (amount > 0) return `+$${amount}`;
    if (amount < 0) return `-$${Math.abs(amount)}`;
    return '$0';
  }

  return {
    STAKES,
    START_BALANCE,
    TOP_UP,
    createInitialState,
    genRoomCode,
    normalizeRoomCode,
    parseJoinInput,
    addPlayer,
    playerTotals,
    leaderIds,
    addRound,
    undoLastRound,
    startPot,
    togglePotPlayer,
    cancelPot,
    potTotal,
    pickWinner,
    netLedger,
    topUp,
    balances,
    resetGame,
    chipsPerPlayer,
    drawLine,
    formatMoney,
  };
});
