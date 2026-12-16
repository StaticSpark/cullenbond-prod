// Dominoes mock-money website — DOM wiring only. All rules live in logic.js.
// State persists in localStorage on this phone. ?demo=1 seeds sample
// players for screenshots and never touches saved state.
(function () {
  'use strict';
  var L = window.DominoesLogic;
  var STORAGE_KEY = 'dominoes-web-v1';
  var isDemo = /[?&]demo=1\b/.test(window.location.search);

  function demoState() {
    var s = L.createInitialState();
    s.roomCode = 'DEMO';
    s = L.addPlayer(s, 'Alex');
    s = L.addPlayer(s, 'Sam');
    var alex = s.players[0].id;
    var sam = s.players[1].id;
    s = L.addRound(s, alex, 25);
    s = L.addRound(s, alex, 20);
    s = L.addRound(s, sam, 25);
    s = L.addRound(s, sam, 5);
    // One settled $1 pot (Alex won) so balances/net show, then a live $5 pot.
    s = L.startPot(s, 1);
    s = L.pickWinner(s, alex);
    s = L.startPot(s, 5);
    return s;
  }

  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return L.createInitialState();
      var s = JSON.parse(raw);
      if (!s || !Array.isArray(s.players) || !Array.isArray(s.rounds) ||
          !Array.isArray(s.ledger)) return L.createInitialState();
      if (!s.topUps || typeof s.topUps !== 'object') s.topUps = {};
      if (!('pot' in s)) s.pot = null;
      if (!('roomCode' in s)) s.roomCode = null;
      return s;
    } catch (e) {
      return L.createInitialState();
    }
  }

  var state = isDemo ? demoState() : loadState();

  function save() {
    if (isDemo) return; // demo never overwrites the real saved game
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }

  function el(id) { return document.getElementById(id); }
  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render() {
    el('draw-line').textContent = L.drawLine(state.players.length);

    // Room
    var codeEl = el('room-code');
    if (state.roomCode) {
      codeEl.hidden = false;
      codeEl.textContent = state.roomCode;
      el('create-party').textContent = 'New code';
    } else {
      codeEl.hidden = true;
      el('create-party').textContent = 'Create party';
    }

    // Players
    var totals = L.playerTotals(state.players, state.rounds);
    var leaders = L.leaderIds(state.players, state.rounds);
    var money = {};
    L.balances(state).forEach(function (b) { money[b.id] = b; });

    el('no-players').hidden = state.players.length > 0;
    el('players').innerHTML = totals.map(function (t) {
      var isLeader = leaders.indexOf(t.id) !== -1;
      var m = money[t.id];
      var balanceHtml = m.balance < 5
        ? '<span class="low">$' + m.balance + ' mock</span>'
        : '<b>$' + m.balance + ' mock</b>';
      return '<div class="player' + (isLeader ? ' leader' : '') + '">' +
        '<div class="player-top">' +
          '<span class="player-name">' + (isLeader ? '<span class="crown">★ </span>' : '') + esc(t.name) + '</span>' +
          '<span class="player-total">' + t.total + '</span>' +
        '</div>' +
        '<p class="player-money">' + balanceHtml + ' · net ' + L.formatMoney(m.net) + '</p>' +
        '<div class="score-btns">' +
          [5, 10, 25].map(function (pts) {
            return '<button type="button" data-score="' + pts + '" data-player="' + t.id + '">+' + pts + '</button>';
          }).join('') +
        '</div>' +
        '<button type="button" class="ghost small topup" data-topup="' + t.id + '">+$20 mock top-up</button>' +
      '</div>';
    }).join('');

    // Pot
    var pot = state.pot;
    el('pot-start').hidden = !!pot;
    el('pot-active').hidden = !pot;
    el('pot-1').disabled = state.players.length < 2;
    el('pot-5').disabled = state.players.length < 2;
    if (pot) {
      var total = L.potTotal(pot);
      el('pot-total').textContent = '$' + total + ' pot';
      el('pot-sub').textContent = '$' + pot.stake + ' each · ' + pot.inIds.length + ' in';
      el('pot-toggles').innerHTML = state.players.map(function (p) {
        var isIn = pot.inIds.indexOf(p.id) !== -1;
        return '<button type="button" class="' + (isIn ? 'gold' : 'out') + '" data-toggle="' + p.id + '">' +
          esc(p.name) + ' · ' + (isIn ? 'IN' : 'OUT') + '</button>';
      }).join('');
      var enough = pot.inIds.length >= 2;
      el('winner-label').textContent = enough ? 'Winner takes $' + total : 'Need 2+ in to settle';
      el('pot-winners').innerHTML = enough ? state.players
        .filter(function (p) { return pot.inIds.indexOf(p.id) !== -1; })
        .map(function (p) {
          return '<button type="button" data-winner="' + p.id + '">' + esc(p.name) + ' wins</button>';
        }).join('') : '';
    }

    el('undo').disabled = state.rounds.length === 0;
  }

  function update(next) {
    state = next;
    save();
    render();
  }

  // --- Events ---
  el('add-player-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = el('player-name');
    var next = L.addPlayer(state, input.value);
    if (next !== state) input.value = '';
    update(next);
    input.focus();
  });

  el('players').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.score) update(L.addRound(state, btn.dataset.player, Number(btn.dataset.score)));
    else if (btn.dataset.topup) update(L.topUp(state, btn.dataset.topup));
  });

  el('create-party').addEventListener('click', function () {
    el('join-error').textContent = '';
    update(Object.assign({}, state, { roomCode: L.genRoomCode() }));
  });

  el('join-party').addEventListener('click', function () {
    var code = L.normalizeRoomCode(el('join-code').value);
    if (!code) {
      el('join-error').textContent = 'Codes are 4 letters.';
      return;
    }
    el('join-error').textContent = '';
    el('join-code').value = '';
    update(Object.assign({}, state, { roomCode: code }));
  });

  el('pot-1').addEventListener('click', function () { update(L.startPot(state, 1)); });
  el('pot-5').addEventListener('click', function () { update(L.startPot(state, 5)); });
  el('pot-cancel').addEventListener('click', function () { update(L.cancelPot(state)); });

  el('pot-active').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.toggle) update(L.togglePotPlayer(state, btn.dataset.toggle));
    else if (btn.dataset.winner) update(L.pickWinner(state, btn.dataset.winner));
  });

  el('undo').addEventListener('click', function () { update(L.undoLastRound(state)); });

  el('new-game').addEventListener('click', function () {
    if (window.confirm('New game? Scores and mock balances reset. Players stay.')) {
      update(L.resetGame(state));
    }
  });

  // QR: show the real expo-qr.png if it's been dropped in next to this page,
  // otherwise keep the honest placeholder. Never a fake QR.
  var qr = el('expo-qr');
  qr.addEventListener('load', function () {
    if (qr.naturalWidth > 0) {
      qr.hidden = false;
      el('qr-placeholder').hidden = true;
    }
  });
  qr.addEventListener('error', function () {
    qr.hidden = true;
    el('qr-placeholder').hidden = false;
  });
  if (qr.complete && qr.naturalWidth > 0) {
    qr.hidden = false;
    el('qr-placeholder').hidden = true;
  }

  render();
})();
