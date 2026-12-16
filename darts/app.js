// Darts web: canvas board, aim + hold-to-steady throw, bots, mock pot.
// All rules live in logic.js (window.DartsLogic); this file is DOM +
// canvas + localStorage only. ?demo=1 seeds a mid-game for screenshots
// and never touches saved state; a plain load starts clean or saved.
(function () {
  'use strict';
  var L = window.DartsLogic;
  var STORAGE_KEY = 'darts-web-v1';
  var isDemo = /[?&]demo=1\b/.test(window.location.search);
  function el(id) { return document.getElementById(id); }
  function esc(t) {
    return String(t).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // ---------- state ----------
  function demoState() {
    var s = L.startMatch(L.createInitialState());
    // Mid-match: You lead 1-0 in legs, on 170 with the throw.
    // Bot's last turn (T20, 20, 5) is still on the board.
    s.legsWon[s.players[0].id] = 1;
    s.remaining[s.players[0].id] = 170;
    s.remaining[s.players[1].id] = 121;
    s.turnStartRemaining = 170;
    s.lastTurn = {
      playerId: s.players[1].id,
      darts: [L.scoreAt(0, 0.605), L.scoreAt(0.03, 0.79), L.scoreAt(-0.22, 0.74)],
      bust: false,
      checkout: false,
    };
    // One settled $1 pot (You won), then a live $5 pot.
    s = L.startPot(s, 1);
    s = L.pickWinner(s, s.players[0].id);
    s = L.startPot(s, 5);
    return s;
  }
  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return L.createInitialState();
      var s = JSON.parse(raw);
      if (!s || !Array.isArray(s.players) || s.players.length < 2 ||
          !s.remaining || !s.legsWon || !Array.isArray(s.ledger)) {
        return L.createInitialState();
      }
      if (!s.topUps || typeof s.topUps !== 'object') s.topUps = {};
      if (!Array.isArray(s.turnDarts)) s.turnDarts = [];
      if (!('pot' in s)) s.pot = null;
      if (!('roomCode' in s)) s.roomCode = null;
      if (!('lastTurn' in s)) s.lastTurn = null;
      return s;
    } catch (e) { return L.createInitialState(); }
  }
  var state = isDemo ? demoState() : loadState();
  function save() {
    if (isDemo) return;
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // Aim point in logic coords; default is the T20 bed.
  var aim = L.pointFor(20, 3);
  var holding = false;
  var holdStart = 0;
  var holdRaf = 0;
  var IDLE_SIGMA = 0.09;
  var MIN_SIGMA = 0.012;
  function currentSigma() {
    if (!holding) return IDLE_SIGMA;
    var t = (performance.now() - holdStart) / 1000;
    return Math.max(MIN_SIGMA, IDLE_SIGMA * Math.exp(-t / 0.45));
  }
  function canThrow() {
    return state.phase === 'playing' &&
      L.currentPlayer(state) && L.currentPlayer(state).type === 'human';
  }

  // ---------- board drawing ----------
  var canvas = el('board');
  var ctx = canvas.getContext('2d');
  var SIZE = 720;
  var C = SIZE / 2;
  var SCALE = 300; // logic r=1 (double-ring outer) in canvas px
  function px(x) { return C + x * SCALE; }
  function py(y) { return C - y * SCALE; }
  // Annulus sector centered degClockwiseFromTop, 18 degrees wide.
  function sector(rInner, rOuter, centerDeg, fill) {
    var a0 = (centerDeg - 9 - 90) * Math.PI / 180;
    var a1 = (centerDeg + 9 - 90) * Math.PI / 180;
    ctx.beginPath();
    ctx.arc(C, C, rOuter * SCALE, a0, a1);
    ctx.arc(C, C, rInner * SCALE, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(200,200,200,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  function circle(r, fill) {
    ctx.beginPath();
    ctx.arc(C, C, r * SCALE, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(200,200,200,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  function drawDart(dart, dim) {
    var x = px(dart.x);
    var y = py(dart.y);
    ctx.save();
    if (dim) ctx.globalAlpha = 0.75;
    // stem up-right, flight, tip
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 34, y - 44);
    ctx.stroke();
    ctx.fillStyle = '#f2c14e';
    ctx.beginPath();
    ctx.moveTo(x + 34, y - 44);
    ctx.lineTo(x + 58, y - 52);
    ctx.lineTo(x + 50, y - 28);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
  }
  function drawBoard() {
    ctx.clearRect(0, 0, SIZE, SIZE);
    // surround
    circle(1.19, '#151515');
    var R = L.RADII;
    L.SEGMENTS.forEach(function (segment, i) {
      var deg = i * 18;
      var even = i % 2 === 0; // 20: black wedge, red rings
      sector(R.outerBull, R.doubleOuter, deg, even ? '#1b1b1b' : '#e8d8b0');
      var ring = even ? '#c1272d' : '#1e7a46';
      sector(R.tripleInner, R.tripleOuter, deg, ring);
      sector(R.doubleInner, R.doubleOuter, deg, ring);
    });
    circle(R.outerBull, '#1e7a46');
    circle(R.bullseye, '#c1272d');
    // numbers
    ctx.fillStyle = '#f4f1e6';
    ctx.font = '800 32px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    L.SEGMENTS.forEach(function (segment, i) {
      var p = L.pointFor(segment, 1);
      var r = Math.hypot(p.x, p.y);
      ctx.fillText(String(segment), px(p.x / r * 1.11), py(p.y / r * 1.11));
    });
    // darts: this turn's, or the last turn's while they are retrieved
    var showingLast = state.turnDarts.length === 0 && state.lastTurn;
    var darts = showingLast ? state.lastTurn.darts : state.turnDarts;
    darts.forEach(function (d) { drawDart(d, !!showingLast); });
    // aim + wobble circle
    if (state.phase === 'playing') {
      var sigma = currentSigma();
      ctx.beginPath();
      ctx.arc(px(aim.x), py(aim.y), Math.max(6, sigma * 2 * SCALE), 0, Math.PI * 2);
      ctx.strokeStyle = holding ? '#f2c14e' : 'rgba(244,241,230,0.65)';
      ctx.lineWidth = holding ? 4 : 2.5;
      ctx.stroke();
      ctx.strokeStyle = '#f2c14e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px(aim.x) - 14, py(aim.y));
      ctx.lineTo(px(aim.x) + 14, py(aim.y));
      ctx.moveTo(px(aim.x), py(aim.y) - 14);
      ctx.lineTo(px(aim.x), py(aim.y) + 14);
      ctx.stroke();
    }
  }

  // ---------- render ----------
  function playerName(id) {
    var p = state.players.filter(function (q) { return q.id === id; })[0];
    return p ? p.name : '';
  }
  function render() {
    el('tagline').textContent = state.startScore + ' · double out · first to ' +
      state.legsToWin + (state.legsToWin === 1 ? ' leg' : ' legs');
    drawBoard();

    // banner: bust / leg / match
    var banner = el('banner');
    banner.className = '';
    if (state.phase === 'matchOver') {
      banner.hidden = false;
      banner.textContent = playerName(state.matchWinnerId) + ' wins the match!';
    } else if (state.phase === 'legOver') {
      banner.hidden = false;
      banner.textContent = playerName(state.legWinnerId) + ' wins the leg!';
    } else if (state.phase === 'playing' && state.turnDarts.length === 0 &&
               state.lastTurn && state.lastTurn.bust) {
      banner.hidden = false;
      banner.className = 'bust';
      banner.textContent = 'BUST — ' + playerName(state.lastTurn.playerId) + ', turn void';
    } else {
      banner.hidden = true;
      banner.textContent = '';
    }
    el('next-leg').hidden = state.phase !== 'legOver';
    el('rematch').hidden = state.phase !== 'matchOver';

    // turn line + checkout hint / last-turn summary
    var cur = L.currentPlayer(state);
    if (state.phase === 'setup') {
      el('turn-line').textContent = 'Set up below, then Start match';
    } else if (state.phase === 'playing' && cur) {
      el('turn-line').textContent = cur.type === 'bot'
        ? cur.name + ' throwing…'
        : cur.name + ' to throw';
    } else {
      el('turn-line').textContent = 'Leg ' + state.legNumber;
    }
    var hint = state.phase === 'playing' && cur
      ? L.checkoutHint(state.remaining[cur.id], L.dartsLeft(state))
      : null;
    if (hint) {
      el('checkout-line').textContent = 'Checkout: ' + hint.join(' · ');
    } else if (state.lastTurn && state.turnDarts.length === 0 && !state.lastTurn.bust) {
      var total = state.lastTurn.darts.reduce(function (a, d) { return a + d.score; }, 0);
      el('checkout-line').textContent = playerName(state.lastTurn.playerId) + ': ' +
        state.lastTurn.darts.map(function (d) { return d.label; }).join(' · ') + ' = ' + total;
    } else {
      el('checkout-line').textContent = '';
    }

    // turn dart chips
    var showingLast = state.turnDarts.length === 0 && state.lastTurn && state.phase === 'playing';
    var chips = showingLast ? state.lastTurn.darts : state.turnDarts;
    var html = '';
    for (var i = 0; i < 3; i += 1) {
      html += chips[i]
        ? '<div class="dart-chip">' + esc(chips[i].label) + '</div>'
        : '<div class="dart-chip empty">·</div>';
    }
    el('turn-darts').innerHTML = html;
    el('throw').disabled = !canThrow();

    // players / scores / mock balances
    var money = {};
    L.balances(state).forEach(function (b) { money[b.id] = b; });
    el('players').innerHTML = state.players.map(function (p, i) {
      var m = money[p.id];
      var bal = m.balance < 5
        ? '<span class="low">$' + m.balance + ' mock</span>'
        : '<b>$' + m.balance + ' mock</b>';
      var legs = '';
      for (var k = 0; k < state.legsToWin; k += 1) {
        legs += k < state.legsWon[p.id] ? '●' : '○';
      }
      var turn = state.phase === 'playing' && i === state.currentIdx;
      return '<div class="player' + (turn ? ' turn' : '') + '">' +
        '<div class="player-name">' + esc(p.name) + (p.type === 'bot' ? ' 🤖' : '') + '</div>' +
        '<div class="player-remaining">' + state.remaining[p.id] + '</div>' +
        '<div class="player-legs">' + legs + '</div>' +
        '<p class="player-money">' + bal + ' · net ' + L.formatMoney(m.net) + '</p>' +
        '<button type="button" class="ghost small topup" data-topup="' + p.id + '">+$20 mock top-up</button>' +
        '</div>';
    }).join('');

    // pickers
    syncPicker('count-picker', 'data-count', state.players.length);
    syncPicker('score-picker', 'data-score', state.startScore);
    syncPicker('legs-picker', 'data-legs', state.legsToWin);

    // room
    el('room-code').hidden = !state.roomCode;
    el('room-code').textContent = state.roomCode || '';

    // pot
    var pot = state.pot;
    el('pot-start').hidden = !!pot;
    el('pot-active').hidden = !pot;
    if (pot) {
      var potTotal = L.potTotal(pot);
      el('pot-total').textContent = '$' + potTotal + ' pot';
      el('pot-sub').textContent = '$' + pot.stake + ' each · ' + pot.inIds.length + ' in';
      el('pot-toggles').innerHTML = state.players.map(function (p) {
        var isIn = pot.inIds.indexOf(p.id) !== -1;
        return '<button type="button" class="' + (isIn ? 'gold' : 'out') + '" data-toggle="' +
          p.id + '">' + esc(p.name) + ' · ' + (isIn ? 'IN' : 'OUT') + '</button>';
      }).join('');
      var enough = pot.inIds.length >= 2;
      el('winner-label').textContent = enough ? 'Winner takes $' + potTotal : 'Need 2+ in to settle';
      el('pot-winners').innerHTML = enough ? state.players.filter(function (p) {
        return pot.inIds.indexOf(p.id) !== -1;
      }).map(function (p) {
        return '<button type="button" data-winner="' + p.id + '">' + esc(p.name) + ' won</button>';
      }).join('') : '';
    }
  }
  function syncPicker(id, attr, value) {
    var buttons = el(id).querySelectorAll('button');
    buttons.forEach(function (b) {
      b.className = Number(b.getAttribute(attr)) === value ? 'gold' : 'out';
    });
  }
  function renderSetup() {
    el('setup-rows').innerHTML = state.players.map(function (p, i) {
      return '<div class="setup-row">' +
        '<input type="text" maxlength="24" data-name="' + i + '" value="' + esc(p.name) +
        '" aria-label="Player ' + (i + 1) + ' name" autocomplete="off">' +
        '<button type="button" class="' + (p.type === 'bot' ? 'gold' : 'out') +
        '" data-type="' + i + '">' + (p.type === 'bot' ? 'Bot' : 'Human') + '</button>' +
        '</div>';
    }).join('');
  }
  function update(next) {
    state = next;
    save();
    render();
    maybeBot();
  }

  // ---------- bots ----------
  var botTimer = 0;
  function maybeBot() {
    window.clearTimeout(botTimer);
    if (state.phase !== 'playing') return;
    var cur = L.currentPlayer(state);
    if (!cur || cur.type !== 'bot') return;
    botTimer = window.setTimeout(function () {
      if (state.phase !== 'playing' || L.currentPlayer(state).type !== 'bot') return;
      aim = L.botAim(state); // show where the bot is aiming
      drawBoard();
      botTimer = window.setTimeout(function () {
        if (state.phase !== 'playing' || L.currentPlayer(state).type !== 'bot') return;
        update(L.botThrow(state, Math.random));
      }, 450);
    }, 650);
  }

  // ---------- aiming + throwing ----------
  function aimFromEvent(e) {
    var rect = canvas.getBoundingClientRect();
    var x = ((e.clientX - rect.left) / rect.width * SIZE - C) / SCALE;
    var y = (C - (e.clientY - rect.top) / rect.height * SIZE) / SCALE;
    var r = Math.hypot(x, y);
    if (r > 1.15) { x = x / r * 1.15; y = y / r * 1.15; }
    aim = { x: x, y: y };
    drawBoard();
  }
  var aiming = false;
  canvas.addEventListener('pointerdown', function (e) {
    aiming = true;
    canvas.setPointerCapture(e.pointerId);
    aimFromEvent(e);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (aiming) aimFromEvent(e);
  });
  canvas.addEventListener('pointerup', function () { aiming = false; });
  canvas.addEventListener('pointercancel', function () { aiming = false; });

  var throwBtn = el('throw');
  function holdLoop() {
    if (!holding) return;
    drawBoard();
    holdRaf = window.requestAnimationFrame(holdLoop);
  }
  throwBtn.addEventListener('pointerdown', function (e) {
    if (!canThrow()) return;
    e.preventDefault();
    throwBtn.setPointerCapture(e.pointerId);
    holding = true;
    holdStart = performance.now();
    holdLoop();
  });
  throwBtn.addEventListener('pointerup', function () {
    if (!holding) return;
    var sigma = currentSigma();
    holding = false;
    window.cancelAnimationFrame(holdRaf);
    if (!canThrow()) { drawBoard(); return; }
    update(L.throwDart(state,
      aim.x + L.gaussian(Math.random) * sigma,
      aim.y + L.gaussian(Math.random) * sigma));
  });
  throwBtn.addEventListener('pointercancel', function () {
    holding = false;
    window.cancelAnimationFrame(holdRaf);
    drawBoard();
  });
  throwBtn.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // ---------- setup / match controls ----------
  function readSetupNames() {
    var inputs = el('setup-rows').querySelectorAll('input[data-name]');
    inputs.forEach(function (input) {
      var i = Number(input.getAttribute('data-name'));
      if (state.players[i] && input.value.trim()) {
        state.players[i].name = input.value.trim().slice(0, 24);
      }
    });
  }
  el('count-picker').addEventListener('click', function (e) {
    var n = Number(e.target.getAttribute && e.target.getAttribute('data-count'));
    if (!n || n === state.players.length) return;
    readSetupNames();
    var list = state.players.slice(0, n);
    while (list.length < n) list.push({ name: 'Bot ' + (list.length + 1), type: 'bot' });
    update(L.setPlayers(state, list));
    renderSetup();
  });
  el('setup-rows').addEventListener('click', function (e) {
    var i = e.target.getAttribute && e.target.getAttribute('data-type');
    if (i === null || i === undefined) return;
    readSetupNames();
    var p = state.players[Number(i)];
    p.type = p.type === 'bot' ? 'human' : 'bot';
    save();
    renderSetup();
    render();
  });
  el('setup-rows').addEventListener('input', function (e) {
    var i = e.target.getAttribute && e.target.getAttribute('data-name');
    if (i === null || i === undefined) return;
    var p = state.players[Number(i)];
    if (p && e.target.value.trim()) p.name = e.target.value.trim().slice(0, 24);
    save();
    render(); // render() never rewrites setup rows, so typing is safe
  });
  el('score-picker').addEventListener('click', function (e) {
    var n = Number(e.target.getAttribute && e.target.getAttribute('data-score'));
    if (n) update(L.setStartScore(state, n));
  });
  el('legs-picker').addEventListener('click', function (e) {
    var n = Number(e.target.getAttribute && e.target.getAttribute('data-legs'));
    if (n) update(L.setLegsToWin(state, n));
  });
  el('start-match').addEventListener('click', function () {
    readSetupNames();
    aim = L.pointFor(20, 3);
    update(L.startMatch(state));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  el('next-leg').addEventListener('click', function () {
    aim = L.pointFor(20, 3);
    update(L.nextLeg(state));
  });
  el('rematch').addEventListener('click', function () {
    aim = L.pointFor(20, 3);
    update(L.startMatch(state));
  });
  el('new-game').addEventListener('click', function () {
    window.clearTimeout(botTimer);
    readSetupNames();
    update(L.setPlayers(state, state.players));
    renderSetup();
  });

  // ---------- room (honest: no sync yet) ----------
  el('create-room').addEventListener('click', function () {
    state.roomCode = L.genRoomCode(Math.random);
    el('room-note').textContent = 'Sync coming — host screen keeps score tonight.';
    save();
    render();
  });
  el('join-room').addEventListener('click', function () {
    var code = L.normalizeRoomCode(el('join-code').value);
    if (!code) {
      el('room-note').textContent = 'Enter the 4-letter code. Sync coming — host screen keeps score tonight.';
      return;
    }
    state.roomCode = code;
    el('room-note').textContent = 'Sync coming — host screen keeps score tonight.';
    save();
    render();
  });

  // ---------- pot / top-ups ----------
  el('pot-1').addEventListener('click', function () { update(L.startPot(state, 1)); });
  el('pot-5').addEventListener('click', function () { update(L.startPot(state, 5)); });
  el('pot-cancel').addEventListener('click', function () { update(L.cancelPot(state)); });
  el('pot-toggles').addEventListener('click', function (e) {
    var id = e.target.getAttribute && e.target.getAttribute('data-toggle');
    if (id) update(L.togglePotPlayer(state, id));
  });
  el('pot-winners').addEventListener('click', function (e) {
    var id = e.target.getAttribute && e.target.getAttribute('data-winner');
    if (id) update(L.pickWinner(state, id));
  });
  el('players').addEventListener('click', function (e) {
    var id = e.target.getAttribute && e.target.getAttribute('data-topup');
    if (id) update(L.topUp(state, id));
  });

  // ---------- QR: show expo-qr.png when it exists, else placeholder ----------
  var qr = el('expo-qr');
  function qrLoaded() {
    if (qr.naturalWidth > 0) {
      qr.hidden = false;
      el('qr-placeholder').hidden = true;
    }
  }
  qr.addEventListener('load', qrLoaded);
  if (qr.complete) qrLoaded();

  renderSetup();
  render();
  maybeBot();
})();
