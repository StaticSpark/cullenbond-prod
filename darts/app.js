// Darts web: canvas board, slingshot pull-back throw, bots.
// All rules live in logic.js (window.DartsLogic); this file is DOM +
// canvas + localStorage only. ?demo=1 seeds a mid-game for screenshots
// and never touches saved state; a plain load starts clean or saved.
(function () {
  'use strict';
  var L = window.DartsLogic;
  var LS = window.DartsLocalStats;
  var R = window.DartsRoom;
  var Net = window.DartsNet;
  // Colyseus server game when ?server=ws://host:2567 (or
  // ?transport=colyseus = dev localhost). Otherwise labelled MQTT
  // fallback: no public game server is deployed yet (free Mac LAN
  // hosting — see COLYSEUS-WIRE.md). Server rolls every dart; this
  // client sends aim/power intent only, never a score or landing.
  var Coly = window.DartsColyseus;
  var colyCfg = Coly ? Coly.resolveConfig(window.location.search)
    : { transport: 'mqtt', url: '' };
  var useColy = colyCfg.transport === 'colyseus';
  var coly = null, colySnap = null, colyHost = false, colyMode = 301, colySeq = -1;
  // Warm-up: ping /health on home open (wakes the sleeping free
  // host). 'Waking' is honest status, never 'connected'; joins
  // tapped while waking queue and auto-run when ready.
  var warmup = (useColy && Coly && Coly.createServerWarmup)
    ? Coly.createServerWarmup({ serverUrl: colyCfg.url,
        onChange: function () { renderWarmup(); } }) : null;
  if (warmup) window.__warmup = warmup; // proof/debug handle
  function renderWarmup() {
    if (!warmup) return;
    var box = el('coly-warmup'); if (!box) return;
    var s = warmup.snapshot();
    // Show while queued too: role is set before the join runs,
    // and 'queued, not in a room yet' is the honest status then.
    box.textContent = (role === null || s.queued)
      ? Coly.warmupStatusText(s) : '';
    var btn = el('coly-warm-retry');
    if (btn) {
      btn.hidden = !(s.state === 'unreachable' &&
        (role === null || s.queued));
      btn.onclick = function () { warmup.retry(); };
    }
  }
  var nameParam = null; // URL-safe: name from memory/profile, never ?name=
  // 21i nickname: visible on Play-choose, persisted, never "Player".
  // Name once: shared Game Night profile gamenight.profile.v1 {name}.
  function readProfileName() {
    try {
      var raw = window.localStorage.getItem('gamenight.profile.v1');
      if (raw) {
        try { var p = JSON.parse(raw);
          var pn = cleanNick(p.nickname || p.name); if (pn) return pn;
        } catch (e) { var rn = cleanNick(raw); if (rn) return rn; }
      }
      // Game Night party/name carry (same origin): never "John Smith"
      // for a named party member.
      try { var mem = JSON.parse(window.localStorage.getItem('gn_party') || 'null');
        if (mem && cleanNick(mem.me)) return cleanNick(mem.me); } catch (e) {}
      return cleanNick(window.localStorage.getItem('gn_name'));
    } catch (e) { return null; }
  }
  function writeProfileName(n) {
    var clean = cleanNick(n); if (!clean) return;
    try {
      var p = {};
      try { p = JSON.parse(window.localStorage.getItem('gamenight.profile.v1') || '{}') || {}; } catch (e) {}
      p.nickname = clean; p.name = clean; // preserve friendCode etc.
      window.localStorage.setItem('gamenight.profile.v1', JSON.stringify(p));
      window.localStorage.setItem('darts-nickname', clean);
    } catch (e) {}
  }
  function cleanNick(n) {
    n = String(n || '').trim().slice(0, 24);
    return (!n || /^(you|player|guest)$/i.test(n)) ? null : n;
  }
  function myNick() {
    var input = el('nickname');
    var n = cleanNick(input && input.value) || cleanNick(nameParam);
    if (!n) n = readProfileName();
    if (!n) { try { n = cleanNick(window.localStorage.getItem('darts-nickname')); } catch (e) {} }
    if (!n) return 'John Smith'; // placeholder only, never saved as profile
    writeProfileName(n);
    if (input && input.value !== n) input.value = n;
    return n;
  }
  // Game Night handoff: party/host in localStorage gn_party, never URL.
  var partyInfo = null; // {party,host,me,started} for zero-tap arrival
  (function initParty() {
    var q = new URLSearchParams(window.location.search);
    var mem = {};
    try { mem = JSON.parse(window.localStorage.getItem('gn_party') || 'null') || {}; } catch (e) {}
    var party = (mem.game === 'darts' && mem.code ? String(mem.code)
      : (q.get('code') || '')).trim().toUpperCase().slice(0, 12);
    var host = (mem.game === 'darts' ? String(mem.host || '') : '').trim().slice(0, 24);
    var me = (mem.game === 'darts' ? String(mem.me || '') : '').trim().slice(0, 24);
    if (party && mem.game === 'darts') {
      partyInfo = { party: party.replace(/[^A-Z0-9]/g, '').slice(0, 4),
        host: host, me: me, started: mem.started === true };
      if (partyInfo.party.length !== 4) partyInfo = null;
    }
    try { var _u = new URL(window.location.href);
      ['party','name','host','code','join'].forEach(function (k) { _u.searchParams.delete(k); });
      window.history.replaceState(null, '', _u.pathname + (_u.search || '')); } catch (e) {}
    var back = el('gn-back');
    if (back && party) back.href = '../gamenight/'; // clean, party in memory
    if (!party) return;
    var note = el('party-note');
    if (note) {
      note.hidden = false;
      note.textContent = '🎉 Game Night party ' + party +
        (host ? ' · ' + host + "'s party" : '') +
        ' carried in — joining your party room, no code to type.';
      var homeNote = el('party-note-home');
      if (homeNote) { homeNote.hidden = false; homeNote.textContent = '🎉 Party ' + party + ' carried from Game Night — joining your party room…'; }
      var jc0 = el('join-code');
      if (jc0 && !jc0.value && partyInfo) jc0.value = partyInfo.party + '-' + partyInfo.party;
    }
    try { window.localStorage.setItem('darts-party', party); } catch (e) {}
  })();
  (function initNick() {
    var input = el('nickname'); if (!input) return;
    var saved = cleanNick(nameParam);
    if (saved) writeProfileName(saved); // ?name= carry saves to profile
    if (!saved) saved = readProfileName();
    if (!saved) { try { saved = cleanNick(window.localStorage.getItem('darts-nickname')); } catch (e) {} }
    input.value = saved || '';
    if (saved) writeProfileName(saved);
    input.addEventListener('change', function () { myNick(); });
    input.addEventListener('input', function () {
      var n = cleanNick(input.value);
      if (n) writeProfileName(n);
    });
  })();
  var STORAGE_KEY = 'darts-web-v1';
  var isDemo = /[?&]demo=1\b/.test(window.location.search);
  var isEphemeral = isDemo; // demos never touch saved state
  // Matchmaking first: board stays hidden until a match is picked.
  // A ?join=CODE link lands in the visible room lobby (joined/waiting/
  // full status) — board appears only when the host starts. Opening
  // the board on join hid #room (body.playing) and joining looked dead.
  var matchChosen = isEphemeral;
  var practice = false; // unlimited solo darts (Dec18 playtest)
  function showMatch(scroll) {
    matchChosen = true;
    var g = el('game'); if (g) g.hidden = false;
    document.body.classList.add('playing'); // fixed no-scroll game screen
    window.scrollTo(0, 0);
  }
  function hideMatch() {
    practice = false;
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

  // webfix nav: home / choose / settings / lobby screens, no scroll
  var prevScreen = 'home';
  function setScreen(name) {
    if (name === 'settings' && document.body.dataset.screen !== 'settings') {
      prevScreen = document.body.dataset.screen || 'home';
    }
    document.body.dataset.screen = name;
    var vh = el('view-home'), vc = el('view-choose'), vs = el('view-settings');
    if (vh) vh.hidden = name !== 'home';
    if (vc) vc.hidden = name !== 'choose';
    if (vs) vs.hidden = name !== 'settings';
    var sb = el('settings-btn');
    if (sb) sb.setAttribute('aria-pressed', name === 'settings' ? 'true' : 'false');
    window.scrollTo(0, 0);
  }
  window.__setScreen = setScreen; // headless proof handle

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
          !s.remaining || !s.legsWon) {
        return L.createInitialState();
      }
      if (!Array.isArray(s.turnDarts)) s.turnDarts = [];
      if (s.phase === 'playing' || s.phase === 'legOver') matchChosen = true; // resume a live match
      else s = L.createInitialState(); // finished/setup save: back to matchmaking, don't auto-start
      s.roomCode = null; // rooms never survive a reload — rejoin live
      if (!('lastTurn' in s)) s.lastTurn = null;
      return s;
    } catch (e) { return L.createInitialState(); }
  }
  var state = isEphemeral ? demoState() : loadState();
  // ---------- room sync (host-authoritative MQTT, same wire as app) ----------
  var role = null; // null=local | 'host' | 'guest'
  var roomNet = null, roomTopics = null, netReady = false;
  var roster = []; // host only: [{id,name,type,token}]
  var lobby = null; // {players,mode,legsToWin,started}
  var roomStarted = false;
  var myToken = null, myPlayerId = null;
  var pendingThrow = false, joinTimer = 0, prevGuestPhase = null;
  var throwSeq = 0, seenThrowSeq = {}, heartbeatTimer = 0, lastHostSeen = 0, hostStale = false;
  var roomStatus = '';
  function save() {
    if (isEphemeral || role !== null || practice) return; // room state lives on the host; practice never overwrites the saved match
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // ---------- local stats (this device only, no account) ----------
  function loadLocalStats() {
    try {
      var raw = window.localStorage.getItem(LS.STATS_KEY);
      return LS.normalizeStats(raw ? JSON.parse(raw) : null);
    } catch (e) { return LS.emptyStats(); }
  }
  var localStats = isEphemeral ? LS.emptyStats() : loadLocalStats();
  var statsAcc = null;
  try {
    var rawAcc = window.localStorage.getItem(LS.MATCH_KEY);
    statsAcc = rawAcc ? LS.normalizeMatch(JSON.parse(rawAcc)) : null;
  } catch (e) { statsAcc = null; }
  var lastMatchStats = null; // summary line shown at match end
  function saveLocalStats() {
    if (isEphemeral) return;
    try { window.localStorage.setItem(LS.STATS_KEY, JSON.stringify(localStats)); } catch (e) {}
  }
  function saveStatsAcc() {
    if (isEphemeral) return;
    try {
      if (statsAcc) window.localStorage.setItem(LS.MATCH_KEY, JSON.stringify(statsAcc));
      else window.localStorage.removeItem(LS.MATCH_KEY);
    } catch (e) {}
  }
  // Whose stats are these? My seat in a room, else seat 1 if human
  // (pass-and-play friends share the device history under seat 1).
  function statsPlayerId(s) {
    if (myPlayerId) return myPlayerId;
    var p = s.players[0];
    return p && p.type === 'human' ? p.id : null;
  }
  function statsSnapshot(s, playerId) {
    var others = s.players.filter(function (p) { return p.id !== playerId; });
    return {
      phase: s.phase, mode: s.startScore, legNumber: s.legNumber,
      currentPlayerId: s.players[s.currentIdx] ? s.players[s.currentIdx].id : null,
      // Clone: server history arrays mutate in place between snapshots.
      turnDarts: (s.turnDarts || []).map(function (d) { return { score: d.score }; }),
      turnStartRemaining: s.turnStartRemaining,
      lastTurn: s.lastTurn ? { playerId: s.lastTurn.playerId, bust: s.lastTurn.bust,
        checkout: s.lastTurn.checkout,
        darts: (s.lastTurn.darts || []).map(function (d) { return { score: d.score }; }) } : null,
      matchWinnerId: s.matchWinnerId,
      legsFor: (s.legsWon || {})[playerId] || 0,
      legsAgainst: Math.max.apply(null, [0].concat(others.map(function (p) {
        return (s.legsWon || {})[p.id] || 0;
      }))),
    };
  }
  function modeLabel(m) {
    return m === 'cricket' ? 'Cricket' : m === 'countup' ? 'Count-Up' : String(m);
  }
  function statsLine(sum) {
    if (!sum.matches) return 'No matches yet — finish one and it lands here.';
    return '🏆 ' + sum.wins + 'W–' + sum.losses + 'L' +
      (sum.threeDartAvg !== null ? ' · avg ' + sum.threeDartAvg.toFixed(1) : '') +
      ' · 180s ' + sum.oneEighties +
      (sum.bestCheckout ? ' · best out ' + sum.bestCheckout : '');
  }
  function renderStats() {
    var sum = LS.summarize(localStats);
    el('stats-strip').textContent = statsLine(sum);
    el('stats-recent').innerHTML = sum.recent.map(function (r) {
      return '<div class="row-line"><span>' + (r.won ? '✅ Won' : '❌ Lost') +
        ' · ' + modeLabel(r.mode) + ' ' + r.legsFor + '–' + r.legsAgainst +
        (r.avg !== null ? ' · avg ' + r.avg.toFixed(1) : '') +
        (r.oneEighties ? ' · 180×' + r.oneEighties : '') +
        (r.bestCheckout ? ' · out ' + r.bestCheckout : '') +
        '</span><b>' + new Date(r.at).toLocaleDateString() + '</b></div>';
    }).join('') || '<p class="note">No matches recorded yet.</p>';
    var panel = el('match-stats');
    var show = state.phase === 'matchOver' && !!lastMatchStats;
    panel.hidden = !show;
    if (show) {
      el('match-stats-line').textContent = '📊 Saved to your stats: ' +
        (lastMatchStats.won ? 'won ' : 'lost ') +
        lastMatchStats.legsFor + '–' + lastMatchStats.legsAgainst +
        (lastMatchStats.avg !== null ? ' · avg ' + lastMatchStats.avg.toFixed(1) : '') +
        ' · ' + statsLine(sum);
    }
    el('start-match').textContent = 'Start match';
    el('rematch').textContent = role === 'guest' ? '↻ Ask host for rematch' : '↻ Rematch — same players';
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
  var soundOn = false; // OFF by default, opt-in only (beeping complaint)
  try { soundOn = window.localStorage.getItem('darts-sound') === 'on'; } catch (e) {}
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
    if (practice) return state.phase === 'playing' && !flying && !!cur;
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
    var x = px(dart.x), y = py(dart.y);
    ctx.save();
    if (dim) ctx.globalAlpha = 0.75;
    ctx.translate(x, y); ctx.rotate(-0.7); // tip at landing, tail up-right
    ctx.fillStyle = '#ddd'; ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(14,-2.5); ctx.lineTo(14,2.5); ctx.closePath(); ctx.fill(); // point
    ctx.fillStyle = '#c9a227'; ctx.fillRect(14,-4,26,8); // barrel
    ctx.fillStyle = '#999'; ctx.fillRect(40,-1.8,20,3.6); // shaft
    ctx.fillStyle = '#c1272d'; ctx.beginPath(); ctx.moveTo(58,0); ctx.lineTo(80,-13); ctx.lineTo(74,0); ctx.lineTo(80,13); ctx.closePath(); ctx.fill(); // flights
    ctx.beginPath(); ctx.arc(0,0,4,0,Math.PI*2); ctx.fillStyle='#fff'; ctx.fill();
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
      line.textContent = !pull ? 'Target ' + L.scoreAt(aim.x, aim.y).label
        : z === 'tap' ? 'Pull DOWN…'
        : z === 'weak' ? 'Weak — it will drop low'
        : z === 'sweet' ? 'Sweet spot — release!'
        : 'Too hard — wobbling wild!';
      line.style.color = pull ? zoneColor() : '';
    }
    var tzl = el('throw-zone-label'); if (tzl) tzl.hidden = guidedDone; // parity: one instruction, not three
    var gh = el('pull-hint');
    if (gh) gh.hidden = guidedDone || state.phase !== 'playing' || !canThrow() ||
      !(el('banner').hidden);
    var pouchEl = el('pouch');
    if (pouchEl) {
      var live = state.phase === 'playing' && canThrow();
      pouchEl.className = live ? '' : 'idle';
      var pl = el('pouch-label');
      var dleft = 3 - state.turnDarts.length;
      if (pl) pl.innerHTML = live ? '▼ PULL BACK ▼'
        : state.phase === 'legOver' ? (role === 'guest' ? 'Leg over — ask host for next leg, or Home' : 'Leg over — tap Next leg')
        : state.phase === 'matchOver' ? (role === 'guest' ? 'Match over — ask host for a rematch, or Home' : 'Match over — rematch or Home')
        : 'Waiting…';
      var pd = el('pouch-dart');
      if (pd) pd.style.transform = 'translate(' +
        (pull ? Math.max(-60, Math.min(60, (pull.cssDy > 0 ? pull.dx / 2 : 0))) : 0) + 'px,' +
        (pull ? Math.max(0, Math.min(120, pull.cssDy || 0)) : 0) + 'px) rotate(-45deg)';
    }
  }
  function drawDartPx(x, y, scale, angleDeg) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angleDeg * Math.PI / 180); ctx.scale(scale, scale);
    ctx.fillStyle = '#ddd'; ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(14,-2.5); ctx.lineTo(14,2.5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c9a227'; ctx.fillRect(14,-4,26,8);
    ctx.fillStyle = '#999'; ctx.fillRect(40,-1.8,20,3.6);
    ctx.fillStyle = '#c1272d'; ctx.beginPath(); ctx.moveTo(58,0); ctx.lineTo(80,-13); ctx.lineTo(74,0); ctx.lineTo(80,13); ctx.closePath(); ctx.fill();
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
    var DURATION = reduced ? 0 : 300;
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
      : state.startScore === 'countup'
      ? 'Count-Up · 8 rounds, highest total'
      : state.startScore + ' · double out') + ' · first to ' +
      state.legsToWin + (state.legsToWin === 1 ? ' leg' : ' legs');
    el('tagline').textContent = (matchChosen ? modeText : 'Real people · free') + ' · v20261222a-web darts-zerotap-20261222';
    el('mode-line').textContent = practice ? 'Practice · ' + state.startScore + ' counts down' : (state.startScore === 'cricket' ? 'Cricket' : state.startScore === 'countup' ? 'Count-Up · round ' + Math.min(8, ((state.turns || {})[state.players[state.currentIdx] ? state.players[state.currentIdx].id : ''] || 0) + 1) + '/8' : state.startScore) +
      ' · Leg ' + state.legNumber + ' · first to ' + state.legsToWin;
    drawBoard();
    el('scoreboard').hidden = false; // practice: remaining + chips visible, points count

    // banner: bust / leg / match
    var banner = el('banner');
    banner.className = '';
    if (state.phase === 'matchOver') {
      banner.hidden = false;
      var wn = playerName(state.matchWinnerId);
      // Guest screen: winner named "You" is the host, not the guest.
      if (wn === 'You' && role === 'guest' && state.matchWinnerId !== myPlayerId) wn = 'Host';
      banner.textContent = wn + (wn === 'You' ? ' win' : ' wins') + ' the match!';
    } else if (state.phase === 'legOver') {
      banner.hidden = false;
      var lw = playerName(state.legWinnerId);
      if (lw === 'You' && role === 'guest' && state.legWinnerId !== myPlayerId) lw = 'Host';
      banner.textContent = lw + (lw === 'You' ? ' win' : ' wins') + ' the leg!';
    } else if (practice && state.banner === 'CHECKOUT') {
      banner.hidden = false;
      banner.textContent = 'Checkout! Fresh ' + state.startScore;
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
    el('next-leg').hidden = state.phase !== 'legOver';
    el('rematch').hidden = state.phase !== 'matchOver';
    el('next-leg').textContent = role === 'guest' ? '↻ Ask host: next leg' : 'Next leg';
    if (role === 'guest') el('rematch').textContent = '↻ Ask host for rematch';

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
        : (role !== null && cur.id === myPlayerId ? 'Your throw' : cur.name + ' to throw') + ' — dart ' + (state.turnDarts.length + 1) + ' of 3';
    } else if (state.phase === 'matchOver') {
      el('turn-line').textContent = role === 'guest'
        ? 'Match over — tap Ask host for rematch, or Home'
        : 'Match over — rematch or Home';
    } else if (state.phase === 'legOver') {
      el('turn-line').textContent = role === 'guest' ? 'Leg over — tap Ask host: next leg' : 'Next leg when ready';
    } else {
      el('turn-line').textContent = 'Leg ' + state.legNumber;
    }
    var hint = state.phase === 'playing' && cur && state.startScore !== 'cricket' && state.startScore !== 'countup'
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
        ? '<div class="dart-chip thrown">🎯 ' + esc(chips[i].label) + '</div>'
        : '<div class="dart-chip empty">dart ' + (i + 1) + '</div>';
    }
    el('turn-darts').innerHTML = html;
    var rack = el('dart-rack');
    if (rack) { var rd = rack.querySelectorAll('.rack-dart');
      rd.forEach(function (d, i) { d.className = 'rack-dart' + (i < state.turnDarts.length ? ' gone' : ''); });
      rack.setAttribute('aria-label', (3 - state.turnDarts.length) + ' darts remaining');
      var rc = el('rack-count'); if (rc) rc.textContent = (3 - state.turnDarts.length) + ' left'; }

    var seenWinNames = {};
    el('players').innerHTML = (practice ? state.players.slice(0, 1) : state.players).map(function (p, i) {
      var legs = '';
      for (var k = 0; k < state.legsToWin; k += 1) {
        legs += k < state.legsWon[p.id] ? '●' : '○';
      }
      var turn = state.phase === 'playing' && i === state.currentIdx;
      return '<div class="player' + (turn ? ' turn' : '') + '">' +
        '<div class="player-name">' + esc(p.name) + (p.id === myPlayerId ? ' (you)' : '') + (p.type === 'bot' ? ' 🤖' : '') + '</div>' +
        '<div class="player-remaining">' +
          ((state.startScore === 'cricket' || state.startScore === 'countup') ? ((state.points || {})[p.id] || 0) : state.remaining[p.id]) +
        '</div>' +
        (state.startScore === 'cricket'
          ? '<div class="player-legs">' + L.CRICKET_NUMBERS.map(function (n) {
              return (n === 25 ? 'B' : n) + L.markSymbol(((state.marks || {})[p.id] || {})[n] || 0);
            }).join(' ') + '</div>'
          : '') +
        '<div class="player-legs" title="legs won ' + state.legsWon[p.id] + '">' + legs + '</div>' + // slim strip v20261218u: dots only
        '<div class="player-wins">🏆 match wins ' + (seenWinNames[p.name] ? 0 : (seenWinNames[p.name] = 1, matchWins[p.name] || 0)) + '</div>' +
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
    var prevState = state;
    state = next;
    // Human turn: restore the human's own last aim (bot aim is
    // separate). No forced T20 reset — tap elsewhere and it stays.
    var curNow = L.currentPlayer(state);
    if (state.phase === 'playing' && curNow && curNow.type === 'human' &&
        curNow.id !== lastTurnPlayerId && state.turnDarts.length === 0) {
      aim = { x: humanAim.x, y: humanAim.y };
    }
    if (curNow) lastTurnPlayerId = curNow.id;
    if (!wasOver && state.phase === 'matchOver' && !isEphemeral) { try{window.localStorage.setItem('darts-finished-game','1');}catch(e){}
      var mw = state.players.filter(function (q) { return q.id === state.matchWinnerId; })[0];
      if (mw) { matchWins[mw.name] = (matchWins[mw.name] || 0) + 1;
        try { window.localStorage.setItem('darts-match-wins', JSON.stringify(matchWins)); } catch (e) {} }
    }
    if (!isEphemeral && !practice) {
      var spid = statsPlayerId(state);
      if (spid) {
        var obs = LS.observeMatch(statsAcc, statsSnapshot(prevState, spid),
          statsSnapshot(state, spid), spid, Date.now());
        statsAcc = obs.acc;
        saveStatsAcc();
        if (obs.finished) {
          localStats = LS.recordMatch(localStats, obs.finished);
          saveLocalStats();
          lastMatchStats = LS.summarize(localStats).recent[0] || null;
        }
      }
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
      }, 250);
    }, 300);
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
    if (dy > BOARD_PULL_PX && dy > Math.abs(dx)) { // touch + mouse: pull down anywhere = sling
      setAim({ x: aimDrag.aimX, y: aimDrag.aimY }); // target = press point
      aimDrag.pulling = true;
      startPull(aimDrag.startX, aimDrag.startY);
      updatePull(e);
    } else if (Math.hypot(dx, dy) > 18 && dy <= Math.abs(dx)) { // up/side/diagonal drag = aim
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
  canvas.addEventListener('pointercancel', function (e) {
    // Browser took the gesture (edge/scroll): a charged pull still throws.
    if (aimDrag && aimDrag.pulling) releasePull(e);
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
    if (useColy && coly && role !== null && !practice) {
      // INTENT ONLY: aim (incl. wobble/steer) + power. No landing,
      // no score computed or sent — the server rolls dispersion.
      if (!guidedDone) {
        guidedDone = true;
        try { window.localStorage.setItem('darts-guided-done', '1'); } catch (e) {}
      }
      pendingThrow = true;
      coly.sendThrow(roughAim.x + steer * 0.3, roughAim.y, power);
      setRoomStatus('Throw sent — server rolls it…');
      render();
      return;
    }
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
      if (practice) { // unlimited darts, but 501 counts down (bust
        // reverts, checkout resets fresh) — no bot/stats.
        state = L.applyPracticeDart(state, dart.x, dart.y);
        render();
        return;
      }
      if (role === 'guest') {
        // Coordinates only — the host recomputes the score and
        // broadcasts the result back to every phone.
        if (roomNet && roomTopics) {
          throwSeq += 1;
          roomNet.publish(roomTopics.action,
            { token: myToken, type: 'throw', seq: throwSeq, x: dart.x, y: dart.y });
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
  pouch.addEventListener('pointercancel', function (e) {
    // Was: charged pull silently cancelled. Now it throws;
    // an uncharged one just cancels (releasePull enforces min power).
    if (pullStart) releasePull(e);
  });
  throwZone.addEventListener('pointercancel', function (e) {
    if (pullStart) releasePull(e);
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
    var n = (raw === 'cricket' || raw === 'countup') ? raw : Number(raw);
    if (n) update(L.setStartScore(state, n));
  });
  el('legs-picker').addEventListener('click', function (e) {
    if (role !== null) return;
    var n = Number(e.target.getAttribute && e.target.getAttribute('data-legs'));
    if (n) update(L.setLegsToWin(state, n));
  });
  el('start-match').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Use Start room match in the Room section.'); return; }
    readSetupNames();
    setAim(L.pointFor(20, 3));
    showMatch(false);
    update(L.startMatch(state));
    el('game').scrollIntoView({ behavior: 'smooth' });
  });
  function askHostRematch() {
    if (useColy && role !== null) {
      if (colyHost && coly) coly.rematch();
      else setRoomStatus('Host taps Rematch — same room, same players.');
      return;
    }
    if (role !== 'guest' || !roomNet || !roomTopics) return;
    roomNet.publish(roomTopics.action, { token: myToken, type: 'rematch-request' });
    setRoomStatus('Asked the host — waiting for them to start…');
    el('turn-line').textContent = 'Asked the host — waiting…';
  }
  el('next-leg').addEventListener('click', function () {
    if (useColy && role !== null) { askHostRematch(); return; }
    if (role === 'guest') { askHostRematch(); return; } // guest asks, host advances
    setAim(L.pointFor(20, 3));
    update(L.nextLeg(state));
  });
  el('rematch').addEventListener('click', function () {
    if (useColy && role !== null) { askHostRematch(); return; }
    if (role === 'guest') { askHostRematch(); return; } // guest asks, host starts
    if (role === 'host' && !netReady) { setRoomStatus('Not connected — rematch not started.'); return; }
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
  function syncQueueBtn() {
    var b = el('coly-queue-join'); if (!b) return;
    if (role === null) b.innerHTML = 'PvP<small>Real people</small>';
    else if (colySnap && colySnap.phase === 'playing') b.textContent = 'Leave match';
    else if (colySnap && colySnap.queue === 'public') b.textContent = 'Waiting for a real person… tap to leave';
    else b.innerHTML = 'PvP<small>Real people</small>';
  }
  var chatMsgs = [];
  function renderChat() {
    var box = el('chat'); if (!box) return;
    box.hidden = !(useColy && role !== null);
    var list = el('chat-list'); if (!list) return;
    list.innerHTML = chatMsgs.slice(-20).map(function (m) {
      return '<div class="ledger-row"><span><b>' + esc(m.name) + '</b> ' +
        esc(m.text) + '</span></div>';
    }).join('');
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
        setRoomStatus("Can't connect — check internet, rejoin.");
        render();
        return;
      }
      var net = Net.createNet({
        url: Net.BROKERS[i], connectTimeoutMs: 6000, maxReconnect: 1,
        onStatus: function (st) {
          if (roomNet !== net) return;
          if (st === 'closed' && role !== null) {
            netReady = false;
            setRoomStatus('Connection lost — rejoin to sync scores.');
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
  // ---------- Colyseus server game (queue + private, real people) ----------
  function colyName() { return myNick(); }
  function applyColySnap(snap, history) {
    colySnap = snap;
    // Never downgrade 501->301 mid-leg once scores drop <=301.
    if (snap.mode === 501 || snap.players.some(function (pl) { return pl.remaining > 301; })) colyMode = 501;
    else if (snap.mode === 301 && snap.phase === 'waiting') colyMode = 301;
    if (snap.seq !== colySeq) { colySeq = snap.seq; pendingThrow = false; }
    roomStarted = snap.phase === 'playing' || snap.phase === 'finished';
    roster = snap.players.map(function (p) {
      return { id: p.id, name: p.name, type: 'human', token: null };
    });
    lobby = { players: roster, mode: colyMode, legsToWin: 1, started: roomStarted };
    var prevColyState = state;
    state = Coly.toWebState(snap, colyMode, history);
    // Local stats: server matches record too (same observe path as
    // local/bot/MQTT). Waiting/setup snapshots never record.
    if (!isEphemeral && myPlayerId && snap.phase !== 'waiting' &&
        snap.players.some(function (p) { return p.id === myPlayerId; })) {
      var cobs = LS.observeMatch(statsAcc,
        statsSnapshot(prevColyState, myPlayerId),
        statsSnapshot(state, myPlayerId), myPlayerId, Date.now());
      statsAcc = cobs.acc; saveStatsAcc();
      if (cobs.finished) {
        localStats = LS.recordMatch(localStats, cobs.finished);
        saveLocalStats();
        lastMatchStats = LS.summarize(localStats).recent[0] || null;
      }
    }
    if (snap.phase === 'waiting') {
      setRoomStatus(snap.queue === 'public'
        ? 'In the public queue — waiting for a real person. No bots, no fake players.'
        : 'Room ' + snap.code + ' open — friend joins with the code/link, then Start. ' +
          snap.players.length + ' here.');
    } else if (snap.phase === 'playing') {
      showMatch(false);
      setRoomStatus('Server match live — server rolls every dart.');
    } else {
      showMatch(false);
      setRoomStatus(colyHost ? 'Match over — tap Rematch for the same players.'
        : 'Match over — host taps Rematch, or Leave.');
    }
    syncQueueBtn(); renderChat(); setJoinBusy(false);
    render();
  }
  var colyKind = 'private', colyReconnects = 0, colyLeaving = false;
  // makePromise is a thunk: the actual join only starts once the
  // warm-up says /health is ok (queued join auto-runs then).
  function joinColyRoom(makePromise, kind, opts) {
    opts = opts || {};
    colyKind = kind;
    // queueJoin catches sync throws (SDK load failure) into the
    // rejection path; the no-warmup path defers the same way.
    var promise = warmup ? warmup.queueJoin(kind, makePromise)
      : Promise.resolve().then(makePromise);
    var joinDone = false;
    var joinTimer = window.setTimeout(function () {
      if (joinDone) return;
      joinDone = true;
      role = null; netReady = false; roomStarted = false; roster = [];
      setJoinBusy(false);
      setRoomStatus('⚠ Join timed out — server may be waking. Tap Join again.');
      render();
    }, opts.timeoutMs || 20000);
    promise.then(function (room) {
      if (joinDone) { try { room.leave(); } catch (e) {} return; }
      joinDone = true; window.clearTimeout(joinTimer);
      var handle = Coly.wireRoom(room, {
        onWelcome: function (m) {
          myPlayerId = m.sessionId || room.sessionId;
          colyHost = !!m.host;
          if (m.mode) colyMode = Coly.serverMode(m.mode);
          role = colyHost ? 'host' : 'guest';
          if (m.code && kind === 'private') state.roomCode = m.code;
          render();
        },
        onState: applyColySnap,
        onThrown: function (m, dart) {
          pendingThrow = false;
          flyTo(dart.x, dart.y, C, SIZE - 10, function () { render(); });
          render(); // score/turn already server state; dart animates to server x,y
        },
        onLeave: function (code) {
          if (coly !== handle || role === null || colyLeaving) return;
          // Unconsented drop: seat is held server-side (60s grace).
          // Auto-reconnect with the token; same seat/score/chat.
          var token = handle.reconnectionToken();
          if (token && colyReconnects < 5) {
            colyReconnects += 1;
            netReady = false;
            setRoomStatus('Connection dropped — reconnecting to your seat…');
            render();
            window.setTimeout(function () {
              if (role === null || colyLeaving) return;
              joinColyRoom(function () {
                return Coly.reconnect(colyCfg.url, token);
              }, colyKind);
            }, 800 * colyReconnects);
            return;
          }
          netReady = false;
          setRoomStatus('Disconnected from game server — Leave and rejoin.');
          render();
        },
        onChat: function (m) { chatMsgs.push(m); renderChat(); },
        onChatHistory: function (m) {
          // Dedupe by server message id: reconnect resends history.
          var seen = {};
          chatMsgs.forEach(function (x) { if (x.id) seen[x.id] = 1; });
          var fresh = (m.messages || []).filter(function (x) {
            return !x.id || !seen[x.id];
          });
          chatMsgs = fresh.concat(chatMsgs); renderChat();
        },
        onChatRejected: function (m) {
          setRoomStatus(m.reason === 'rate'
            ? 'Chat too fast — wait a few seconds.' : 'Chat message not sent.');
          render();
        },
        onError: function (code, message) {
          setRoomStatus('Game server error: ' + (message || code));
          render();
        },
      });
      coly = handle;
      if (warmup) warmup.startKeepalive(); // lobby/match keepalive
      window.__dartsColy = handle; // debug/reconnect proof handle
      myPlayerId = room.sessionId;
      netReady = true;
      colyReconnects = 0;
      render();
    }, function (err) {
      if (joinDone) return;
      joinDone = true; window.clearTimeout(joinTimer);
      if (/superseded|cancelled/.test(String(err && err.message || err)))
        return; // newer tap / Leave owns the state now
      if (opts.onError && opts.onError(err)) return; // caller recovers (party host reload -> join)
      role = null; coly = null; netReady = false; roomStarted = false;
      colySnap = null; chatMsgs = []; syncQueueBtn(); renderChat(); setJoinBusy(false);
      if (err && /no rooms found/i.test(err.message || '')) {
        setRoomStatus('⚠ No room ' + (state.roomCode || '') +
          ' — check the code; the host must have it open.');
        render(); return;
      }
      setRoomStatus("⚠ Can't reach the game server — check connection and tap Join again. (" + colyCfg.url +
        ' — is it running? On the Mac: npm start in colyseus-server. ' +
        ((err && err.message) || '') + '');
      render();
    });
  }
  function colyBegin(kind) {
    readSetupNames();
    colyMode = Coly.serverMode(state.startScore);
    if (state.startScore === 'cricket') {
      setRoomStatus('Server game is 301/501 only — playing 301.');
    }
    hideMatch();
    el('room').hidden = false;
    pendingThrow = false; colySeq = -1; colySnap = null;
  }
  function createColyPrivate(codeOverride, opts) {
    colyBegin('private');
    var code = codeOverride || Coly.genPrivateCode();
    role = 'host'; colyHost = true; myPlayerId = null;
    state.roomCode = code; roomStarted = false; roster = [];
    setRoomStatus('Creating server room ' + code + '…');
    render();
    joinColyRoom(function () {
      return Coly.createPrivate(colyCfg.url, colyName(), code, colyMode);
    }, 'private', opts);
  }
  function setJoinBusy(busy) {
    var b = el('join-room'); if (!b) return;
    b.disabled = !!busy;
    b.textContent = busy ? 'Joining…' : 'Join';
  }
  function joinColyPrivate(code, opts) {
    opts = opts || {};
    setJoinBusy(true);
    colyBegin('private');
    role = 'guest'; colyHost = false; myPlayerId = null;
    state.roomCode = code; roomStarted = false; roster = [];
    setRoomStatus(opts.status || ('Joining server room ' + code + '…'));
    render();
    var tries = opts.retries || 0;
    joinColyRoom(function attempt() {
      return Coly.joinPrivate(colyCfg.url, colyName(), code).catch(function (e) {
        // Party guest may land before host opens the room: wait, retry.
        if (tries > 0 && /no rooms found/i.test(String(e && e.message || e))) {
          tries -= 1;
          setRoomStatus(opts.waitStatus || 'Waiting for the host to open Darts…');
          render();
          return new Promise(function (res) { window.setTimeout(res, 2000); }).then(attempt);
        }
        throw e;
      });
    }, 'private', { timeoutMs: opts.timeoutMs, onError: opts.onError });
  }
  function joinColyQueue() {
    if (role !== null || isEphemeral) return;
    colyBegin('public');
    role = 'guest'; colyHost = false; myPlayerId = null;
    state.roomCode = null; roomStarted = false; roster = [];
    setRoomStatus('Joining public queue — a real person starts the match. No bots.');
    render();
    joinColyRoom(function () {
      return Coly.joinQueue(colyCfg.url, colyName(), colyMode);
    }, 'public');
  }
  function createRoom(codeOverride) {
    if (useColy) { if (role === null && !isEphemeral) createColyPrivate(); return; }
    if (role !== null || isEphemeral) return;
    readSetupNames();
    var code = codeOverride || L.genRoomCode(Math.random); // queue leader passes announced code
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
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = window.setInterval(function () {
        if (role === 'host' && roomNet && roomTopics) {
          roomNet.publish(roomTopics.public, { kind: 'heartbeat', ts: Date.now() });
        }
      }, 10000);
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
        if (msg && msg.type === 'heartbeat' && typeof msg.token === 'string') {
          roster.forEach(function (p) { if (p.token === msg.token) p.lastSeen = Date.now(); });
          return;
        }
        var rq = R.validateRematchRequest(roster, state, msg);
        if (rq) {
          setRoomStatus(rq.name + ' wants ' + (rq.phase === 'legOver' ? 'the next leg' : 'a rematch') + ' — tap ' + (rq.phase === 'legOver' ? 'Next leg' : 'Rematch') + ' below.');
          el('turn-line').textContent = rq.name + ' wants ' + (rq.phase === 'legOver' ? 'the next leg' : 'a rematch') + '!';
          return;
        }
        var t = R.validateThrow(roster, state, msg, seenThrowSeq);
        if (t) update(L.throwDart(state, t.x, t.y)); // host recomputes + broadcasts
      });
      setRoomStatus('Room live — friend scans QR to join.');
      broadcastRoom();
      render();
    });
  }
  function joinRoom(code) {
    if (useColy) {
      if (role !== null || isEphemeral) return;
      var cc = Coly.normalizePrivateCode(code);
      if (!cc) {
        el('room').hidden = false;
        setRoomStatus('Server room codes look like ABCD-2345 — check the code or paste the join link.');
        render();
        return;
      }
      joinColyPrivate(cc);
      return;
    }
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
        lastHostSeen = Date.now(); hostStale = false;
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = window.setInterval(function () {
          if (role !== 'guest' || !roomNet || !roomTopics) return;
          roomNet.publish(roomTopics.action, { token: myToken, type: 'heartbeat' });
          if (lastHostSeen && Date.now() - lastHostSeen > 25000 && !hostStale) {
            hostStale = true;
            setRoomStatus('Host connection lost — seat kept. Leave to play local.');
            render();
          }
        }, 10000);
        net.subscribe(roomTopics.public, function (msg) {
          if (!msg) return;
          lastHostSeen = Date.now();
          if (msg.kind === 'heartbeat') return;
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
            if (!myPlayerId) {
              setRoomStatus("Match started — you're watching.");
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
            setRoomStatus('Room full or started — ask host for a new room.');
            render();
          }
        });
        var myName = myNick();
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
          setRoomStatus("Can't connect — check internet, rejoin.");
          render();
        }
      });
    }
    attemptBroker(0);
  }
  // ---- full-party countdown (leg 8): Together lobby 5/5 ->
  // "Starting in 10..1" with all 5 names (host marked), then the HOST
  // auto-starts via the existing start path. Guests never fire start
  // (server start is host-only); at 0 they show Waiting for host.
  // Drop below 5 / manual start / leave cancels. No double-start.
  var cdLeft = null, cdTimer = 0, cdStartSent = false;
  function cdStep(cd, count, started, isHost) {
    if (started || !(count >= 5)) return { left: null, action: null };
    if (cd === null || cd === undefined) return { left: 10, action: null };
    if (cd > 1) return { left: cd - 1, action: null };
    if (cd === 1) return { left: 0, action: isHost ? 'start' : 'wait-host' };
    return { left: 0, action: null };
  }
  function cdPlayers() {
    return role !== null && !roomStarted && lobby ? lobby.players : [];
  }
  function cdIsParty() { return !useColy || colyKind === 'private'; } // Together, not PvP queue
  function cancelCountdown() {
    cdLeft = null;
    if (cdTimer) { window.clearInterval(cdTimer); cdTimer = 0; }
    document.body.classList.remove('cd-active');
    var n = el('lobby-countdown'); if (n) n.hidden = true;
  }
  function renderCountdown() {
    var n = el('lobby-countdown'); if (!n) return;
    if (cdLeft === null) { n.hidden = true; document.body.classList.remove('cd-active'); return; }
    var players = cdPlayers();
    var big = cdLeft > 0 ? 'Full party \u2014 starting in ' + cdLeft + '\u2026'
      : (role === 'host' ? 'Starting\u2026' : 'Waiting for host\u2026');
    n.innerHTML = '<div class="cd-big">' + esc(big) + '</div>' +
      '<div class="cd-names">' + players.map(function (p, i) {
        return esc(p.name) + (i === 0 ? ' (host)' : '');
      }).join(' \u00b7 ') + '</div>';
    n.hidden = false;
    document.body.classList.add('cd-active'); // QR/share hide: party is full, keeps no-scroll
  }
  function syncCountdown() {
    var players = cdPlayers();
    if (role === null || roomStarted || !cdIsParty() || players.length < 5) {
      if (cdLeft !== null) cancelCountdown();
      if (roomStarted || role === null) cdStartSent = false;
      return;
    }
    if (cdLeft === null && !cdStartSent) {
      cdLeft = cdStep(null, players.length, false, role === 'host').left;
      if (!cdTimer) {
        cdTimer = window.setInterval(function () {
          var step = cdStep(cdLeft, cdPlayers().length, roomStarted, role === 'host');
          cdLeft = step.left;
          if (cdLeft === null) { cancelCountdown(); render(); return; }
          renderCountdown();
          if (step.action === 'start' && !cdStartSent) {
            cdStartSent = true; // exactly once
            startRoomMatch(); // existing host-start path (cancels timer)
          }
          if (cdLeft === 0 && cdTimer) { window.clearInterval(cdTimer); cdTimer = 0; }
        }, 1000);
      }
    }
    renderCountdown();
  }
  // Headless proof handle: simulate a full lobby without a live server
  // (live cap is still 4 until maxClients=5 merges).
  window.__dartsCountdown = {
    step: cdStep,
    simulate: function (names, isHost) {
      role = isHost ? 'host' : 'guest'; colyHost = !!isHost;
      roomStarted = false; netReady = true;
      roster = names.map(function (name, i) {
        return { id: 'p' + (i + 1), name: name, type: 'human', token: null };
      });
      lobby = { players: roster, mode: 501, legsToWin: 1, started: false };
      myPlayerId = isHost ? 'p1' : 'p2';
      state.roomCode = state.roomCode || 'TEST';
      el('room').hidden = false; setScreen('lobby');
      cdStartSent = false; cancelCountdown();
      render();
      return cdLeft;
    },
    state: function () { return { left: cdLeft, startSent: cdStartSent, role: role, roomStarted: roomStarted }; },
    cancel: function () { cancelCountdown(); cdStartSent = false; },
  };

  function leaveRoom() {
    cancelCountdown(); cdStartSent = false; // timer cleanup on leave
    colyLeaving = true;
    if (warmup) { warmup.cancelQueued(); warmup.stopKeepalive(); }
    if (useColy && coly) { var h = coly; coly = null; h.leave(); }
    window.setTimeout(function () { colyLeaving = false; }, 0);
    colySnap = null; colyHost = false; chatMsgs = [];
    window.clearInterval(joinTimer);
    window.clearInterval(heartbeatTimer); hostStale = false; lastHostSeen = 0;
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
    setScreen('home');
    state.roomCode = null;
    syncQueueBtn(); renderChat();
    setRoomStatus('Left the room. Play free vs Bot or create a new room.');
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
    el('home-btn').textContent = inRoom ? '← Leave' : '⌂ Games';
    var players = inRoom
      ? (roomStarted ? state.players : (lobby ? lobby.players : []))
      : [];
    var slotsEl = el('lobby-slots');
    if (slotsEl) {
      var slotHtml = players.map(function (pl, pi) {
        return '<div class="slot filled">' + esc(pl.name) +
          (pi === 0 ? ' (host)' : '') +
          (pl.id === myPlayerId ? ' (you)' : '') + '<small>' +
          (roomStarted ? state.remaining[pl.id] : 'ready') + '</small></div>';
      });
      for (var si = players.length; si < 5; si++) {
        slotHtml.push('<div class="slot">Open<small>spot ' + (si + 1) + ' of 5</small></div>');
      }
      slotsEl.innerHTML = slotHtml.join('');
    }
    var rt = el('room-title');
    if (rt) rt.textContent = (colySnap && colySnap.queue === 'public') ? 'PvP' : 'Together';
    el('room-players').innerHTML = players.map(function (pl) {
      return '<div class="row-line"><span>' + esc(pl.name) +
        (pl.type === 'bot' ? ' 🤖' : '') +
        (pl.id === myPlayerId ? ' (you)' : '') + '</span><b>' +
        (roomStarted ? state.remaining[pl.id] : 'ready') + '</b></div>';
    }).join('');
    var canStart = role === 'host' && !roomStarted;
    el('start-room').hidden = !canStart;
    el('start-room').disabled = roster.length < 2 || !netReady;
    el('start-room').textContent = '▶ Start';
    if (roomStatus) el('room-status').textContent = roomStatus;
    syncCountdown();
    showRoomQr();
  }
  el('create-room').addEventListener('click', function () { createRoom(); });
  function submitJoinCode() {
    var raw = el('join-code').value;
    // Pasted server join link on the plain page (or a different
    // server): navigate to that link so transport+code both land.
    // Before this, the 4-letter MQTT parser dead-ended XXXX-XXXX.
    var parsed = Coly ? Coly.parseJoinLink(raw) : null;
    if (parsed && parsed.server && (!useColy || parsed.server !== colyCfg.url)) {
      window.location.href = window.location.origin + window.location.pathname +
        '?code=' + parsed.code + '&server=' + encodeURIComponent(parsed.server);
      return;
    }
    if (parsed && !parsed.server && useColy && /join=/i.test(raw) &&
        !/[?&]server=/i.test(raw)) {
      // Server code pasted with no server: join on current server.
      joinRoom(parsed.code); return;
    }
    var code = useColy ? Coly.normalizePrivateCode(raw)
      : L.normalizeRoomCode(raw);
    if (!code) {
      el('room').hidden = false;
      setRoomStatus('Enter host code or paste join link.');
      return;
    }
    joinRoom(code);
  }
  el('join-room').addEventListener('click', function () { submitJoinCode(); });
  function submitChat() {
    var input = el('chat-input');
    if (!coly || !input) return;
    if (coly.sendChat(input.value)) input.value = '';
  }
  el('chat-send').addEventListener('click', function () { submitChat(); });
  el('chat-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); submitChat(); }
  });
  el('join-code').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); submitJoinCode(); }
  });
  el('leave-room').addEventListener('click', function () { leaveRoom(); });
  // add-bot-room removed from multiplayer (2026-12-19)
  function startRoomMatch() {
    cancelCountdown(); // manual (or auto) start cancels the timer
    cdStartSent = true; // no countdown re-arm / double-start
    if (useColy) {
      if (coly && colyHost && roster.length >= 2) coly.start();
      else setRoomStatus('Waiting for a real person to join — no bot fill.');
      return;
    }
    if (role !== 'host' || roomStarted || roster.length < 2) return;
    if (!netReady) {
      setRoomStatus('Not connected yet — the match is not started.');
      return;
    }
    // Keep roster seat ids: guests know themselves by playerId.
    var remaining = {}, legsWon = {};
    roster.forEach(function (pl) {
      remaining[pl.id] = (state.startScore === 'cricket' || state.startScore === 'countup') ? 0 : state.startScore;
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
      turnStartRemaining: (state.startScore === 'cricket' || state.startScore === 'countup') ? 0 : state.startScore, lastTurn: null,
      legWinnerId: null, matchWinnerId: null,
    });
    roomStarted = true;
    syncLobby();
    setAim(L.pointFor(20, 3));
    showMatch(false);
    setRoomStatus('Match live — every phone sees the same board.');
    applyState(state); // renders + broadcasts to guests
    el('game').scrollIntoView({ behavior: 'smooth' });
  }
  el('start-room').addEventListener('click', function () { startRoomMatch(); });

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

  // ---------- local stats wiring: clear (two-tap confirm) ----------
  var clearArmed = false;
  el('clear-stats').addEventListener('click', function () {
    if (!clearArmed) {
      clearArmed = true;
      el('clear-stats').textContent = 'Tap again to clear all stats';
      window.setTimeout(function () {
        clearArmed = false;
        el('clear-stats').textContent = 'Clear stats';
      }, 4000);
      return;
    }
    clearArmed = false;
    el('clear-stats').textContent = 'Clear stats';
    localStats = LS.emptyStats();
    statsAcc = null;
    lastMatchStats = null;
    matchWins = {};
    saveLocalStats();
    saveStatsAcc();
    try { window.localStorage.removeItem('darts-match-wins'); } catch (e) {}
    renderStats();
    render();
  });

  // Tutorial card lives behind the ? button; guided hint teaches in-game.
  el('help-btn').addEventListener('click', function () { el('tutorial').hidden = false; });
  el('home-btn').addEventListener('click', function () {
    if (role !== null) leaveRoom(); else hideMatch();
    window.scrollTo(0, 0);
    setScreen('home');
  });
  el('join-btn').addEventListener('click', function () {
    if (role !== null) leaveRoom(); else hideMatch();
    el('room').hidden = false;
    setScreen('lobby');
    var jc = el('join-code'); if (jc) jc.focus();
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
    if (role === null || !state.roomCode) { qr.hidden = true; share.hidden = true; if (copy) copy.hidden = true; return; }
    var link = Coly.joinLink(window.location.origin + window.location.pathname,
      state.roomCode, useColy ? colyCfg.url : '');
    if (!window.QR) { qr.hidden = true; } else { qr.src = window.QR.qrBmpDataUri(link); qr.hidden = false; } // local QR, link never leaves device
    share.hidden = false;
    var gnP=null;try{gnP=JSON.parse(localStorage.getItem('gn_party')||'null')}catch(e){} /*gn-board-20261225 party invite exact; standalone room link*/
    var msg = 'Join my party: ' + (gnP&&gnP.code ? 'https://cullenbond.com/gamenight/?code='+gnP.code : link);
    share.onclick = function () {
      if (navigator.share) navigator.share({ text: msg });
      else if (navigator.clipboard) navigator.clipboard.writeText(msg).then(function () { setRoomStatus('Invite copied — send it to your friend.'); });
    };
    if (copy) {
      copy.hidden = false;
      copy.onclick = function () {
        var done = function () {
          copy.textContent = 'Copied!';
          setRoomStatus('Invite copied — send it to your friend.'); /*gn-dd-20261225*/
        };
        var fail = function () {
          copy.textContent = 'Copy link';
          setRoomStatus('Copy failed — share code ' + state.roomCode + ' instead.');
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(msg).then(done, fail); /*gn-dd-20261225 copy = exact party invite in party, room invite standalone*/
        } else fail();
      };
    }
  }
  var renderOrig = render;
  render = function () { renderOrig(); renderRoom(); renderStats();
    if (useColy && colySnap && role !== null) {
      // Server truth on screen: lastThrow, whose turn, darts left.
      el('mode-line').textContent = colyMode + ' · server game · double out';
      if (colySnap.lastThrow) el('checkout-line').textContent = 'Server: ' + colySnap.lastThrow;
      if (colySnap.phase === 'playing') {
        var curP = colySnap.players.filter(function (p) { return p.id === colySnap.turn; })[0];
        el('turn-line').textContent = (colySnap.turn === myPlayerId
          ? 'Your throw' : ((curP && curP.name) || 'Opponent') + ' to throw') +
          ' — ' + colySnap.dartsLeft + (colySnap.dartsLeft === 1 ? ' dart' : ' darts') + ' left';
        var rc = el('rack-count');
        if (rc) rc.textContent = colySnap.dartsLeft + ' left';
      }
    } };
  // Presence removed (2026-12-18s): no worldwide name/status broadcast.

  // matchmaking-first buttons
  el('mm-bot').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Leave the room first to play the bot.'); setScreen('lobby'); return; }
    state = L.setPlayers(state, [
      { name: (state.players[0] && state.players[0].name) || 'You', type: 'human' },
      { name: 'Bot', type: 'bot' },
    ]);
    state = L.setStartScore(state, state.startScore); // chip-selected mode (501/301/Cricket/Count-Up)
    setAim(L.pointFor(20, 3));
    showMatch(true);
    update(L.startMatch(state));
    renderSetup();
  });
  function quickLocal(score, count, types) {
    if (role !== null) { setRoomStatus('Leave the room first for a local game.'); return; }
    var prev = state.players;
    state = L.setPlayers(state, Array.from({ length: count }, function (_, i) {
      var pn = prev[i] && prev[i].name; if (pn === 'You' || pn === 'Bot') pn = null;
      return { name: pn || ['You', 'Player 2', 'Player 3'][i], type: types[i] || 'human' };
    }));
    state = L.setStartScore(state, score);
    setAim(L.pointFor(20, 3)); showMatch(true); update(L.startMatch(state)); renderSetup();
  }
  el('mm-practice').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Leave the room first to practice.'); return; }
    practice = true; // no stats, no bot turn, unlimited darts
    pendingThrow = false; flying = null; pull = null; pullStart = null;
    state = L.setPlayers(state, [{ name: 'You', type: 'human' }, { name: 'Practice', type: 'human' }]);
    state = L.startMatch(state);
    state.turnDarts = []; state.lastTurn = null;
    setAim(L.pointFor(20, 3));
    showMatch(true); render();
  });
  el('mm-301').addEventListener('click', function () { quickLocal(301, 2, ['human', 'bot']); });
  el('mm-cricket2').addEventListener('click', function () { quickLocal('cricket', 2, ['human', 'human']); });
  el('mm-cricket3').addEventListener('click', function () {
    if (role !== null) { setRoomStatus('Leave the room first for local Cricket.'); return; }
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
    setScreen('lobby');
  });
  el('mm-create').addEventListener('click', function () {
    el('room').hidden = false;
    createRoom();
    setScreen('lobby');
  });
  el('home-board').addEventListener('click', function () { setScreen('choose'); });
  el('play-btn').addEventListener('click', function () { setScreen('choose'); });
  document.querySelectorAll('[data-back]').forEach(function (b) {
    b.addEventListener('click', function () {
      setScreen(document.body.dataset.screen === 'settings' ? prevScreen : 'home');
    });
  });
  el('settings-btn').addEventListener('click', function () {
    if (document.body.dataset.screen === 'settings') setScreen(prevScreen);
    else setScreen('settings');
  });
  // Settings holds the wall: players-here, phone app, chat into lobby.
  var extra = el('settings-extra');
  ['setup-wrap', 'get-app-wrap'].forEach(function (id) {
    var n = el(id); if (n && extra) extra.appendChild(n);
  });
  var chatEl = el('chat'), roomEl = el('room');
  if (chatEl && roomEl) roomEl.appendChild(chatEl);
  // One Settings section open at a time (keeps the screen short).
  document.querySelectorAll('#view-settings details').forEach(function (d) {
    d.addEventListener('toggle', function () {
      if (!d.open) return;
      document.querySelectorAll('#view-settings details').forEach(function (o) {
        if (o !== d) o.open = false;
      });
    });
  });
  el('home-mode-chips').addEventListener('click', function (e) {
    var m = e.target.getAttribute && e.target.getAttribute('data-home-mode');
    if (!m) return;
    state = L.setStartScore(state, (m === 'cricket' || m === 'countup') ? m : Number(m));
    el('home-mode-chips').querySelectorAll('button').forEach(function (b) {
      b.className = b.getAttribute('data-home-mode') === m ? 'gold' : 'out';
    });
    render();
  });
  el('mm-join').addEventListener('click', function () {
    if (role !== null) { el('room').hidden = false; setRoomStatus('Leave the current room first to join another.'); setScreen('lobby'); return; }
    el('room').hidden = false;
    setScreen('lobby');
    var jc = el('join-code'); if (jc) jc.focus();
  });
  var transportNote = el('transport-note');
  if (transportNote) transportNote.textContent = useColy
    ? ''
    : 'Online: ' + (Coly ? Coly.FALLBACK_LABEL : 'MQTT fallback') + '.' +
      (colyCfg.error === 'mixed-content'
        ? ' Server URL needs wss:// on this https page.' : '');
  if (useColy) {
    el('public-queue').innerHTML = '';
    el('coly-queue-join').hidden = false;
    if (warmup) { warmup.start(); renderWarmup(); } // wake on home open
    el('coly-queue-join').addEventListener('click', function () {
      if (role === null) joinColyQueue();
      else leaveRoom();
      syncQueueBtn();
    });
  } else if (window.PublicQueue) window.PublicQueue.mountPublicQueue({
    mount: el('public-queue'), game: 'darts', maxPlayers: 4,
    scope: new URLSearchParams(location.search).get('queue') || 'public',
    codeRe: /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/, netLib: window.DartsNet,
    blockedKey: 'darts-blocked-v1', supportUrl: 'support.html',
    getName: function () { return myNick(); },
    genCode: function () { return L.genRoomCode(Math.random); },
    log: function () { console.log.apply(console, arguments); },
    onHost: function (code) { el('room').hidden = false; createRoom(code); },
    onJoin: function (code) { el('room').hidden = false; joinRoom(code); } });
  if (matchChosen) showMatch(false); else hideMatch();
  renderSetup();
  render();
  maybeBot();
  (function wobbleLoop() { if (state.phase === 'playing' && !pull && !flying) drawBoard(); window.requestAnimationFrame(wobbleLoop); })();
  // QR/link join: ?join=CODE really joins the live room (host must
  // still have it open — status says so honestly until assigned).
  // Zero-tap party arrival (darts-zerotap-20261222): GN host Start
  // moves the whole party here (gn_party started=true, game=darts).
  // Party ABCD -> server room ABCD-ABCD on every phone (Dominoes
  // pattern): host creates, guests join (retrying while host opens).
  // No Play tap, no code typing. Stale party (started=false) = solo.
  var partyArrived = false;
  if (partyInfo && partyInfo.started && !isEphemeral && role === null) {
    partyArrived = true;
    var pCode = partyInfo.party + '-' + partyInfo.party;
    var isPartyHost = partyInfo.host && partyInfo.me &&
      partyInfo.me.toLowerCase() === partyInfo.host.toLowerCase();
    el('room').hidden = false;
    setScreen('lobby');
    if (useColy) {
      if (isPartyHost) {
        createColyPrivate(pCode, { timeoutMs: 30000, onError: function () {
          // Room already open (host reload): rejoin the same party.
          if (role === null) return false;
          role = null; joinColyPrivate(pCode, { retries: 5, timeoutMs: 30000,
            status: 'Rejoining party ' + partyInfo.party + '…' });
          return true;
        } });
        setRoomStatus('🎉 Party ' + partyInfo.party + ' — opening your party room…');
      } else if (partyInfo.host) {
        joinColyPrivate(pCode, { retries: 30, timeoutMs: 75000,
          status: '🎉 Party ' + partyInfo.party + ' — joining your party room…',
          waitStatus: '🎉 Party ' + partyInfo.party + ' — waiting for ' + partyInfo.host + ' to open Darts…' });
      } else {
        // No host named: join if open, else open it for the party.
        joinColyPrivate(pCode, { retries: 30, timeoutMs: 75000, /*darts-hostrace-20261224*/
          status: '🎉 Party ' + partyInfo.party + ' — joining your party room…',
          onError: function () {
            if (role === null) return false;
            role = null; createColyPrivate(pCode, { timeoutMs: 30000 });
            return true;
          } });
      }
    } else if (isPartyHost) {
      createRoom(partyInfo.party); // MQTT fallback: 4-letter room code
    } else {
      joinRoom(partyInfo.party);
    }
    render();
  }
  var roomParam = /[?&#](?:room|join)=([A-Za-z2-9]{4}-[A-Za-z2-9]{4}|[A-Za-z]{2}-[A-Za-z]{2}|[A-Za-z]{4})(?![A-Za-z0-9-])/.exec(window.location.search + window.location.hash);
  if (roomParam && !isEphemeral && !partyArrived) {
    el('room').hidden = false;
    el('join-code').value = useColy ? roomParam[1].toUpperCase()
      : roomParam[1].toUpperCase().replace(/-/g, '');
    joinRoom(useColy ? roomParam[1].toUpperCase()
      : roomParam[1].toUpperCase().replace(/-/g, ''));
    setScreen('lobby');
  }
})();
