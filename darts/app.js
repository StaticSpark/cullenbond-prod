// Darts web: canvas board, slingshot pull-back throw, bots, camera wall mode.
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
  var pull = isDemo ? { dx: -24, dy: 205, power: L.pullPower(205, 330) } : null;
  var flying = null;
  var wallOn = false;
  var wallStream = null;
  function currentSigma() { return L.slingSigma(pull ? pull.power : 0.55); }
  function zoneColor() {
    var z = L.slingZone(pull ? pull.power : 0);
    return z === 'sweet' ? '#4ade80' : z === 'wild' ? '#e07a5f' : '#f2c14e';
  }
  function canThrow() {
    return state.phase === 'playing' && !flying &&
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
    if (wallOn) ctx.globalAlpha = 0.94;
    if (!wallOn) circle(1.19, '#151515');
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
    // aim + wobble circle (grows with pull), bands, flying dart, meter
    if (state.phase === 'playing') {
      var sigma = currentSigma();
      var jx = pull ? Math.sin(performance.now() / 85) * sigma * SCALE : 0;
      var jy = pull ? Math.cos(performance.now() / 110) * sigma * SCALE : 0;
      ctx.beginPath();
      ctx.arc(px(aim.x) + jx, py(aim.y) + jy, Math.max(6, sigma * 2 * SCALE), 0, Math.PI * 2);
      ctx.strokeStyle = pull ? zoneColor() : 'rgba(244,241,230,0.65)';
      ctx.lineWidth = pull ? 4 : 2.5;
      ctx.stroke();
      ctx.strokeStyle = '#f2c14e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px(aim.x) + jx - 14, py(aim.y) + jy);
      ctx.lineTo(px(aim.x) + jx + 14, py(aim.y) + jy);
      ctx.moveTo(px(aim.x) + jx, py(aim.y) + jy - 14);
      ctx.lineTo(px(aim.x) + jx, py(aim.y) + jy + 14);
      ctx.stroke();
    }
    if (pull) {
      var pullX = px(aim.x) + pull.dx;
      var pullY = Math.min(SIZE - 14, py(aim.y) + pull.dy);
      ctx.strokeStyle = '#f2c14e';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(C - 108, SIZE - 20); ctx.lineTo(pullX, pullY);
      ctx.moveTo(C + 108, SIZE - 20); ctx.lineTo(pullX, pullY);
      ctx.stroke();
      drawDartPx(pullX, pullY, 1.25, -90 + Math.max(-35, Math.min(35, pull.dx / 4)));
    }
    if (flying) drawDartPx(flying.x, flying.y, flying.scale, -18);
    ctx.globalAlpha = 1;
    var fill = el('meter-fill');
    if (fill) {
      fill.style.width = ((pull ? pull.power : 0) * 100) + '%';
      fill.style.background = zoneColor();
    }
    var sweet = el('meter-sweet');
    if (sweet) {
      sweet.style.left = (L.SLING.sweetLow * 100) + '%';
      sweet.style.width = ((L.SLING.sweetHigh - L.SLING.sweetLow) * 100) + '%';
    }
    var line = el('aim-line');
    if (line) {
      var z = pull ? L.slingZone(pull.power) : null;
      line.textContent = !pull ? 'Pull back on the board, release to throw.'
        : z === 'tap' ? 'Pull back…'
        : z === 'weak' ? 'Weak — it will drop low'
        : z === 'sweet' ? 'Sweet spot — release!'
        : 'Too hard — wobbling wild!';
      line.style.color = pull ? zoneColor() : '';
    }
  }
  function drawDartPx(x, y, scale, angleDeg) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angleDeg * Math.PI / 180);
    ctx.scale(scale, scale);
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(52, 0); ctx.stroke();
    ctx.fillStyle = '#c1272d';
    ctx.beginPath(); ctx.moveTo(44, 0); ctx.lineTo(66, -13); ctx.lineTo(66, 0); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(44, 0); ctx.lineTo(66, 13); ctx.lineTo(66, 0); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.restore();
  }
  function flyTo(landX, landY, fromX, fromY, done) {
    var toX = px(landX);
    var toY = py(landY);
    var startedAt = performance.now();
    var DURATION = 420;
    function frame(now) {
      var t = Math.min(1, (now - startedAt) / DURATION);
      var e = 1 - Math.pow(1 - t, 2);
      flying = {
        x: fromX + (toX - fromX) * e,
        y: fromY + (toY - fromY) * e - Math.sin(Math.PI * t) * 60,
        scale: 2.4 - 1.4 * e,
      };
      drawBoard();
      if (t < 1) window.requestAnimationFrame(frame);
      else { flying = null; done(); }
    }
    window.requestAnimationFrame(frame);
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

    el('players').innerHTML = state.players.map(function (p, i) {
      var legs = '';
      for (var k = 0; k < state.legsToWin; k += 1) {
        legs += k < state.legsWon[p.id] ? '●' : '○';
      }
      var turn = state.phase === 'playing' && i === state.currentIdx;
      return '<div class="player' + (turn ? ' turn' : '') + '">' +
        '<div class="player-name">' + esc(p.name) + (p.type === 'bot' ? ' 🤖' : '') + '</div>' +
        '<div class="player-remaining">' + state.remaining[p.id] + '</div>' +
        '<div class="player-legs">' + legs + '</div>' +
        '</div>';
    }).join('');

    // pickers
    syncPicker('count-picker', 'data-count', state.players.length);
    syncPicker('score-picker', 'data-score', state.startScore);
    syncPicker('legs-picker', 'data-legs', state.legsToWin);

    // room
    el('room-code').hidden = !state.roomCode;
    el('room-code').textContent = state.roomCode || '';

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
      aim = L.botAim(state);
      drawBoard();
      botTimer = window.setTimeout(function () {
        if (state.phase !== 'playing' || L.currentPlayer(state).type !== 'bot') return;
        var landX = aim.x + L.gaussian(Math.random) * L.BOT_SPREAD;
        var landY = aim.y + L.gaussian(Math.random) * L.BOT_SPREAD;
        flyTo(landX, landY, C, SIZE - 10, function () {
          if (state.phase === 'playing' && L.currentPlayer(state).type === 'bot') {
            update(L.throwDart(state, landX, landY));
          }
        });
      }, 450);
    }, 650);
  }

  // ---------- aiming + slingshot throwing ----------
  function canvasPoint(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width * SIZE,
      y: (e.clientY - rect.top) / rect.height * SIZE,
    };
  }
  function aimFromPoint(pt) {
    var x = (pt.x - C) / SCALE;
    var y = (C - pt.y) / SCALE;
    var r = Math.hypot(x, y);
    if (r > 1.15) { x = x / r * 1.15; y = y / r * 1.15; }
    aim = { x: x, y: y };
  }
  var pullStart = null;
  var pullRaf = 0;
  function pullLoop() {
    if (!pull) return;
    drawBoard();
    pullRaf = window.requestAnimationFrame(pullLoop);
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (!canThrow()) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    pullStart = canvasPoint(e);
    aimFromPoint(pullStart);
    pull = { dx: 0, dy: 0, power: 0 };
    pullLoop();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!pullStart || !pull) return;
    var pt = canvasPoint(e);
    pull.dx = pt.x - pullStart.x;
    pull.dy = Math.max(0, pt.y - pullStart.y);
    pull.power = L.pullPower(pull.dy, 330);
    drawBoard();
  });
  function releasePull() {
    if (!pullStart) return;
    pullStart = null;
    window.cancelAnimationFrame(pullRaf);
    var p = pull;
    pull = null;
    if (!p || p.power < L.SLING.minPower || !canThrow()) { drawBoard(); return; }
    var steer = Math.max(-0.2, Math.min(0.2, (-p.dx / SCALE) * 0.35));
    var dart = L.slingLanding(aim, p.power, steer, Math.random);
    var fromX = px(aim.x) + p.dx;
    var fromY = Math.min(SIZE - 14, py(aim.y) + p.dy);
    flyTo(dart.x, dart.y, fromX, fromY, function () {
      update(L.throwDart(state, dart.x, dart.y));
    });
  }
  canvas.addEventListener('pointerup', releasePull);
  canvas.addEventListener('pointercancel', function () {
    pullStart = null;
    pull = null;
    window.cancelAnimationFrame(pullRaf);
    drawBoard();
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // ---------- wall mode (camera overlay, not anchored AR) ----------
  el('wall-btn').addEventListener('click', function () {
    var video = el('wall-video');
    if (wallOn) {
      wallOn = false;
      if (wallStream) wallStream.getTracks().forEach(function (t) { t.stop(); });
      wallStream = null;
      video.hidden = true;
      el('wall-note').hidden = true;
      el('wall-btn').textContent = '📷 Wall mode (camera)';
      drawBoard();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      el('wall-note').hidden = false;
      el('wall-note').textContent = 'Camera not available in this browser.';
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(function (stream) {
        wallStream = stream;
        wallOn = true;
        video.srcObject = stream;
        video.hidden = false;
        video.play();
        el('wall-note').hidden = false;
        el('wall-btn').textContent = '📷 Wall mode on — tap to turn off';
        drawBoard();
      })
      .catch(function () {
        el('wall-note').hidden = false;
        el('wall-note').textContent = 'Camera permission denied — wall mode needs the camera.';
      });
  });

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
    el('room-note').textContent = 'Friend scans the QR or opens the link to join. Live score sync is in the phone app.';
    save();
    render();
  });
  el('join-room').addEventListener('click', function () {
    var code = L.normalizeRoomCode(el('join-code').value);
    if (!code) {
      el('room-note').textContent = 'Enter the 4-letter code. Friend scans the QR or opens the link to join. Live score sync is in the phone app.';
      return;
    }
    state.roomCode = code;
    el('room-note').textContent = 'Friend scans the QR or opens the link to join. Live score sync is in the phone app.';
    save();
    render();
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

  // tutorial on first visit
  try {
    if (!isDemo && !window.localStorage.getItem('darts-tutorial-seen')) {
      el('tutorial').hidden = false;
    }
  } catch (e) {}
  el('tutorial-ok').addEventListener('click', function () {
    el('tutorial').hidden = true;
    try { window.localStorage.setItem('darts-tutorial-seen', '1'); } catch (e) {}
  });
  // room link prefill: ?room=CODE
  var roomParam = /[?&](?:room|join)=([A-Za-z]{4})/.exec(window.location.search);
  if (roomParam) { el('join-code').value = roomParam[1].toUpperCase();
    state.roomCode = roomParam[1].toUpperCase();
    el('room-note').textContent = 'You joined room ' + state.roomCode + ' from the QR/link — straight into the game, no app needed.'; }
  function showRoomQr() {
    var qr = el('room-qr');
    var share = el('share-room');
    if (!state.roomCode) { qr.hidden = true; share.hidden = true; return; }
    var link = window.location.origin + window.location.pathname + '?join=' + state.roomCode;
    qr.src = 'https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=8&data=' + encodeURIComponent(link);
    qr.hidden = false;
    share.hidden = false;
    share.onclick = function () {
      if (navigator.share) navigator.share({ title: 'Darts room ' + state.roomCode, url: link });
      else if (navigator.clipboard) {
        navigator.clipboard.writeText(link);
        el('room-note').textContent = 'Join link copied — send it to your friend.';
      }
    };
  }
  var renderOrig = render;
  render = function () { renderOrig(); showRoomQr();
    if (window.renderBalance) window.renderBalance(el('balance'), state.players,
      state.phase === 'matchOver' ? state.matchWinnerId : null); };
  if (window.startPresence) window.startPresence(el('presence'), 'darts',
    function () { return { name: (state.players[0] && state.players[0].name) || 'Player',
      room: state.roomCode || null, status: state.roomCode ? 'in a room' : 'in lobby' }; },
    function (code) { el('join-code').value = code; el('join-room').click(); }, window.DartsNet);

  renderSetup();
  render();
  maybeBot();
})();
