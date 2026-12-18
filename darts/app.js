// Darts web: canvas board, slingshot pull-back throw, bots.
// All rules live in logic.js (window.DartsLogic); this file is DOM +
// canvas + localStorage only. ?demo=1 seeds a mid-game for screenshots
// and never touches saved state; a plain load starts clean or saved.
(function () {
  'use strict';
  var L = window.DartsLogic;
  var Cr = window.DartsCredits;
  var R = window.DartsRoom;
  var Net = window.DartsNet;
  var STORAGE_KEY = 'darts-web-v1';
  var WALLET_KEY = 'darts-credits-v1';
  var isDemo = /[?&]demo=1\b/.test(window.location.search);
  var isCreditsDemo = /[?&]credits=1\b/.test(window.location.search);
  var isEphemeral = isDemo || isCreditsDemo; // demos never touch saved state
  var isProd = /[?&]prod=1\b/.test(window.location.search) ||
    /(^|\.)cullenbond\.com$/.test(window.location.hostname); // production host: mock store hidden, no charging (no ?prod=1 needed)
  // Matchmaking first: board stays hidden until a match is picked.
  // A ?join=CODE link lands in the visible room lobby (joined/waiting/
  // full status) — board appears only when the host starts. Opening
  // the board on join hid #room (body.playing) and joining looked dead.
  var matchChosen = isEphemeral;
  function showMatch(scroll) {
    matchChosen = true;
    var g = el('game'); if (g) g.hidden = false;
    document.body.classList.add('playing'); // fixed no-scroll game screen
    window.scrollTo(0, 0);
  }
  function hideMatch() {
    matchChosen = false;
    var g = el('game'); if (g) g.hidden = true;
    document.body.classList.remove('playing'); // store/setup/room back below
  }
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
      if (!raw) return L.createInitialState(); // matchmaking first: no board until a match is picked
      var s = JSON.parse(raw);
      if (!s || !Array.isArray(s.players) || s.players.length < 2 ||
          !s.remaining || !s.legsWon || !Array.isArray(s.ledger)) {
        return L.createInitialState();
      }
      if (!s.topUps || typeof s.topUps !== 'object') s.topUps = {};
      if (!Array.isArray(s.turnDarts)) s.turnDarts = [];
      if (!('pot' in s)) s.pot = null;
      if (s.phase === 'playing' || s.phase === 'legOver') matchChosen = true; // resume a live match
      else s = L.createInitialState(); // finished/setup save: back to matchmaking, don't auto-start
      s.roomCode = null; // rooms never survive a reload — rejoin live
      if (!('lastTurn' in s)) s.lastTurn = null;
      return s;
    } catch (e) { return L.createInitialState(); }
  }
  var state = isEphemeral ? demoState() : loadState();
  if (isCreditsDemo) {
    state.phase = 'matchOver';
    state.matchWinnerId = state.players[0].id;
    state.legsWon[state.players[0].id] = 2;
  }
  // ---------- room sync (host-authoritative MQTT, same wire as app) ----------
  var role = null; // null=local | 'host' | 'guest'
  var roomNet = null, roomTopics = null, netReady = false;
  var roster = []; // host only: [{id,name,type,token}]
  var lobby = null; // {players,mode,legsToWin,started}
  var roomStarted = false;
  var myToken = null, myPlayerId = null;
  var pendingThrow = false, joinTimer = 0, prevGuestPhase = null;
  var roomStatus = '';
  function save() {
    if (isEphemeral || role !== null) return; // room state lives on the host
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // ---------- credits wallet (local, mock store, no cashout) ----------
  function loadWallet() {
    if (isCreditsDemo) {
      var w = Cr.declareAge(Cr.createWallet(), true);
      w = Cr.chargeForGame(w, { synced: true }).wallet; // 175
      return Cr.awardWin(w, { eligible: true }).wallet; // free game + spin
    }
    if (isDemo) return Cr.declareAge(Cr.createWallet(), true);
    try {
      var raw = window.localStorage.getItem(WALLET_KEY);
      return Cr.normalizeWallet(raw ? JSON.parse(raw) : null);
    } catch (e) { return Cr.createWallet(); }
  }
  var wallet = loadWallet();
  var lastAward = isCreditsDemo;
  var creditsNote = '';
  function saveWallet() {
    if (isEphemeral) return;
    try { window.localStorage.setItem(WALLET_KEY, JSON.stringify(wallet)); } catch (e) {}
  }
  // Local games and live-synced room games (host recomputes every
  // score) charge 25 and earn winner rewards. A room that never
  // connected is never charged: host start is blocked until netReady,
  // and guests charge only when the host's match actually starts.
  function gameSynced() { return role === null || netReady; }
  function tryCharge() {
    if (isEphemeral || isProd) return true; // production: mock store hidden, never charge
    if (wallet.age === 'unknown') return true; // never gate first play on credits
    var r = Cr.chargeForGame(wallet, { synced: gameSynced() });
    if (r.ok) {
      wallet = r.wallet; lastAward = false; creditsNote = '';
      saveWallet();
      return true;
    }
    creditsNote = r.reason === 'insufficient'
      ? 'Not enough credits — a match costs ' + Cr.GAME_COST + '. Grab a pack (mock, $0 charged) or win a free game.'
      : 'Confirm your age to use credits.';
    renderCredits();
    el('credits').scrollIntoView({ behavior: 'smooth' });
    return false;
  }
  function renderCredits() {
    el('credits').hidden = isProd; // mock store + age gate hidden in production
    el('wallet-btn').hidden = isProd; // no dead coin button in production
    var gate = el('age-gate');
    gate.hidden = isEphemeral || wallet.age !== 'unknown';
    var bal = el('credits-balance');
    var note = el('credits-note');
    if (wallet.age === 'minor') {
      bal.textContent = 'Free play';
      note.textContent = 'Credits and the store are 18+. You can keep playing free.';
    } else if (wallet.age === 'adult') {
      bal.textContent = '🪙 ' + wallet.balance + ' credits' +
        (wallet.freeGames > 0 ? ' · ' + wallet.freeGames + ' free game' + (wallet.freeGames > 1 ? 's' : '') : '') +
        (wallet.wheelSpins > 0 ? ' · 🎡 ' + wallet.wheelSpins + ' spin' + (wallet.wheelSpins > 1 ? 's' : '') : '');
      note.textContent = creditsNote ||
        ('A match costs ' + Cr.GAME_COST + ' credits · winner plays free + spins the wheel' +
         (role ? ' · room match, scores sync live' : ''));
    } else {
      bal.textContent = '200 free credits on join';
      note.textContent = '18+ for credits. No cash value, no cashout.';
    }
    note.className = creditsNote ? 'warn' : '';
    el('store-details').hidden = isProd || wallet.age !== 'adult';
    if (isCreditsDemo) el('store-details').open = true;
    el('mock-note').hidden = wallet.age !== 'adult';
    el('age-redeclare').hidden = wallet.age !== 'minor';
    el('credits-ledger').innerHTML = (wallet.ledger || []).slice(-8).reverse().map(function (e) {
      return '<div class="ledger-row"><span>' + esc(e.note || e.type) + '</span><b>' +
        (e.amount > 0 ? '+' + e.amount : e.amount) + ' · ' + e.balanceAfter + '</b></div>';
    }).join('') || '<p class="note">No credit activity yet.</p>';
    // winner panel + wheel
    var showWinner = !isProd && state.phase === 'matchOver' && (lastAward || wallet.wheelSpins > 0);
    el('winner-panel').hidden = !showWinner;
    if (showWinner) {
      el('winner-line').textContent = '🏆 Winner plays free!';
      el('spin-wheel').hidden = wallet.wheelSpins < 1;
      el('spin-wheel').textContent = '🎡 Spin the wheel (' + wallet.wheelSpins + ')';
    }
    var cost = wallet.age !== 'adult' ? '' :
      wallet.freeGames > 0 ? ' · FREE game' : ' · ' + Cr.GAME_COST + ' credits';
    el('start-match').textContent = 'Start match' + cost;
    el('rematch').textContent = 'Rematch' + cost;
  }

  // Aim point in logic coords; starts on T20, then the HUMAN's last
  // aim persists across darts and turns (bot aim never overwrites it).
  var aim = { x: 0, y: 0.25 }; // rough start, never a free triple
  var humanAim = { x: aim.x, y: aim.y };
  function setAim(p) { aim = p; humanAim = { x: p.x, y: p.y }; }
  var lastTurnPlayerId = null;
  var pull = isDemo ? { dx: -24, dy: 150, power: L.pullPower(150, 240) } : null; // frozen mid-pull, sweet zone
  var flying = null;
  var assist = 'med'; // harder default, never sold
  try {
    var savedAssist = window.localStorage.getItem('darts-assist');
    if (savedAssist === 'high' || savedAssist === 'med' || savedAssist === 'off') assist = savedAssist;
  } catch (e) {}
  var guidedDone = false;
  try { guidedDone = !!window.localStorage.getItem('darts-guided-done'); } catch (e) {}
  if (isDemo) guidedDone = false; // screenshot shows the guided hint

  // ---------- subtle synthesized sounds (no audio files) ----------
  // WebAudio only, created/resumed inside a user gesture. Whoosh on
  // release, soft thock on the board, duller thud on a miss. Bot
  // throws reuse the unlocked context quietly; nothing plays before
  // the player has touched the game, and the toggle persists.
  var soundOn = true;
  try { soundOn = window.localStorage.getItem('darts-sound') !== 'off'; } catch (e) {}
  var audioCtx = null;
  function ensureAudio() {
    if (!soundOn) return null;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (e) { return null; }
  }
  function noiseBuffer(ctx, seconds) {
    var buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * seconds)), ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    return buf;
  }
  function playWhoosh() {
    var ctx = audioCtx; if (!ctx || !soundOn) return;
    try {
      var t = ctx.currentTime;
      var src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 0.3);
      var filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.Q.value = 1.1;
      filter.frequency.setValueAtTime(520, t);
      filter.frequency.exponentialRampToValueAtTime(1900, t + 0.24);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.1, t + 0.09);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      src.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
      src.start(t); src.stop(t + 0.32);
    } catch (e) {}
  }
  function playThock(hit) {
    var ctx = audioCtx; if (!ctx || !soundOn) return;
    try {
      var t = ctx.currentTime;
      var osc = ctx.createOscillator(); osc.type = 'triangle';
      osc.frequency.setValueAtTime(hit ? 165 : 110, t);
      osc.frequency.exponentialRampToValueAtTime(hit ? 72 : 52, t + 0.13);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(hit ? 0.16 : 0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(t); osc.stop(t + 0.18);
      var src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 0.07);
      var filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
      filter.frequency.value = hit ? 950 : 520;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(hit ? 0.07 : 0.05, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      src.connect(filter); filter.connect(ng); ng.connect(ctx.destination);
      src.start(t); src.stop(t + 0.09);
    } catch (e) {}
  }
  function currentSigma() { return L.slingSigma(pull ? pull.power : 0.55) * L.assistScale(assist); }
  // Shared logic wobble: display and release use the identical offset.
  function wobbleOffset(now) { return L.wobbleOffset(now, currentSigma()); }
  function zoneColor() {
    var z = L.slingZone(pull ? pull.power : 0);
    return z === 'sweet' ? '#4ade80' : z === 'wild' ? '#e07a5f' : '#f2c14e';
  }
  function canThrow() {
    var cur = L.currentPlayer(state);
    return state.phase === 'playing' && !flying && !pendingThrow && cur &&
      cur.type === 'human' && (role === null || cur.id === myPlayerId);
  }

  // ---------- board drawing ----------
  var canvas = el('board');
  var ctx = canvas.getContext('2d');
  var SIZE = 720;
  var C = SIZE / 2;
  var SCALE = 318; // logic r=1 in canvas px: scoring dia 636/720 = 88% of frame (was 83%)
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
    circle(1.12, '#151515'); // slim number ring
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
    ctx.font = '800 30px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    L.SEGMENTS.forEach(function (segment, i) {
      var p = L.pointFor(segment, 1);
      var r = Math.hypot(p.x, p.y);
      ctx.fillText(String(segment), px(p.x / r * 1.065), py(p.y / r * 1.065));
    });
    // darts: this turn's, or the last turn's while they are retrieved
    var showingLast = state.turnDarts.length === 0 && state.lastTurn;
    var darts = showingLast ? state.lastTurn.darts : state.turnDarts;
    darts.forEach(function (d) { drawDart(d, !!showingLast); });
    // aim + wobble circle (grows with pull), bands, flying dart, meter
    if (state.phase === 'playing') {
      var sigma = currentSigma();
      var wo = wobbleOffset(performance.now());
      var jx = wo.x * SCALE; // crosshair orbits whole wobble radius
      var jy = -wo.y * SCALE;
      ctx.beginPath();
      ctx.arc(px(aim.x), py(aim.y), Math.max(10, sigma * 1.7 * SCALE), 0, Math.PI * 2);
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
    // Idle pouch lives in the DOM zone below the board (separate from
    // aim); canvas only draws bands while a sling pull is charged.
    if (pull && pull.dy >= 0) {
      var pullX = px(aim.x) + pull.dx;
      var pullY = Math.min(SIZE - 14, py(aim.y) + pull.dy);
      ctx.strokeStyle = '#f2c14e';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(C - 84, SIZE - 14); ctx.lineTo(pullX, pullY);
      ctx.moveTo(C + 84, SIZE - 14); ctx.lineTo(pullX, pullY);
      ctx.stroke();
      drawDartPx(pullX, pullY, 1.25, -90 + Math.max(-35, Math.min(35, pull.dx / 4)));
    }
    if (flying) drawDartPx(flying.x, flying.y, flying.scale, flying.angle == null ? -18 : flying.angle);
    ctx.globalAlpha = 1;
    var pd = el('pouch-dart');
    if (pd) pd.style.transform = 'rotate(-45deg) translate(' + (pull ? Math.max(-60, Math.min(60, pull.cssDx || 0)) : 0) + 'px,' + (pull ? Math.min(150, Math.max(0, pull.cssDy || 0)) : 0) + 'px) scale(' + (pull ? 1 + pull.power * 0.5 : 1) + ')';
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
      line.textContent = !pull ? 'Rough target ' + L.scoreAt(aim.x, aim.y).label + ' · pull down, release in green.'
        : z === 'tap' ? 'Pull DOWN…'
        : z === 'weak' ? 'Weak — it will drop low'
        : z === 'sweet' ? 'Sweet spot — release!'
        : 'Too hard — wobbling wild!';
      line.style.color = pull ? zoneColor() : '';
    }
    var gh = el('pull-hint');
    if (gh) gh.hidden = guidedDone || state.phase !== 'playing' || !canThrow() ||
      !(el('banner').hidden);
    var pouchEl = el('pouch');
    if (pouchEl) {
      var live = state.phase === 'playing' && canThrow();
      pouchEl.className = live ? '' : 'idle';
      var pl = el('pouch-label');
      var dleft = 3 - state.turnDarts.length;
      if (pl) pl.innerHTML = live ? 'Dart ' + (state.turnDarts.length + 1) + ' of 3 — ' + dleft + ' left<br>▼ PULL BACK ▼<br><small>release in green</small>'
        : state.phase !== 'playing' ? 'Match over — rematch or Home'
        : 'Waiting…';
      var pd = el('pouch-dart');
      if (pd) pd.style.transform = 'translate(' +
        (pull ? Math.max(-60, Math.min(60, (pull.cssDy > 0 ? pull.dx / 2 : 0))) : 0) + 'px,' +
        (pull ? Math.max(0, Math.min(120, pull.cssDy || 0)) : 0) + 'px) rotate(-45deg)';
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
  // Frame-by-frame flight: 10 stepped poses (~44ms each) from the
  // hand/pouch below the board up to the landing spot — a DOM dart
  // over the throw zone, so it is visible the whole way (canvas
  // would clip it below the board). Subtle: small arc, slight tilt,
  // shrinks a little. Reduced-motion = land immediately.
  function flyTo(landX, landY, fromX, fromY, done, fromClient) {
    playWhoosh();
    var zone = el('throw-zone');
    var dartEl = el('flying-dart');
    var rect = canvas.getBoundingClientRect();
    var zr = zone.getBoundingClientRect();
    var to = {
      x: rect.left - zr.left + px(landX) / SIZE * rect.width,
      y: rect.top - zr.top + py(landY) / SIZE * rect.height,
    };
    var from;
    if (fromClient && typeof fromClient.x === 'number') {
      from = { x: fromClient.x - zr.left, y: fromClient.y - zr.top }; // the hand that released
    } else {
      var pd = el('pouch-dart');
      var pr = pd ? pd.getBoundingClientRect() : null;
      from = pr && pr.width
        ? { x: pr.left + pr.width / 2 - zr.left, y: pr.top + pr.height / 2 - zr.top }
        : { x: rect.left - zr.left + fromX / SIZE * rect.width, y: rect.top - zr.top + rect.height };
    }
    var reduced = false;
    try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    var FRAMES = reduced ? 1 : 10;
    var DURATION = reduced ? 0 : 440;
    var startedAt = performance.now();
    flying = { x: fromX, y: fromY, scale: 1 }; // locks input while airborne
    function frame(now) {
      var t = DURATION ? Math.min(1, (now - startedAt) / DURATION) : 1;
      var q = t >= 1 ? 1 : Math.floor(t * FRAMES) / FRAMES; // stepped poses, not smooth glide
      var e = 1 - Math.pow(1 - q, 2);
      if (dartEl) {
        dartEl.className = 'on';
        dartEl.style.left = (from.x + (to.x - from.x) * e) + 'px';
        dartEl.style.top = (from.y + (to.y - from.y) * e - Math.sin(Math.PI * q) * 28) + 'px';
        dartEl.style.transform = 'translate(-50%,-50%) rotate(' + (-52 + 34 * e) + 'deg) scale(' + (1.15 - 0.35 * e) + ')';
      }
      if (t < 1) window.requestAnimationFrame(frame);
      else {
        if (dartEl) dartEl.className = '';
        flying = null;
        playThock(L.scoreAt(landX, landY).score > 0);
        done();
      }
    }
    window.requestAnimationFrame(frame);
  }

  // ---------- render ----------
  var matchWins = {};
  try { matchWins = JSON.parse(window.localStorage.getItem('darts-match-wins') || '{}') || {}; } catch (e) { matchWins = {}; }
  function playerName(id) {
    var p = state.players.filter(function (q) { return q.id === id; })[0];
    return p ? p.name : '';
  }
  function render() {
    var modeText = (state.startScore === 'cricket'
      ? 'Cricket · close 20–15 + bull'
      : state.startScore + ' · double out') + ' · first to ' +
      state.legsToWin + (state.legsToWin === 1 ? ' leg' : ' legs');
    el('tagline').textContent = modeText;
    el('mode-line').textContent = (state.startScore === 'cricket' ? 'Cricket' : state.startScore) +
      ' · Leg ' + state.legNumber + ' · first to ' + state.legsToWin;
    drawBoard();

    // banner: bust / leg / match
    var banner = el('banner');
    banner.className = '';
    if (state.phase === 'matchOver') {
      banner.hidden = false;
      var wn = playerName(state.matchWinnerId);
      banner.textContent = wn + (wn === 'You' ? ' win' : ' wins') + ' the match!';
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
    document.body.classList.toggle('over', state.phase !== 'playing');
    el('next-leg').hidden = state.phase !== 'legOver' || role === 'guest';
    el('rematch').hidden = state.phase !== 'matchOver' || role === 'guest';

    // turn line + checkout hint / last-turn summary
    var cur = L.currentPlayer(state);
    if (role === 'guest' && !roomStarted) {
      el('turn-line').textContent = myPlayerId
        ? 'In the room — waiting for host to start…'
        : 'Joining room — waiting for host…';
    } else if (role === 'host' && !roomStarted) {
      el('turn-line').textContent = 'Share the QR, then Start room match';
    } else if (state.phase === 'setup') {
      el('turn-line').textContent = 'Set up below, then Start match';
    } else if (state.phase === 'playing' && cur) {
      el('turn-line').textContent = cur.type === 'bot'
        ? cur.name + ' throwing…'
        : (role !== null && cur.id === myPlayerId ? 'Your throw' : cur.name + ' to throw') + ' — dart ' + (state.turnDarts.length + 1) + ' of 3 (' + (3 - state.turnDarts.length) + ' left)';
    } else {
      el('turn-line').textContent = 'Leg ' + state.legNumber;
    }
    var hint = state.phase === 'playing' && cur && state.startScore !== 'cricket'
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
        ? '<div class="dart-chip thrown">➶ ' + esc(chips[i].label) + '</div>'
        : '<div class="dart-chip empty">➶ dart ' + (i + 1) + '</div>';
    }
    el('turn-darts').innerHTML = html;
    var rack = el('dart-rack');
    if (rack) { var rd = rack.querySelectorAll('.rack-dart');
      rd.forEach(function (d, i) { d.className = 'rack-dart' + (i < state.turnDarts.length ? ' gone' : ''); });
      rack.setAttribute('aria-label', (3 - state.turnDarts.length) + ' darts remaining');
      var rc = el('rack-count'); if (rc) rc.textContent = (3 - state.turnDarts.length) + ' left'; }

    el('players').innerHTML = state.players.map(function (p, i) {
      var legs = '';
      for (var k = 0; k < state.legsToWin; k += 1) {
        legs += k < state.legsWon[p.id] ? '●' : '○';
      }
      var turn = state.phase === 'playing' && i === state.currentIdx;
      return '<div class="player' + (turn ? ' turn' : '') + '">' +
        '<div class="player-name">' + esc(p.name) + (p.type === 'bot' ? ' 🤖' : '') + '</div>' +
        '<div class="player-remaining">' +
          (state.startScore === 'cricket' ? ((state.points || {})[p.id] || 0) : state.remaining[p.id]) +
        '</div>' +
        (state.startScore === 'cricket'
          ? '<div class="player-legs">' + L.CRICKET_NUMBERS.map(function (n) {
              return (n === 25 ? 'B' : n) + L.markSymbol(((state.marks || {})[p.id] || {})[n] || 0);
            }).join(' ') + '</div>'
          : '') +
        '<div class="player-legs">' + legs + ' legs ' + state.legsWon[p.id] + '</div>' +
        '<div class="player-wins">🏆 match wins ' + (matchWins[p.name] || 0) + '</div>' +
        '</div>';
    }).join('') + railHtml();

    // pickers
    syncPicker('count-picker', 'data-count', state.players.length);
    syncPicker('score-picker', 'data-score', state.startScore);
    syncPicker('legs-picker', 'data-legs', state.legsToWin);

    // room
    el('room-code').hidden = !state.roomCode;
    el('room-code').textContent = state.roomCode || '';

  }
  function railHtml() {
    var names = '<div id="rail-names">' + state.players.map(function (p, i) {
      return '<label>' + (i + 1) + ' <input type="text" maxlength="24" data-rail-name="' + i +
        '" value="' + esc(p.name) + '" aria-label="Player ' + (i + 1) + ' name"></label>';
    }).join('') + '</div>';
    var tally = '<div id="rail-tally">Legs: ' + state.players.map(function (p) {
      return esc(p.name) + ' ' + state.legsWon[p.id]; }).join(' · ') +
      '<br>Match wins: ' + state.players.map(function (p) {
      return esc(p.name) + ' ' + (matchWins[p.name] || 0); }).join(' · ') + '</div>';
    var table = '';
    if (state.startScore === 'cricket') {
      table = '<table id="cricket-table"><tr><th></th>' + state.players.map(function (p) {
        return '<th>' + esc(p.name) + '</th>'; }).join('') + '</tr>' +
        L.CRICKET_NUMBERS.map(function (n) {
          return '<tr><td>' + (n === 25 ? 'Bull' : n) + '</td>' + state.players.map(function (p) {
            var m = ((state.marks || {})[p.id] || {})[n] || 0;
            return '<td>' + (m >= 3 ? '✕✕✕' : m === 2 ? '✕✕' : m === 1 ? '✕' : '·') + '</td>';
          }).join('') + '</tr>';
        }).join('') +
        '<tr><td>Points</td>' + state.players.map(function (p) {
          return '<td>' + (((state.points || {})[p.id]) || 0) + '</td>'; }).join('') + '</tr></table>';
      // Owes line ABOVE the table so it is visible without scrolling
      // the mobile scoreboard.
      table = '<div id="rail-owes">' + state.players.map(function (p) {
          var pts = ((state.points || {})[p.id]) || 0;
          var best = Math.max.apply(null, state.players.map(function (q) { return ((state.points || {})[q.id]) || 0; }));
          return esc(p.name) + (best > pts ? ' owes ' + (best - pts) : ' leads/tied');
        }).join(' · ') + '</div>' + table;
    }
    return names + tally + table;
  }
  function syncPicker(id, attr, value) {
    var buttons = el(id).querySelectorAll('button');
    buttons.forEach(function (b) {
      b.className = String(b.getAttribute(attr)) === String(value) ? 'gold' : 'out';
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
  function applyState(next) {
    var wasOver = state.phase === 'matchOver';
    state = next;
    // Human turn: restore the human's own last aim (bot aim is
    // separate). No forced T20 reset — tap elsewhere and it stays.
    var curNow = L.currentPlayer(state);
    if (state.phase === 'playing' && curNow && curNow.type === 'human' &&
        curNow.id !== lastTurnPlayerId && state.turnDarts.length === 0) {
      aim = { x: humanAim.x, y: humanAim.y };
    }
    if (curNow) lastTurnPlayerId = curNow.id;
    if (!wasOver && state.phase === 'matchOver' && !isEphemeral) {
      var mw = state.players.filter(function (q) { return q.id === state.matchWinnerId; })[0];
      if (mw) { matchWins[mw.name] = (matchWins[mw.name] || 0) + 1;
        try { window.localStorage.setItem('darts-match-wins', JSON.stringify(matchWins)); } catch (e) {} }
    }
    if (!wasOver && state.phase === 'matchOver' && !isEphemeral && !isProd) {
      var winner = state.players.filter(function (q) { return q.id === state.matchWinnerId; })[0];
      // Winner reward lands only on the winner's own device.
      var eligible = !!winner && winner.type === 'human' &&
        (role === null || winner.id === myPlayerId);
      var r = Cr.awardWin(wallet, { eligible: eligible });
      lastAward = r.awarded;
      if (r.awarded) { wallet = r.wallet; saveWallet(); }
    }
    save();
    render();
    maybeBot();
    if (role === 'host') broadcastRoom();
  }
  function update(next) { applyState(next); }

  // ---------- bots ----------
  var botTimer = 0;
  function maybeBot() {
    window.clearTimeout(botTimer);
    if (role === 'guest' || state.phase !== 'playing') return; // host runs bots
    var cur = L.currentPlayer(state);
    if (!cur || cur.type !== 'bot') return;
    botTimer = window.setTimeout(function () {
      if (state.phase !== 'playing' || L.currentPlayer(state).type !== 'bot') return;
      aim = L.botAim(state, Math.random); // may cover T19; crosshair shows it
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
    setAim({ x: x, y: y });
  }
  var pullStart = null; // {x,y,t} CSS px in the pouch zone
  var pullRaf = 0;
  function pullLoop() {
    if (!pull) return;
    drawBoard();
    pullRaf = window.requestAnimationFrame(pullLoop);
  }
  // Board press aims. Touch crosshair floats 72 CSS px above the
  // fingertip so the target is never covered; mouse aims exact.
  // Mouse/pen: a deliberate drag DOWN from the press point is the
  // slingshot pull itself (aim locks at the press point, release
  // throws) — that is the natural gesture, and before this it just
  // dragged the crosshair to the bottom edge, so the next pouch
  // throw hit the 3 / missed below it, every dart. Touch keeps
  // drag-aim in every direction (finger offset) + pouch throw.
  // Click directly on a low target to aim there with the mouse.
  var aiming = false;
  var lastHover = null, hoverSettle = 0;
  function restoreAimBeforeTravel() {} // hover travel guard below prevents re-aim; kept as pouch hook
  var aimDrag = null; // {startX,startY,aimX,aimY,mouse,locked,pulling}
  var BOARD_PULL_PX = 24; // downward drag that becomes a pull
  function aimEvent(e) {
    var pt = canvasPoint(e);
    if (e.pointerType !== 'mouse') {
      var rect = canvas.getBoundingClientRect();
      pt.y -= 36 * SIZE / Math.max(1, rect.width); // small finger offset: low targets reachable
    }
    aimFromPoint(pt);
    drawBoard();
  }
  function startPull(x, y) {
    ensureAudio();
    pullStart = { x: x, y: y, t: performance.now() };
    pull = { dx: 0, dy: 0, cssDy: 0, power: 0, samples: [{ y: y, t: pullStart.t }] };
    pullLoop();
  }
  function updatePull(e) {
    if (!pullStart || !pull) return;
    var rect = canvas.getBoundingClientRect();
    var scale = SIZE / Math.max(1, rect.width); // CSS -> canvas px for bands
    var cssDx = e.clientX - pullStart.x;
    var cssDy = e.clientY - pullStart.y; // +down = sling pull
    pull.dx = cssDx * scale;
    pull.dy = cssDy * scale;
    pull.cssDy = cssDy; pull.cssDx = cssDx;
    pull.samples.push({ y: e.clientY, t: performance.now() });
    if (pull.samples.length > 24) pull.samples.shift();
    // Slingshot only: pull DOWN charges, release throws. Up = no power.
    pull.power = cssDy > 0 ? L.pullPower(cssDy, L.SLING.maxDragPx) : 0;
    drawBoard();
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (!canThrow()) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    aiming = true;
    aimEvent(e);
    aimDrag = {
      startX: e.clientX, startY: e.clientY, aimX: aim.x, aimY: aim.y,
      mouse: e.pointerType === 'mouse' || e.pointerType === 'pen',
      locked: false, pulling: false,
    };
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!canThrow()) return;
    if (!aiming) { // desktop: crosshair follows the mouse — aim anywhere, no click needed
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
        var now = performance.now();
        var dy = lastHover ? e.clientY - lastHover.y : 0;
        var dxh = lastHover ? e.clientX - lastHover.x : 0;
        var dt = lastHover ? Math.max(1, now - lastHover.t) : 999;
        lastHover = { x: e.clientX, y: e.clientY, t: now };
        window.clearTimeout(hoverSettle);
        var evt = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
        // Fast downward travel (board -> pouch) must not drag aim to the 3;
        // deliberate aiming is slower, and stopping settles aim at the point.
        var pt0 = canvasPoint(e);
        var dist = Math.hypot(dxh, dy); // big jump = travel, not aiming; dwell settles
        if (dist > 70 || (dy > 30 && dy / dt > 1.4) || (pt0.y > SIZE * 0.9 && dy > 25)) { // bottom strip: travel-through never aims at 3; dwell settles
          hoverSettle = window.setTimeout(function () { if (!aiming && !pull) aimEvent(evt); }, 160);
        } else aimEvent(e);
      }
      return;
    }
    // Drag only — never hover. Hover-aim meant travelling from the board
    // down to the pouch re-aimed all the way to the bottom edge, so
    // every mouse throw hit the bottom (or missed below it).
    if (!aimDrag || aimDrag.locked) { aimEvent(e); return; }
    if (aimDrag.pulling) { updatePull(e); return; }
    var dx = e.clientX - aimDrag.startX;
    var dy = e.clientY - aimDrag.startY;
    if (aimDrag.mouse && dy > BOARD_PULL_PX && dy > Math.abs(dx)) {
      setAim({ x: aimDrag.aimX, y: aimDrag.aimY }); // target = press point
      aimDrag.pulling = true;
      startPull(aimDrag.startX, aimDrag.startY);
      updatePull(e);
    } else if (!aimDrag.mouse || (Math.hypot(dx, dy) > 18 && dy <= Math.abs(dx))) { // touch drag = aim anywhere
      aimDrag.locked = true; // first real move was up/side/diagonal: aim-drag
      aimEvent(e);
    } else if (Math.hypot(dx, dy) <= 18) {
      aimEvent(e); // small fine-aim adjust
    }
    // else: downward 18-44px, undecided — hold the crosshair still
    // instead of sliding it toward the bottom while a pull starts.
  });
  canvas.addEventListener('pointerup', function (e) {
    if (aimDrag && aimDrag.pulling) releasePull(e);
    aiming = false;
    aimDrag = null;
  });
  canvas.addEventListener('pointercancel', function () {
    if (aimDrag && aimDrag.pulling) {
      pullStart = null;
      pull = null;
      window.cancelAnimationFrame(pullRaf);
      drawBoard();
    }
    aiming = false;
    aimDrag = null;
  });
  // Pouch zone below the board: dart sits at the TOP, pull DOWN
  // like a slingshot, release throws. No swipe-up throw.
  // Full power is L.SLING.maxDragPx (70 CSS px, sweet 28-60px).
  var pouch = el('pouch');
  pouch.addEventListener('pointerdown', function (e) {
    if (!canThrow()) return;
    e.preventDefault();
    try { pouch.setPointerCapture(e.pointerId); } catch (err) {}
    restoreAimBeforeTravel();
    startPull(e.clientX, e.clientY);
  });
  pouch.addEventListener('pointermove', updatePull);
  // Desktop keyboard: arrows aim, hold Space to charge, release to throw, Esc cancels.
  var spaceHeldAt = 0;
  document.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || !matchChosen || !canThrow()) return;
    var step = e.shiftKey ? 0.005 : 0.02;
    if (e.key === 'ArrowLeft') { aim.x = Math.max(-1.15, aim.x - step); }
    else if (e.key === 'ArrowRight') { aim.x = Math.min(1.15, aim.x + step); }
    else if (e.key === 'ArrowUp') { aim.y = Math.min(1.15, aim.y + step); }
    else if (e.key === 'ArrowDown') { aim.y = Math.max(-1.15, aim.y - step); }
    else if (e.key === ' ' && !e.repeat && !pull) {
      spaceHeldAt = performance.now();
      pullStart = { x: px(aim.x), y: py(aim.y), t: performance.now() };
      pull = { dx: 0, dy: 0, cssDy: 0, power: 0 };
      (function charge() {
        if (!pull || !spaceHeldAt) return;
        pull.power = Math.min(1, (performance.now() - spaceHeldAt) / 1100);
        pull.dy = pull.power * 180;
        pull.cssDy = pull.power * L.SLING.maxDragPx;
        drawBoard();
        window.requestAnimationFrame(charge);
      })();
    } else if (e.key === 'Escape' && pull) {
      pullStart = null; pull = null; spaceHeldAt = 0; drawBoard(); return;
    } else return;
    e.preventDefault();
    drawBoard();
  });
  document.addEventListener('keyup', function (e) {
    if (e.key === ' ' && spaceHeldAt) { spaceHeldAt = 0; releasePull(); }
  });
  function releasePull(e) {
    if (!pullStart) return;
    // Use the release event's own coordinates: a fast pull can
    // travel well past the last pointermove before pointerup.
    if (pull && pull.samples && e && typeof e.clientY === 'number') {
      var rect = canvas.getBoundingClientRect();
      var scale = SIZE / Math.max(1, rect.width);
      pull.cssDy = e.clientY - pullStart.y; pull.cssDx = e.clientX - pullStart.x;
      pull.dx = (e.clientX - pullStart.x) * scale;
      pull.dy = pull.cssDy * scale;
    }
    var endY = pullStart.y + (pull ? pull.cssDy : 0);
    pullStart = null;
    window.cancelAnimationFrame(pullRaf);
    var p = pull;
    pull = null;
    if (!p || !canThrow()) { drawBoard(); return; }
    // Power = pull-down distance at release. Swipe up / tap = cancel.
    var power = p.samples ? L.pullPower(Math.max(0, p.cssDy), L.SLING.maxDragPx) : p.power;
    if (power < L.SLING.minPower) { drawBoard(); return; } // tap/slow = cancel
    // Pull trajectory steers: pull left -> dart right, pull right -> dart left.
    // Angle matters: sideways pull relative to a straight-down pull.
    var cssDx = p.cssDx || 0;
    var steer = Math.max(-0.4, Math.min(0.4, -cssDx / 110));
    var wo = wobbleOffset(performance.now());
    var roughAim = { x: aim.x + wo.x, y: aim.y + wo.y }; // tap = rough target; release timing in wobble decides
    var dart = L.slingLanding(roughAim, power, steer, Math.random, L.assistScale(assist) * L.WOBBLE_RESIDUAL);
    if (!guidedDone) {
      guidedDone = true;
      try { window.localStorage.setItem('darts-guided-done', '1'); } catch (e) {}
    }
    var fromX = px(aim.x) + p.dx;
    var fromY = Math.min(SIZE - 14, py(aim.y) + Math.max(0, p.dy));
    flyTo(dart.x, dart.y, fromX, fromY, function () {
      if (dart.score === 0) { // fall off board
        var fallStart = performance.now();
        (function fall(now) { var ft = Math.min(1, (now - fallStart) / 450);
          flying = { x: px(dart.x), y: py(dart.y) + ft * ft * 260, scale: 0.9, angle: -18 + ft * 60 }; drawBoard();
          if (ft < 1) window.requestAnimationFrame(fall); else { flying = null; finishThrow(); } })(fallStart);
        return;
      }
      finishThrow();
    }, e && typeof e.clientX === 'number' ? { x: e.clientX, y: e.clientY } : null);
    function finishThrow() {
      if (role === 'guest') {
        // Coordinates only — the host recomputes the score and
        // broadcasts the result back to every phone.
        if (roomNet && roomTopics) {
          roomNet.publish(roomTopics.action,
            { token: myToken, type: 'throw', x: dart.x, y: dart.y });
          pendingThrow = true;
          render();
        }
      } else {
        update(L.throwDart(state, dart.x, dart.y));
      }
    }
  }
  pouch.addEventListener('pointerup', releasePull);
  // Yellow throw area: press anywhere around the board (not on the
  // board/pouch themselves, which have their own handlers), pull
  // down/back, release to throw.
  var throwZone = el('throw-zone');
  if (throwZone) {
    throwZone.addEventListener('pointerdown', function (e) {
      if (!canThrow() || pull) return;
      if (e.target === canvas || e.target === pouch || e.target.closest('#pouch') ||
          e.target.closest('button')) return;
      e.preventDefault();
      try { throwZone.setPointerCapture(e.pointerId); } catch (err) {}
      restoreAimBeforeTravel();
      startPull(e.clientX, e.clientY);
    });
    throwZone.addEventListener('pointermove', function (e) { if (pull && pullStart) updatePull(e); });
    throwZone.addEventListener('pointerup', function (e) {
      if (pull && e.target !== canvas && !e.target.closest('#pouch')) releasePull(e);
    });
  }
  pouch.addEventListener('pointercancel', function () {
    pullStart = null;
    pull = null;
    window.cancelAnimationFrame(pullRaf);
    drawBoard();
  });
  canvas.addEventListener('pointerleave', function () { window.clearTimeout(hoverSettle); });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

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
    if (role !== null) return; // roster is set in the room lobby
    var n = Number(e.target.getAttribute && e.target.getAttribute('data-count'));
    if (!n || n === state.players.length) return;
    readSetupNames();
    var list = state.players.slice(0, n);
    while (list.length < n) list.push({ name: 'Bot ' + (list.length + 1), type: 'bot' });
    update(L.setPlayers(state, list));
    renderSetup();
  });
  el('players').addEventListener('change', function (e) {
    var i = e.target.getAttribute && e.target.getAttribute('data-rail-name');
    if (i === null || i === undefined) return;
    var p = state.players[Number(i)];
    if (p && e.target.value.trim()) { p.name = e.target.value.trim().slice(0, 24); save(); render(); renderSetup(); }
  });
  el('setup-rows').addEventListener('click', function (e) {
    if (role !== null) return;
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
    if (role !== null) return; // pick 301/501 before creating the room
    var raw = e.target.getAttribute && e.target.getAttribute('data-score');
    var n = raw === 'cricket' ? 'cricket' : Number(raw);
    if (n) update(L.setStartScore(state, n));
  });
  el('legs-picker').addEventListener('click', function (e) {
    if (role !== null) return;
    var n = Number(e.target.getAttribute && e.target.getAttribute('data-legs'));
    if (n) update(L.setLegsToWin(state, n));
  });
  el('start-match').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Use Start room match in the Room section.'); return; }
    if (!tryCharge()) return;
    readSetupNames();
    setAim(L.pointFor(20, 3));
    showMatch(false);
    update(L.startMatch(state));
    el('game').scrollIntoView({ behavior: 'smooth' });
  });
  el('next-leg').addEventListener('click', function () {
    if (role === 'guest') return; // host advances the match
    setAim(L.pointFor(20, 3));
    update(L.nextLeg(state));
  });
  el('rematch').addEventListener('click', function () {
    if (role === 'guest') return; // host starts the rematch; guest charges on start
    if (role === 'host' && !netReady) { setRoomStatus('Not connected — rematch not started, not charged.'); return; }
    if (!tryCharge()) return;
    setAim(L.pointFor(20, 3));
    update(L.startMatch(state));
  });
  el('new-game').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Leave the room first to reset the local game.'); return; }
    window.clearTimeout(botTimer);
    readSetupNames();
    hideMatch(); // back to matchmaking
    update(L.setPlayers(state, state.players));
    renderSetup();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // ---------- room: live host/guest sync (port of the app protocol) ----------
  function setRoomStatus(text) {
    roomStatus = text;
    var n = el('room-status');
    if (n) n.textContent = text;
  }
  function syncLobby() {
    lobby = R.lobbyFromRoster(roster, state.startScore, state.legsToWin, roomStarted);
  }
  function broadcastRoom() {
    if (role !== 'host' || !roomNet || !roomTopics) return;
    if (roomStarted) {
      roomNet.publish(roomTopics.public,
        { kind: 'game', state: R.toWireState(state) }, { retain: true });
    } else if (lobby) {
      roomNet.publish(roomTopics.public,
        { kind: 'lobby', lobby: lobby }, { retain: true });
    }
  }
  // Try each public broker in order, like the app. onFail fires only
  // when none connect — the room then honestly stays unstarted.
  function connectRoom(onReady, startIndex, onFail) {
    var i = startIndex || 0;
    function attempt() {
      if (i >= Net.BROKERS.length) {
        netReady = false;
        if (onFail) { onFail(); return; }
        setRoomStatus('Could not connect to the sync server — check internet, leave the room and try again. Nothing was charged.');
        render();
        return;
      }
      var net = Net.createNet({
        url: Net.BROKERS[i], connectTimeoutMs: 6000, maxReconnect: 1,
        onStatus: function (st) {
          if (roomNet !== net) return;
          if (st === 'closed' && role !== null) {
            netReady = false;
            setRoomStatus('Connection lost — scores stop syncing until you rejoin. The host phone keeps the game.');
          }
        },
      });
      i += 1;
      var brokerIndex = i - 1;
      net.connect().then(function () {
        if (role === null) { try { net.close(); } catch (e) {} return; }
        roomNet = net;
        netReady = true;
        onReady(net, brokerIndex);
      }, function () {
        try { net.close(); } catch (e) {}
        attempt();
      });
    }
    attempt();
  }
  function createRoom() {
    if (role !== null || isEphemeral) return;
    readSetupNames();
    var code = L.genRoomCode(Math.random);
    role = 'host';
    myPlayerId = 'p1';
    myToken = null;
    roomStarted = false;
    roster = [{ id: 'p1', name: state.players[0].name || 'You', type: 'human', token: null }];
    state.roomCode = code;
    roomTopics = Net.topicsFor(code);
    syncLobby();
    setRoomStatus('Connecting…');
    render();
    connectRoom(function (net) {
      net.subscribe(roomTopics.join, function (msg) {
        var r = R.hostJoin(roster, msg, roomStarted);
        if (!r.reply) return;
        roster = r.roster;
        net.publish(roomTopics.hand(msg.token), r.reply, { retain: true });
        if (r.changed) syncLobby();
        broadcastRoom(); // EMQX retain is unreliable: re-publish on every join
        if (r.changed) {
          setRoomStatus(roster.length + ' in the room — Start room match when ready.');
        }
        render();
      });
      net.subscribe(roomTopics.action, function (msg) {
        var t = R.validateThrow(roster, state, msg);
        if (t) update(L.throwDart(state, t.x, t.y)); // host recomputes + broadcasts
      });
      setRoomStatus('Room live — friend scans the QR or opens the link to join. Scores sync on every phone.');
      broadcastRoom();
      render();
    });
  }
  function joinRoom(code) {
    if (role !== null || isEphemeral) return;
    role = 'guest';
    myPlayerId = null;
    // Persistent per-room token: leave/rejoin (or reload + QR again)
    // reclaims the same seat instead of duplicating/full-ing the room.
    try {
      myToken = window.localStorage.getItem('darts-token-' + code) || Net.randomToken();
      window.localStorage.setItem('darts-token-' + code, myToken);
    } catch (e) { myToken = Net.randomToken(); }
    lobby = null;
    roomStarted = false;
    prevGuestPhase = null;
    pendingThrow = false;
    state.roomCode = code;
    roomTopics = Net.topicsFor(code);
    hideMatch(); // lobby first: room + status visible, board on start
    el('room').hidden = false;
    setRoomStatus('Joining room ' + code + ' — waiting for the host…');
    render();
    // Host may be on a fallback broker (first broker blocked on their
    // network). If no host answers here, rotate to the next broker
    // instead of failing — host/guest must land on the same broker.
    function attemptBroker(brokerIndex) {
      if (role !== 'guest') return;
      connectRoom(function (net) {
        net.subscribe(roomTopics.public, function (msg) {
          if (!msg) return;
          if (msg.kind === 'lobby' && msg.lobby) {
            lobby = msg.lobby;
            if (myPlayerId) {
              setRoomStatus('Joined room ' + code + ' — waiting for the host to start.');
            }
            render();
          } else if (msg.kind === 'game' && msg.state) {
            var next = R.fromWireState(msg.state, code);
            if (!next) return;
            var matchStarting = next.phase === 'playing' &&
              (prevGuestPhase === null || prevGuestPhase === 'lobby' ||
               prevGuestPhase === 'matchOver');
            prevGuestPhase = next.phase;
            roomStarted = true;
            pendingThrow = false;
            if (matchStarting && myPlayerId && !isProd && wallet.age === 'adult') {
              var r = Cr.chargeForGame(wallet, { synced: true });
              if (r.ok) { wallet = r.wallet; lastAward = false; saveWallet(); }
              else {
                creditsNote = 'Match started — top up credits for the next one (mock store, $0 charged).';
              }
            } else if (!myPlayerId) {
              setRoomStatus('That match already started — you are watching. Join before the host starts to play.');
            }
            showMatch(false); // host started: board appears
            applyState(next);
          }
        });
        net.subscribe(roomTopics.hand(myToken), function (msg) {
          if (!msg) return;
          if (msg.kind === 'you') {
            myPlayerId = msg.playerId;
            window.clearInterval(joinTimer);
            if (!roomStarted) {
              setRoomStatus('Joined room ' + code + ' — waiting for the host to start.');
            }
            render();
          } else if (msg.kind === 'full') {
            window.clearInterval(joinTimer);
            setRoomStatus('Room full or the match already started — ask the host for a new room, or leave and play local.');
            render();
          }
        });
        var myName = (state.players[0] && state.players[0].name) || 'Guest';
        var sendJoin = function () {
          net.publish(roomTopics.join, { token: myToken, name: myName });
        };
        sendJoin();
        var tries = 0;
        window.clearInterval(joinTimer);
        joinTimer = window.setInterval(function () {
          tries += 1;
          if (myPlayerId || role !== 'guest') { window.clearInterval(joinTimer); return; }
          if (tries > 4) { // ~12s with no host on this broker
            window.clearInterval(joinTimer);
            if (brokerIndex + 1 < Net.BROKERS.length) {
              setRoomStatus('No host yet — trying another sync server…');
              render();
              try { net.close(); } catch (e) {}
              if (roomNet === net) { roomNet = null; netReady = false; }
              attemptBroker(brokerIndex + 1);
            } else {
              setRoomStatus('No host answered for room ' + code + '. Check the code and that the host still has the room open, then leave and try again.');
              render();
            }
            return;
          }
          sendJoin();
        }, 3000);
      }, brokerIndex, function () {
        // This broker unreachable: try the next, else honest failure.
        if (brokerIndex + 1 < Net.BROKERS.length) attemptBroker(brokerIndex + 1);
        else {
          setRoomStatus('Could not connect to the sync server — check internet, leave the room and try again. Nothing was charged.');
          render();
        }
      });
    }
    attemptBroker(0);
  }
  function leaveRoom() {
    window.clearInterval(joinTimer);
    window.clearTimeout(botTimer);
    if (role === 'host' && roomNet && roomTopics) {
      roomNet.publish(roomTopics.public, null, { retain: true });
    }
    if (roomNet) { try { roomNet.close(); } catch (e) {} }
    role = null; roomNet = null; roomTopics = null; netReady = false;
    roster = []; lobby = null; roomStarted = false;
    myToken = null; myPlayerId = null; pendingThrow = false; prevGuestPhase = null;
    state = L.setPlayers(state, state.players); // back to local setup
    hideMatch(); // back to matchmaking
    state.roomCode = null;
    setRoomStatus('Left the room. Local games cost ' + Cr.GAME_COST + ' credits; winner plays free.');
    save();
    renderSetup();
    render();
  }
  function renderRoom() {
    var inRoom = role !== null;
    el('room-code').hidden = !inRoom;
    el('room-code').textContent = inRoom ? state.roomCode : '';
    el('create-room').hidden = inRoom;
    el('join-row').hidden = inRoom;
    el('leave-room').hidden = !inRoom;
    var players = inRoom
      ? (roomStarted ? state.players : (lobby ? lobby.players : []))
      : [];
    el('room-players').innerHTML = players.map(function (pl) {
      return '<div class="ledger-row"><span>' + esc(pl.name) +
        (pl.type === 'bot' ? ' 🤖' : '') +
        (pl.id === myPlayerId ? ' (you)' : '') + '</span><b>' +
        (roomStarted ? state.remaining[pl.id] : 'ready') + '</b></div>';
    }).join('');
    var canStart = role === 'host' && !roomStarted;
    el('add-bot-room').hidden = !canStart;
    el('add-bot-room').disabled = roster.length >= R.MAX_PLAYERS;
    el('start-room').hidden = !canStart;
    el('start-room').disabled = roster.length < 2 || !netReady;
    el('start-room').textContent = 'Start room match' +
      (wallet.age === 'adult'
        ? (wallet.freeGames > 0 ? ' · FREE game' : ' · ' + Cr.GAME_COST + ' credits')
        : '');
    if (roomStatus) el('room-status').textContent = roomStatus;
    showRoomQr();
  }
  el('create-room').addEventListener('click', function () { createRoom(); });
  function submitJoinCode() {
    var code = L.normalizeRoomCode(el('join-code').value);
    if (!code) {
      el('room').hidden = false;
      setRoomStatus('Enter the 4-letter code from the host phone.');
      return;
    }
    joinRoom(code);
  }
  el('join-room').addEventListener('click', function () { submitJoinCode(); });
  el('join-code').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); submitJoinCode(); }
  });
  el('leave-room').addEventListener('click', function () { leaveRoom(); });
  el('add-bot-room').addEventListener('click', function () {
    if (role !== 'host' || roomStarted || roster.length >= R.MAX_PLAYERS) return;
    var used = {};
    roster.forEach(function (pl) { used[pl.id] = true; });
    var n = roster.length + 1;
    while (used['p' + n]) n += 1;
    var bots = roster.filter(function (pl) { return pl.type === 'bot'; }).length;
    roster = roster.concat([{ id: 'p' + n, name: 'Bot ' + (bots + 1), type: 'bot', token: null }]);
    syncLobby();
    broadcastRoom();
    render();
  });
  el('start-room').addEventListener('click', function () {
    if (role !== 'host' || roomStarted || roster.length < 2) return;
    if (!netReady) {
      setRoomStatus('Not connected yet — the match is not started and not charged.');
      return;
    }
    if (!tryCharge()) return;
    // Keep roster seat ids: guests know themselves by playerId.
    var remaining = {}, legsWon = {};
    roster.forEach(function (pl) {
      remaining[pl.id] = state.startScore === 'cricket' ? 0 : state.startScore;
      legsWon[pl.id] = 0;
    });
    state = L.startMatch({
      roomCode: state.roomCode,
      players: roster.map(function (pl) {
        return { id: pl.id, name: pl.name, type: pl.type };
      }),
      startScore: state.startScore, legsToWin: state.legsToWin,
      phase: 'setup', legNumber: 1, legStarterIdx: 0, currentIdx: 0,
      remaining: remaining, legsWon: legsWon, turnDarts: [],
      turnStartRemaining: state.startScore === 'cricket' ? 0 : state.startScore, lastTurn: null,
      legWinnerId: null, matchWinnerId: null, pot: null, ledger: [], topUps: {},
    });
    roomStarted = true;
    syncLobby();
    setAim(L.pointFor(20, 3));
    showMatch(false);
    setRoomStatus('Match live — every phone sees the same board.');
    applyState(state); // renders + broadcasts to guests
    el('game').scrollIntoView({ behavior: 'smooth' });
  });

  // ---------- QR: show expo-qr.png when it exists, else placeholder ----------
  var qr = el('expo-qr');
  function qrLoaded() {
    if (qr.naturalWidth > 0) {
      qr.hidden = false;
      el('qr-placeholder').hidden = true;
    }
  }
  qr.addEventListener('load', function () { qrLoaded(); });
  if (qr.complete) qrLoaded();

  // ---------- credits wiring: age gate, mock store, wheel ----------
  function declare(adult) {
    wallet = Cr.declareAge(wallet, adult);
    creditsNote = adult ? 'Welcome — 200 free credits added. A match costs 25.' : '';
    saveWallet();
    renderCredits();
  }
  el('age-adult').addEventListener('click', function () { declare(true); });
  el('age-minor').addEventListener('click', function () { declare(false); });
  el('age-redeclare').addEventListener('click', function () { declare(true); });
  el('store-packs').innerHTML = Cr.PACKS.map(function (pk) {
    return '<button type="button" class="pack" data-pack="' + pk.id + '"><b>' + esc(pk.label) +
      '</b><span>' + esc(pk.note) + '</span><span class="price">$' + pk.priceUsd.toFixed(2) +
      ' · Mock buy</span></button>';
  }).join('');
  el('store-packs').addEventListener('click', function (e) {
    var id = e.target.getAttribute && e.target.getAttribute('data-pack');
    if (!id && e.target.parentElement) id = e.target.parentElement.getAttribute('data-pack');
    if (!id) return;
    var r = Cr.mockPurchase(wallet, id);
    if (r.ok) {
      wallet = r.wallet;
      creditsNote = '✅ ' + r.pack.label + ' added (mock — $0 charged).';
      saveWallet();
      renderCredits();
    }
  });
  el('credits-terms').innerHTML = Cr.TERMS_LINES.map(function (t) {
    return '<p class="note" style="text-align:left">• ' + esc(t) + '</p>';
  }).join('');
  el('wheel').innerHTML = Cr.WHEEL_SEGMENTS.map(function (seg) {
    return '<div class="segment">' + seg + '</div>';
  }).join('');
  var spinning = false;
  el('spin-wheel').addEventListener('click', function () {
    if (spinning || wallet.wheelSpins < 1) return;
    spinning = true;
    el('wheel-result').textContent = '';
    var segs = el('wheel').querySelectorAll('.segment');
    var steps = 0;
    var timer = window.setInterval(function () {
      steps += 1;
      segs.forEach(function (sg, i) { sg.className = 'segment' + (i === steps % segs.length ? ' on' : ''); });
      if (steps >= 18) {
        window.clearInterval(timer);
        spinning = false;
        var r = Cr.spinWheel(wallet, Math.random);
        if (r.ok) {
          wallet = r.wallet;
          saveWallet();
          segs.forEach(function (sg, i) { sg.className = 'segment' + (i === r.segmentIndex ? ' on' : ''); });
          el('wheel-result').textContent = r.prize > 0
            ? '🎉 +' + r.prize + ' credits!'
            : 'No prize this time — the free game is still yours.';
          renderCredits();
          // renderCredits may hide the panel when spins run out; keep result visible
          el('winner-panel').hidden = state.phase !== 'matchOver';
          el('spin-wheel').hidden = wallet.wheelSpins < 1;
        }
      }
    }, 90);
  });

  // Tutorial card lives behind the ? button; guided hint teaches in-game.
  el('help-btn').addEventListener('click', function () { el('tutorial').hidden = false; });
  el('home-btn').addEventListener('click', function () {
    if (role !== null) leaveRoom(); else hideMatch();
  });
  el('wallet-btn').addEventListener('click', function () {
    if (role !== null) return; // in a room the board must stay up; store is behind Home/Leave
    hideMatch();
    el('credits').scrollIntoView({ behavior: 'smooth' });
  });
  el('assist-row').addEventListener('click', function (e) {
    var a = e.target.getAttribute && e.target.getAttribute('data-assist');
    if (!a) return;
    assist = a;
    try { window.localStorage.setItem('darts-assist', a); } catch (err) {}
    syncAssist();
    drawBoard();
  });
  function syncAssist() {
    el('assist-row').querySelectorAll('button[data-assist]').forEach(function (b) {
      b.className = b.getAttribute('data-assist') === assist ? 'gold' : 'out';
    });
  }
  syncAssist();
  function syncSound() {
    var b = el('sound-btn'); if (!b) return;
    b.textContent = soundOn ? '🔊 Sound on' : '🔇 Sound off';
    b.className = soundOn ? 'gold' : 'out';
    b.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
  }
  el('sound-btn').addEventListener('click', function () {
    soundOn = !soundOn;
    try { window.localStorage.setItem('darts-sound', soundOn ? 'on' : 'off'); } catch (err) {}
    if (soundOn) { ensureAudio(); playThock(true); }
    syncSound();
  });
  syncSound();
  el('tutorial-ok').addEventListener('click', function () {
    el('tutorial').hidden = true;
    try { window.localStorage.setItem('darts-tutorial-seen', '1'); } catch (e) {}
  });
  function showRoomQr() {
    var qr = el('room-qr');
    var share = el('share-room');
    var copy = el('copy-room');
    if (role !== 'host' || !state.roomCode) { qr.hidden = true; share.hidden = true; if (copy) copy.hidden = true; return; }
    var link = window.location.origin + window.location.pathname + '?join=' + state.roomCode;
    if (!window.QR) { qr.hidden = true; } else { qr.src = window.QR.qrBmpDataUri(link); qr.hidden = false; } // local QR, link never leaves device
    share.hidden = false;
    var msg = 'Play darts with me: ' + link;
    share.onclick = function () {
      if (navigator.share) navigator.share({ title: 'Darts room ' + state.roomCode, text: msg, url: link });
      else window.location.href = 'sms:?&body=' + encodeURIComponent(msg);
    };
    if (copy) {
      copy.hidden = false;
      copy.onclick = function () {
        if (navigator.clipboard) navigator.clipboard.writeText(msg);
        copy.textContent = 'Copied!';
        setRoomStatus('Link copied — text it to your friend.');
      };
    }
  }
  var renderOrig = render;
  render = function () { renderOrig(); renderRoom(); renderCredits();
    if (window.renderBalance) window.renderBalance(el('balance'), state.players,
      !isProd && state.phase === 'matchOver' ? state.matchWinnerId : null); }; // settle tab hidden in production
  if (window.startPresence && !isEphemeral) window.startPresence(el('presence'), 'darts',
    function () { return { name: (state.players[0] && state.players[0].name) || 'Player',
      room: role !== null ? state.roomCode : null,
      status: role !== null ? 'in a room' : 'in lobby' }; },
    function (code) { el('join-code').value = code; joinRoom(code); }, window.DartsNet);

  // matchmaking-first buttons
  el('mm-bot').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Leave the room first to play the bot.'); el('room').scrollIntoView({ behavior: 'smooth' }); return; }
    if (!tryCharge()) return;
    state = L.setPlayers(state, [
      { name: (state.players[0] && state.players[0].name) || 'You', type: 'human' },
      { name: 'Bot', type: 'bot' },
    ]);
    state = L.setStartScore(state, 501);
    setAim(L.pointFor(20, 3));
    showMatch(true);
    update(L.startMatch(state));
    renderSetup();
  });
  function quickLocal(score, count, types) {
    if (role !== null) { setRoomStatus('Leave the room first for a local game.'); return; }
    if (!tryCharge()) return;
    var prev = state.players;
    state = L.setPlayers(state, Array.from({ length: count }, function (_, i) {
      var pn = prev[i] && prev[i].name; if (pn === 'You' || pn === 'Bot') pn = null;
      return { name: pn || ['You', 'Player 2', 'Player 3'][i], type: types[i] || 'human' };
    }));
    state = L.setStartScore(state, score);
    setAim(L.pointFor(20, 3)); showMatch(true); update(L.startMatch(state)); renderSetup();
  }
  el('mm-301').addEventListener('click', function () { quickLocal(301, 2, ['human', 'bot']); });
  el('mm-cricket2').addEventListener('click', function () { quickLocal('cricket', 2, ['human', 'human']); });
  el('mm-cricket3').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Leave the room first for local Cricket.'); return; }
    if (!tryCharge()) return;
    var prev = state.players;
    state = L.setPlayers(state, [0, 1, 2].map(function (i) {
      var pn2 = prev[i] && prev[i].name; if (pn2 === 'You' || pn2 === 'Bot') pn2 = null;
      return { name: pn2 || ['You', 'Player 2', 'Player 3'][i], type: 'human' };
    }));
    state = L.setStartScore(state, 'cricket');
    setAim(L.pointFor(20, 3));
    showMatch(true);
    update(L.startMatch(state));
    renderSetup();
  });
  el('mm-cricket-room').addEventListener('click', function () {
    el('room').hidden = false;
    state = L.setStartScore(state, 'cricket');
    createRoom();
    el('room').scrollIntoView({ behavior: 'smooth' });
  });
  el('mm-create').addEventListener('click', function () {
    el('room').hidden = false;
    createRoom();
    el('room').scrollIntoView({ behavior: 'smooth' });
  });
  el('mm-join').addEventListener('click', function () {
    el('room').hidden = false;
    el('room').scrollIntoView({ behavior: 'smooth' });
    var jc = el('join-code'); if (jc) jc.focus();
  });
  if (matchChosen) showMatch(false); else hideMatch();
  renderSetup();
  render();
  maybeBot();
  (function wobbleLoop() { if (state.phase === 'playing' && !pull && !flying) drawBoard(); window.requestAnimationFrame(wobbleLoop); })();
  // QR/link join: ?join=CODE really joins the live room (host must
  // still have it open — status says so honestly until assigned).
  var roomParam = /[?&](?:room|join)=([A-Za-z]{4})/.exec(window.location.search);
  if (roomParam && !isEphemeral) {
    el('room').hidden = false;
    el('join-code').value = roomParam[1].toUpperCase();
    joinRoom(roomParam[1].toUpperCase());
    el('room').scrollIntoView();
  }
})();
