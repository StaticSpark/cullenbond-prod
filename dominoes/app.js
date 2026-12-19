// Dominoes web: virtual-hands play (solo bots + host-authoritative party
// via DominoNet). No scorekeeper — the game counts its own score.
// game.js (window.DominoGame) and net.js (window.DominoNet) are vendored
// by the coordinator; everything here guards for their absence.
(function () {
  'use strict';
  var L = window.DominoesLogic;
  var G = window.DominoGame || null;
  var N = window.DominoNet || null;
  var FX = window.DominoFx || null;
  var isDemo = /[?&]demo=1\b/.test(window.location.search);
  // Phone web = splash + download the app (Cullen). Desktop stays
  // playable. Party guests arriving by QR join link (?room=/?join=)
  // still play in the browser so a party is never blocked.
  var isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
    (window.innerWidth < 760 && 'ontouchstart' in window);
  var isGuestJoin = /[?&](room|join|code|play)=/i.test(window.location.search);
  // Friend link (?friend=ABCD-EFGH&name=Greg): save them on this device
  // (same key/shape as the app) and say so; never splash-block it.
  var friendMatch = window.location.search.match(/[?&]friend=([A-Za-z-]{8,9})/);
  if (friendMatch) {
    document.addEventListener('DOMContentLoaded', function () {
      var code = friendMatch[1].toUpperCase().replace(/-/g, '');
      var nameM = window.location.search.match(/[?&]name=([^&#]+)/);
      var fname = 'Friend';
      try { fname = nameM ? decodeURIComponent(nameM[1]).slice(0, 16) : 'Friend'; } catch (e) {}
      try {
        var list = JSON.parse(window.localStorage.getItem('dominoes-friends-v1') || '[]');
        if (!list.some(function (f) { return f.code === code; })) {
          list.push({ code: code, name: fname, ts: Date.now(), lastInviteAt: 0 });
          window.localStorage.setItem('dominoes-friends-v1', JSON.stringify(list));
        }
      } catch (e) {}
      var b = document.createElement('p');
      b.id = 'friend-added'; b.className = 'note';
      b.textContent = fname + ' added to your friends on this device. Start a Party and text them the room link to play.';
      document.body.insertBefore(b, document.body.firstChild);
    });
  }
  if (isPhone && !isDemo && !isGuestJoin && !friendMatch) {
    document.addEventListener('DOMContentLoaded', function () {
      var splash = document.getElementById('phone-splash');
      if (splash) splash.hidden = false;
      ['play', 'game'].forEach(function (id) {
        var n = document.getElementById(id);
        if (n) n.hidden = true;
      });
    });
  }
  function el(id) { return document.getElementById(id); }
  function esc(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- virtual-hands game ----------
  // mode: null | 'solo' | 'host' | 'guest'. Host/solo hold full `gs`;
  // guest holds only `pub` (publicState) + own `myHand`.
  var mode = null, gs = null, pub = null, myHand = [], myId = null;
  var net = null, topics = null, myToken = null, roomCode = null;
  var tokenToPlayer = {}, lobbyPlayers = [], selected = null, botCount = 1, setSize = 6;
  var nextGuestSeq = 1; // monotonic: guest ids never reused in a room
  var botTimer = null, joinRetries = [], seenActionIds = {}, actionSeq = 0;
  var spectators = []; // mid-game joiners, dealt in next round (host)
  var guestNotice = null; // 'full' | 'spectating' told to this guest
  var stakePerRound = 5; // mock $/round, locked when the match starts
  var MATCH_TARGET = 150;

  // Name: one saved name shared by every name field (options, join
  // panel, phone splash). Persisted so it survives the ?join= link
  // navigation — before this, guests who typed a name then opened
  // the invite link arrived as "Guest", and every guest was "Guest".
  var NAME_KEY = 'dominoes-name';
  function savedName() {
    try { return (window.localStorage.getItem(NAME_KEY) || '').trim().slice(0, 24); }
    catch (e) { return ''; }
  }
  function setName(name) {
    var clean = String(name || '').trim().slice(0, 24);
    ['play-name', 'join-name', 'splash-name'].forEach(function (id) {
      var n = el(id); if (n && n.value !== clean) n.value = clean;
    });
    try {
      if (clean) window.localStorage.setItem(NAME_KEY, clean);
      else window.localStorage.removeItem(NAME_KEY);
    } catch (e) {}
    return clean;
  }
  function myName() {
    var typed = (el('play-name').value || '').trim() ||
      ((el('join-name') || {}).value || '').trim() ||
      ((el('splash-name') || {}).value || '').trim() || savedName();
    return typed || (mode === 'guest' ? 'Guest' : 'You');
  }
  // Host side: never two identical names in a room. A second "Guest"
  // (or second "Gabe") becomes "Guest 2" so turn/score lines are clear.
  function uniqueName(name, taken) {
    var base = String(name || '').trim().slice(0, 24) || 'Guest';
    var lower = taken.map(function (n) { return String(n).toLowerCase(); });
    if (lower.indexOf(base.toLowerCase()) === -1) return base;
    for (var i = 2; i < 10; i++) {
      var cand = (base + ' ' + i).slice(0, 24);
      if (lower.indexOf(cand.toLowerCase()) === -1) return cand;
    }
    return base;
  }
  function turnIdOf(s) {
    if (!s) return null;
    if (typeof s.turn === 'number') return s.players && s.players[s.turn] ? s.players[s.turn].id : null;
    return s.turn;
  }
  function scoreOf(s, p, i) {
    if (!s || !s.scores) return 0;
    if (Array.isArray(s.scores)) {
      var v = s.scores[i];
      return (v && typeof v === 'object') ? (v.score || v.points || 0) : (v || 0);
    }
    return s.scores[p.id] || 0;
  }
  function countOf(s, p, i) {
    if (!s) return 0;
    if (p.handCount != null) return p.handCount;
    if (p.tileCount != null) return p.tileCount;
    if (p.count != null) return p.count;
    var hc = s.handCounts || s.counts;
    if (Array.isArray(hc)) return hc[i] || 0;
    if (hc && typeof hc === 'object') return hc[p.id] || 0;
    if (s.hands) {
      var h = Array.isArray(s.hands) ? s.hands[i] : s.hands[p.id];
      if (Array.isArray(h)) return h.length;
    }
    return 0;
  }
  function boneyardCount(s) {
    if (!s) return 0;
    if (s.boneyardCount != null) return s.boneyardCount;
    if (Array.isArray(s.boneyard)) return s.boneyard.length;
    if (typeof s.boneyard === 'number') return s.boneyard;
    return 0;
  }
  // Normalize full state (host/solo) or public state (guest) to one view.
  function view() {
    var s = (mode === 'guest') ? pub : gs;
    if (!s) return null;
    var players = s.players || [];
    return {
      players: players, board: s.board || [], branch: s.branch || [],
      branchDown: s.branchDown || [],
      centerValue: s.centerValue != null ? s.centerValue : null,
      centerIndex: s.centerIndex != null ? s.centerIndex : null,
      openingLeaderId: s.openingLeaderId || null,
      openingReason: s.openingReason || null,
      openingDouble: s.openingDouble != null ? s.openingDouble : null,
      openingAnyTile: !!s.openingAnyTile,
      lastScore: s.lastScore || null, lastPlay: s.lastPlay || null,
      paused: !!s.paused, pauseRequestedBy: s.pauseRequestedBy || null,
      drawTarget: s.drawTarget || (players.length === 2 ? 9 : players.length === 3 ? 7 : 5),
      phase: s.phase || 'playing',
      turnId: turnIdOf(s), winnerId: s.winnerId || (s.roundResult && s.roundResult.winnerId) || null,
      roundResult: s.roundResult || null, boneyard: boneyardCount(s),
      roundNumber: s.roundNumber || 1,
      matchTarget: s.matchTarget || MATCH_TARGET,
      matchWinnerId: s.matchWinnerId || null,
      leaderId: s.leaderId || null,
      balance: s.balance || { stake: stakePerRound, entries: [] },
      passStreak: s.passStreak || 0,
      lastAction: s.lastAction || null, lastActionBy: s.lastActionBy || null,
      hostLeft: !!s.hostLeft,
      counts: players.map(function (p, i) { return countOf(s, p, i); }),
      scores: players.map(function (p, i) { return scoreOf(s, p, i); }),
      lobby: !!s.lobby
    };
  }
  function endsOf(board, branch, centerValue, branchDown, centerIndex) {
    if (!board.length) return null;
    if (G && G.openEnds) {
      try {
        var e = G.openEnds(board, branch, centerValue, branchDown, centerIndex);
        if (e && e.left != null) return e;
      } catch (err) {}
    }
    return { left: board[0][0], right: board[board.length - 1][1], center: null, down: null, armsOpen: false };
  }
  // Ends each hand tile can play on: {tileIndex: ['left','right']}
  function legalEnds(v) {
    var out = {};
    if (!v || v.turnId !== myId) return out;
    if (v.phase !== 'playing' && v.phase !== 'opening') return out;
    // Deadlock-guard lead as guest: host's public openingAnyTile says
    // any tile may lead (a boneyard count alone cannot prove it).
    if (v.phase === 'opening' && v.openingAnyTile) {
      myHand.forEach(function (t, i) { out[i] = ['center']; });
      return out;
    }
    if (G && G.legalMoves) {
      var hands = {}; hands[myId] = myHand;
      // Host/solo know the boneyard faces, so the guard (yard cannot
      // supply a double) evaluates exactly; guests pass count only.
      var yard = (mode !== 'guest' && gs && Array.isArray(gs.boneyard))
        ? gs.boneyard : { length: v.boneyard || 0 };
      G.legalMoves({ players: v.players, hands: hands, board: v.board,
        branch: v.branch, branchDown: v.branchDown, centerValue: v.centerValue,
        centerIndex: v.centerIndex, openingReason: v.openingReason,
        openingDouble: v.openingDouble, boneyard: yard,
        turn: v.turnId,
        phase: v.phase }, myId).forEach(function (m) { out[m.tileIndex] = m.ends; });
      return out;
    }
    return out;
  }
  // ---------- subtle sound + tile flight (fx.js) ----------
  // Quiet synthesized taps/slides only; no audio files. Mute is
  // persisted and also silences the overtime beep below. Ghost
  // flights are overlays: the real tile is already placed, so
  // reduced-motion / a throttled tab can never strand the game.
  var muted = false;
  try { muted = window.localStorage.getItem('dominoes-muted') === '1'; } catch (e) {}
  function syncSoundBtn() {
    var b = el('sound-btn');
    if (!b) return;
    b.textContent = muted ? 'Sound off' : (beepCtx ? 'Sound on' : 'Sound: tap tile');
    b.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
  function playSound(name) {
    if (muted || !FX || !FX.SOUNDS[name] || !beepCtx) return;
    var spec = FX.SOUNDS[name];
    try {
      if (beepCtx.state === 'suspended') beepCtx.resume();
      var taps = spec.taps || 1;
      for (var k = 0; k < taps; k++) {
        var t0 = beepCtx.currentTime + k * (spec.gap || 0);
        var g = beepCtx.createGain();
        g.gain.setValueAtTime(spec.gain, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + spec.dur);
        g.connect(beepCtx.destination);
        if (spec.kind === 'slide') {
          var len = Math.floor(beepCtx.sampleRate * spec.dur);
          var buf = beepCtx.createBuffer(1, len, beepCtx.sampleRate);
          var data = buf.getChannelData(0);
          for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
          var src = beepCtx.createBufferSource(); src.buffer = buf;
          var bp = beepCtx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
          bp.frequency.setValueAtTime(spec.from, t0);
          bp.frequency.exponentialRampToValueAtTime(spec.to, t0 + spec.dur);
          src.connect(bp); bp.connect(g); src.start(t0);
        } else {
          var o = beepCtx.createOscillator();
          o.type = spec.kind === 'tick' ? 'sine' : 'triangle';
          o.frequency.setValueAtTime(spec.from, t0);
          o.frequency.exponentialRampToValueAtTime(spec.to, t0 + spec.dur);
          o.connect(g); o.start(t0); o.stop(t0 + spec.dur + 0.02);
        }
      }
    } catch (e) {}
  }
  var fxPrevSnap = null, fxPrevAnchors = null, fxFlights = 0;
  function fxSnapshot(v) {
    if (!v || v.lobby) return null;
    var counts = {};
    v.players.forEach(function (p, i) { counts[p.id] = v.counts[i] || 0; });
    return { hand: myHand.slice(),
      boardCount: v.board.length + (v.branch || []).length + (v.branchDown || []).length,
      boneyard: v.boneyard, phase: v.phase, round: v.roundNumber,
      counts: counts, lastPlay: v.lastPlay };
  }
  function rectOf(node) {
    if (!node || !node.getBoundingClientRect) return null;
    var r = node.getBoundingClientRect();
    return r.width > 2 && r.height > 2
      ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  }
  function fxAnchors(v) {
    var a = { boneyard: rectOf(el('boneyard-btn')), hand: {}, opps: {} };
    Array.prototype.forEach.call(document.querySelectorAll('#my-hand button[data-tile]'), function (b) {
      var t = myHand[Number(b.dataset.tile)];
      if (t && FX) a.hand[FX.tileKey(t)] = rectOf(b);
    });
    if (v) {
      var others = v.players.filter(function (p) { return p.id !== myId; });
      Array.prototype.forEach.call(document.querySelectorAll('#opponents .opp'), function (n, i) {
        if (others[i]) a.opps[others[i].id] = rectOf(n);
      });
    }
    return a;
  }
  function flyGhost(from, to, html, ms) {
    if (!from || !to || fxFlights >= 3 || !window.requestAnimationFrame) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var ghost = document.createElement('div');
    ghost.className = 'fx-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.innerHTML = html;
    ghost.style.width = to.w + 'px'; ghost.style.height = to.h + 'px';
    document.body.appendChild(ghost);
    fxFlights++;
    var start = null, done = false;
    function finish() {
      if (done) return; done = true; fxFlights--;
      if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
    }
    setTimeout(finish, ms + 200); // background tab: never linger
    function frame(ts) {
      if (done) return;
      if (start == null) start = ts;
      var t = Math.min(1, (ts - start) / ms);
      var f = FX.flightFrame(t);
      var x = from.x + (to.x - from.x) * f.progress;
      var y = from.y + (to.y - from.y) * f.progress -
        f.lift * Math.min(26, Math.abs(to.y - from.y) * 0.18 + 8);
      var w = from.w + (to.w - from.w) * f.progress;
      var h = from.h + (to.h - from.h) * f.progress;
      ghost.style.transform = 'translate(' + (x + (to.w - w) / 2) + 'px,' +
        (y + (to.h - h) / 2) + 'px) scale(' + (w / to.w * f.scale) + ',' +
        (h / to.h * f.scale) + ') rotate(' + f.rotate + 'deg)';
      ghost.style.opacity = String(0.94 * f.opacity);
      if (t < 1) window.requestAnimationFrame(frame); else finish();
    }
    window.requestAnimationFrame(frame);
  }
  // After a render: diff vs the previous snapshot, fly + tap.
  // Source rects were captured pre-render (hand tile is gone by now);
  // destination rects are measured on the fresh DOM.
  function fxAfterRender(v) {
    var snap = fxSnapshot(v);
    if (!FX || !snap) { fxPrevSnap = snap; return; }
    var events = FX.diffFx(fxPrevSnap, snap, myId);
    var anchors = fxPrevAnchors || {};
    fxPrevSnap = snap;
    events.forEach(function (ev) {
      playSound(FX.soundFor(ev));
      if (ev.type === 'draw') {
        var dest = null;
        Array.prototype.forEach.call(document.querySelectorAll('#my-hand button[data-tile]'), function (b) {
          var t = myHand[Number(b.dataset.tile)];
          if (t && FX.sameTile(t, ev.tile)) dest = rectOf(b);
        });
        flyGhost(anchors.boneyard || rectOf(el('boneyard-btn')), dest,
          tileHtml(ev.tile), FX.FLIGHT_MS.draw);
      } else if (ev.type === 'drawOther') {
        var now = fxAnchors(v);
        flyGhost(anchors.boneyard || rectOf(el('boneyard-btn')), now.opps[ev.by],
          '<span class="facedown fx-back"></span>', FX.FLIGHT_MS.drawOther);
      } else if (ev.type === 'play') {
        var from = ev.mine
          ? (anchors.hand && anchors.hand[FX.tileKey(ev.tile)])
          : (anchors.opps && anchors.opps[ev.by]);
        flyGhost(from, rectOf(document.querySelector('#board .last-played')),
          tileHtml(ev.tile), FX.FLIGHT_MS.play);
      }
    });
  }

  // Turn timer: 60s then beeping (WebAudio) until move or requested pause.
  var secondsLeft = 60, timerKey = '', beepCtx = null, overtime = 0;
  setInterval(function () {
    var v = view();
    if (!v || v.paused || (v.phase !== 'playing' && v.phase !== 'opening')) return;
    var key = v.turnId + '-' + v.board.length + '-' + (v.branch || []).length + '-' + (v.branchDown || []).length + '-' + v.phase;
    if (key !== timerKey) { timerKey = key; secondsLeft = 60; overtime = 0; }
    else if (secondsLeft > 0) secondsLeft -= 1;
    else overtime += 1;
    // AFK guest: 60s timer + 30s grace, then the host plays that one
    // turn for them (bot move) so the party never stalls forever.
    // Host/solo own turn is never auto-played.
    if (overtime >= 30 && mode === 'host' && gs && G && v.turnId !== myId) {
      var tp = v.players.filter(function (x) { return x.id === v.turnId; })[0];
      if (tp && !tp.bot) {
        overtime = 0;
        if (apply(function () { return G.botTakeTurn(gs, v.turnId, Math.random); })) afterHostChange();
      }
    }
    if (secondsLeft === 0 && v.turnId === myId && !muted) { // only your device beeps; mute wins
      try {
        beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
        var o = beepCtx.createOscillator(), g = beepCtx.createGain();
        o.frequency.value = 880; g.gain.value = 0.08;
        o.connect(g); g.connect(beepCtx.destination);
        o.start(); o.stop(beepCtx.currentTime + 0.18);
      } catch (e) {}
    }
    var tl = el('timer-line');
    if (tl) tl.textContent = v.paused ? 'Paused' :
      secondsLeft === 0 ? 'Time!' : secondsLeft + 's';
  }, 1000);

  document.addEventListener('pointerdown', function () {
    try {
      beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (beepCtx.state === 'suspended') beepCtx.resume();
      syncSoundBtn();
    } catch (e) {}
  });
  var PIPS = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function halfHtml(n) { n = Math.max(0, Math.min(12, Math.floor(Number(n) || 0))); // network tile values are numbers, never markup
    if (n > 6) return '<span class="half" aria-label="' + n + '"><span class="num">' + n + '</span></span>';
    var cells = '';
    for (var i = 0; i < 9; i++) {
      cells += (PIPS[n] || []).indexOf(i) !== -1 ? '<span class="dot"></span>' : '<span class="blank"></span>';
    }
    return '<span class="half" aria-label="' + n + '">' + cells + '</span>';
  }
  function tileHtml(t, cls) {
    return '<span class="tile' + (cls ? ' ' + cls : '') + '" role="img" aria-label="' + t[0] + '-' + t[1] + '">' + halfHtml(t[0]) + halfHtml(t[1]) + '</span>';
  }
  // Cross board: spinner in the center, four arms branching off it,
  // tiles 2:1, doubles crosswise. End caps sit at each arm's tip.
  function boardHtml(v, ends, myTurn, legal) {
    var labels = (G && G.endLabels) ? G.endLabels(v.board, v.branch, v.centerValue, v.branchDown, v.centerIndex) : null;
    if (!G || !G.crossLayout || !v.board.length) {
      return '<span id="board-empty">Board is empty</span>';
    }
    // Size from the measured board box (flex remainder), no unit floor
    // that clips arms in landscape: shrink to fit, caps included.
    // boardHtml runs last in renderGame, after hand/chrome heights are
    // final, so this measurement is the real flex remainder — measuring
    // earlier sized tiles for a taller board and clipped them.
    var boardEl = el('board');
    var padX = 16, padY = 16;
    if (boardEl && window.getComputedStyle) {
      var cs = window.getComputedStyle(boardEl);
      padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    }
    var boardW = (boardEl && boardEl.clientWidth > 40 ? boardEl.clientWidth - padX
      : Math.min(window.innerWidth, 1560) - 56);
    var boardH = (boardEl && boardEl.clientHeight > 40 ? boardEl.clientHeight - padY
      : window.innerHeight * 0.36);
    var layout = G.crossLayout(v, { aspect: boardW / Math.max(boardH, 1) });
    var b = layout.bounds;
    var unitCap = boardW >= 1400 ? 84 : boardW >= 900 ? 68 : 54;
    // Margins fit a full ghost tile past each arm tip (2 units long).
    // Bounds include the end caps (crossLayout placed them in free
    // slots), so only a slim breathing margin is needed to auto-fit.
    var unit = Math.max(7, Math.min(unitCap,
      boardW / (b.maxX - b.minX + 0.8), boardH / (b.maxY - b.minY + 0.8)));
    var W = (b.maxX - b.minX + 0.8) * unit;
    var H = (b.maxY - b.minY + 0.8) * unit;
    function px(x) { return (x - b.minX + 0.4) * unit; }
    function py(y) { return (y - b.minY + 0.4) * unit; }
    var tiles = layout.placements.map(function (p) {
      var w = (p.dir === 'h' ? 2 : 1) * unit;
      var h = (p.dir === 'h' ? 1 : 2) * unit;
      var cls = (p.dir === 'v' ? 'vert ' : '') + (p.spinner ? 'spinner ' : '') +
        (v.lastPlay && ((p.tile[0] === v.lastPlay.tile[0] && p.tile[1] === v.lastPlay.tile[1]) ||
          (p.tile[0] === v.lastPlay.tile[1] && p.tile[1] === v.lastPlay.tile[0])) ? 'last-played' : '');
      return '<span class="tile cross-tile ' + cls + '" style="left:' + (px(p.x) - w / 2) +
        'px;top:' + (py(p.y) - h / 2) + 'px;--u:' + unit + 'px" role="img" aria-label="' +
        p.tile[0] + '-' + p.tile[1] + '">' + halfHtml(p.tile[0]) + halfHtml(p.tile[1]) + '</span>';
    }).join('');
    function cap(capRect, value) {
      var end = capRect.end;
      if (value == null) value = v.centerValue; // empty arm: spinner value
      // Cap rect/heading come from crossLayout, which searched for a
      // slot overlapping no tile and no other cap (bent arms snake
      // back beside other arms; shrinking the ghost still overlapped).
      var head = capRect.heading;
      var capW = capRect.w * unit;
      var capH = capRect.h * unit;
      var x = px(capRect.x);
      var y = py(capRect.y);
      var capStyle = 'left:' + x + 'px;top:' + y + 'px;width:' + capW +
        'px;height:' + capH + 'px;min-width:0;min-height:0' +
        ';font-size:' + Math.max(11, Math.min(19, unit * 0.68)) + 'px';
      var arrow = head === 'left' ? '←' : head === 'right' ? '→'
        : head === 'up' ? '↑' : '↓';
      // Pulse only ends you can use: selected tile's, else any playable.
      var usable = myTurn && legal && (selected != null
        ? (legal[selected] || []).indexOf(end) !== -1
        : Object.keys(legal).some(function (k) { return legal[k].indexOf(end) !== -1; }));
      return '<button type="button" class="end-cap cross-cap' + (usable ? ' active' : '') +
        '" data-end="' + end + '" style="' + capStyle +
        '" aria-label="Play on the ' + end + ' end, match ' + value + '">' +
        arrow + ' ' + value + '</button>';
    }
    var capValues = { left: ends.left, right: ends.right,
      center: ends.center, down: ends.down };
    var caps = (layout.caps || []).filter(function (c) {
      return v.centerValue != null || (c.end !== 'center' && c.end !== 'down');
    }).map(function (c) { return cap(c, capValues[c.end]); }).join('');
    return '<div class="cross" style="width:' + W + 'px;height:' + H + 'px">' + tiles + caps + '</div>';
  }

  // State for G.openingLine, including the leader's hand when this
  // device may know it (host/solo full state, or my own hand as guest)
  // so the deadlock guard can say "lead any tile" instead of "a double".
  function openingState(v) {
    var leaderHand = null;
    if (mode !== 'guest' && gs && gs.hands && gs.hands[v.turnId]) {
      leaderHand = gs.hands[v.turnId];
    } else if (v.turnId === myId) {
      leaderHand = myHand;
    }
    return { phase: v.phase, turn: v.turnId, players: v.players,
      openingReason: v.openingReason, openingDouble: v.openingDouble,
      openingAnyTile: v.openingAnyTile,
      leaderHand: leaderHand, boneyardCount: v.boneyard,
      boneyard: (mode !== 'guest' && gs && Array.isArray(gs.boneyard))
        ? gs.boneyard : null };
  }
  function renderGame() {
    var v = view();
    document.body.classList.toggle('playing', !!mode);
    document.body.classList.toggle('my-turn', !!(mode && v && (v.phase === 'playing' || v.phase === 'opening') && v.turnId === myId));
    document.body.classList.toggle('opening', !!(mode && v && (v.phase === 'opening' || v.phase === 'drawing')));
    document.body.classList.toggle('lobby', !!(mode && v && v.lobby));
    el('game').hidden = !mode;
    if (!mode) return;
    if (!v) { // guest waiting for host / room not found yet
      el('turn-line').textContent = 'Joining ' + (roomCode || '') + '…';
      el('opponents').innerHTML = '';
      el('board').innerHTML = '<span id="board-empty">Waiting for the host…<br>Check the code if this takes long.</span>';
      el('my-hand').innerHTML = '';
      el('boneyard-line').textContent = ''; el('hint-line').textContent = '';
      el('score-line').textContent = ''; el('round-over').hidden = true;
      el('lobby-controls').hidden = true; el('end-choice').hidden = true;
      el('room-invite').hidden = true; el('lobby-share').hidden = true;
      el('hand-head').hidden = true; el('my-hand').hidden = true;
      el('draw-tile').hidden = true; el('pass-turn').hidden = true; el('next-round').hidden = true;
      return;
    }
    el('my-hand').hidden = false;
    var me = v.players.filter(function (p) { return p.id === myId; })[0];
    var turnPlayer = v.players.filter(function (p) { return p.id === v.turnId; })[0];
    // Opponents: name + face-down tiles only, never faces.
    // Star only a unique points leader / match winner, never 0-0/tie.
    var leaderIdx = -1;
    if (v.matchWinnerId) leaderIdx = v.players.map(function (p) { return p.id; }).indexOf(v.matchWinnerId);
    else if (v.players.length) {
      var topScore = Math.max.apply(null, v.scores);
      var uniqueLeader = topScore > 0 && v.scores.filter(function (s) { return s === topScore; }).length === 1;
      if (uniqueLeader) leaderIdx = v.scores.indexOf(topScore);
    }
    el('opponents').innerHTML = v.players.map(function (p, i) {
      if (p.id === myId) return '';
      var backs = '';
      for (var k = 0; k < v.counts[i]; k++) backs += '<span class="facedown"></span>';
      return '<div class="opp' + (p.id === v.turnId && (v.phase === 'playing' || v.phase === 'opening') ? ' turn' : '') + '">' +
        '<span class="avatar" aria-hidden="true">' + esc(String(p.name || '?').slice(0, 1).toUpperCase()) + '</span>' +
        '<div class="opp-name"><span class="opp-who">' + (i === leaderIdx ? '<span class="opp-star">★ </span>' : '') + esc(p.name) +
        '</span><span class="opp-pts">' + (v.scores[i] || 0) + 'pts</span>' +
        '<span class="opp-count">×' + (v.counts[i] || 0) + '</span></div>' +
        '<div class="opp-tiles">' + backs + '</div>' +
        (p.bot ? '' : '<div class="opp-mod"><button type="button" data-mod-block="' + esc(p.id) + '" data-mod-name="' + esc(p.name) + '">Block</button> <button type="button" data-mod-report="' + esc(p.id) + '" data-mod-name="' + esc(p.name) + '">Report</button></div>') +
        '</div>';
    }).join('');
    el('opponents').querySelectorAll('[data-mod-block],[data-mod-report]').forEach(function (b) {
      b.onclick = function () {
        var person = { id: b.getAttribute('data-mod-block') || b.getAttribute('data-mod-report'), name: b.getAttribute('data-mod-name') || 'Player' };
        try {
          var blocked = JSON.parse(window.localStorage.getItem('dominoes-blocked-v1') || '[]');
          if (!Array.isArray(blocked)) blocked = [];
          var key = String(person.name).trim().toLowerCase();
          if (!blocked.some(function (x) { return x.nameKey === key; })) blocked.push({ name: person.name, nameKey: key, id: person.id, ts: Date.now() });
          window.localStorage.setItem('dominoes-blocked-v1', JSON.stringify(blocked.slice(-200)));
        } catch (e) {}
        if (b.hasAttribute('data-mod-report')) {
          window.open('support.html?report=1&name=' + encodeURIComponent(person.name) + '&id=' + encodeURIComponent(person.id || '') + '&context=room&ts=' + encodeURIComponent(new Date().toISOString()), '_blank');
          el('net-status').textContent = 'Blocked. Finish and send the report that opened — sent reports are reviewed within 24 hours.';
        } else {
          el('net-status').textContent = person.name + ' blocked on this device.';
        }
      };
    });
    var isSpectator = mode === 'guest' && !v.lobby &&
      ((myId && !me) || guestNotice === 'spectating');
    if (guestNotice === 'full') {
      el('turn-line').textContent = 'Room full — 4 players already';
    } else if (v.phase === 'closed' || v.hostLeft) {
      el('turn-line').textContent = 'Host left — tap Leave game';
    } else if (v.lobby) {
      var hostP = v.players[0];
      el('turn-line').textContent = mode === 'guest'
        ? 'Waiting for host' + (hostP && hostP.name && hostP.name !== 'You' ? ' ' + hostP.name : '') + ' to start'
        : 'Room ' + roomCode + ' — waiting to start';
    } else if (v.phase === 'roundOver' || v.phase === 'matchOver') {
      el('turn-line').textContent = (G && G.roundBanner)
        ? G.roundBanner(v, myId) : 'Round over';
    } else if (v.phase === 'drawing') {
      el('turn-line').textContent = 'Draw your dominoes';
    } else if (v.phase === 'opening' || v.openingReason === 'redeal') {
      el('turn-line').textContent = (G && G.openingLine)
        ? G.openingLine(openingState(v), myId)
        : 'Highest double starts';
    } else if (v.turnId === myId) {
      el('turn-line').textContent = 'Your turn';
    } else {
      el('turn-line').textContent = (turnPlayer ? turnPlayer.name : '…') + "'s turn";
    }
    var ends = endsOf(v.board, v.branch, v.centerValue, v.branchDown, v.centerIndex);
    var legal = legalEnds(v);
    var myTurn = (v.phase === 'playing' || v.phase === 'opening') && v.turnId === myId;
    var yardBacks = '';
    for (var yk = 0; yk < Math.min(v.boneyard, 4); yk++) yardBacks += '<span class="facedown"></span>';
    el('boneyard-line').innerHTML = v.lobby ? v.players.length + ' in the room' :
      '<button type="button" id="boneyard-btn" class="boneyard-btn' + ((v.phase === 'drawing' && myHand.length < v.drawTarget) || (myTurn && !Object.keys(legal).length && v.boneyard > 0) ? ' live' : '') + '">' + yardBacks +
      '<span>Boneyard ' + v.boneyard +
      (v.phase === 'drawing' ? ' · draw ' + myHand.length + '/' + v.drawTarget
        : ((v.phase === 'playing' || v.phase === 'opening') && v.turnId === myId && !Object.keys(legal).length && v.boneyard > 0)
          ? ' · tap to draw' : '') +
      '</span></button>';
    var bb = el('boneyard-btn');
    if (bb) bb.addEventListener('click', function () {
      if (v.phase === 'drawing') doAction('drawOwn');
      else if ((v.phase === 'playing' || v.phase === 'opening') && v.turnId === myId && !Object.keys(legalEnds(view())).length) doAction('draw');
    });
    el('timer-line').textContent = (v.phase === 'playing' || v.phase === 'opening')
      ? (v.paused ? 'Paused' : secondsLeft + 's') : '';
    el('pause-btn').hidden = !(v.phase === 'playing' || v.phase === 'opening');
    el('pause-btn').textContent = v.paused ? 'Resume' : 'Pause';
    el('hint-line').textContent = guestNotice === 'full'
      ? 'Tap Leave game, then join a different room.'
      : isSpectator
      ? 'You are watching — game already started. You will be dealt in next round.'
      : (G && G.turnHint && !v.lobby)
      ? G.turnHint(v.board, Object.keys(legal).map(function (k) {
          return { tileIndex: Number(k), tile: myHand[Number(k)] };
        }),
          { isMyTurn: myTurn, phase: v.phase, boneyardCount: v.boneyard,
            branch: v.branch, branchDown: v.branchDown, centerValue: v.centerValue,
            centerIndex: v.centerIndex, openingReason: v.openingReason,
            openingDouble: v.openingDouble,
            handCount: myHand.length, drawTarget: v.drawTarget })
      : '';
    el('score-line').textContent = (!v.lobby && G) ? [
      v.lastAction === 'pass' && v.lastActionBy
        ? (v.lastActionBy === myId ? 'You passed'
          : ((v.players.filter(function (p) { return p.id === v.lastActionBy; })[0] || {}).name || 'Player') + ' passed')
        : (G.lastPlayLine ? G.lastPlayLine(v, myId) : ''),
      (G.scoreLine ? G.scoreLine(v) : '')].filter(Boolean).join(' · ') : '';
    el('mode-line').textContent = 'FIVES to ' + v.matchTarget;
    // Round over
    var ro = el('round-over');
    if ((v.phase === 'roundOver' || v.phase === 'matchOver') && !v.lobby) {
      ro.hidden = false;
      ro.textContent = ((G && G.roundBanner) ? G.roundBanner(v, myId) : 'Round over') +
        (mode === 'guest'
          ? (v.phase === 'matchOver' ? ' · Host starts the new match' : ' · Host starts next round')
          : '');
    } else ro.hidden = true;
    el('next-round').hidden = !((v.phase === 'roundOver' || v.phase === 'matchOver') && mode !== 'guest');
    el('next-round').textContent = v.phase === 'matchOver'
      ? 'New match (first to ' + v.matchTarget + ')' : 'Next round';
    el('hand-head').hidden = !!v.lobby || guestNotice === 'full';
    el('my-hand').hidden = guestNotice === 'full';
    el('room-invite').hidden = !(v.lobby && mode === 'host');
    el('lobby-share').hidden = !(v.lobby && mode === 'host');
    el('lobby-controls').hidden = !(v.lobby && mode === 'host' && v.phase !== 'playing' && v.phase !== 'roundOver');
    if (mode === 'host' && v.lobby) {
      el('start-party').disabled = v.players.length < 2;
      el('start-party').textContent = v.players.length < 2
        ? 'Start — add a friend or bot' : 'Start game';
      el('add-bot').disabled = v.players.length >= 4;
      el('add-bot').textContent = v.players.length >= 4 ? 'Room full (4)' : 'Add bot';
    }
    // My hand (legal computed above for the hint)
    el('my-hand').innerHTML = myHand.map(function (t, i) {
      var cls = 'tile-btn' + (legal[i] ? ' legal' : '') + (selected === i ? ' selected' : '');
      return '<button type="button" class="' + cls + '" data-tile="' + i + '" aria-label="Tile ' + t[0] + '-' + t[1] + '">' + tileHtml(t) + '</button>';
    }).join('') || '<span class="note">' + (isSpectator ? 'Watching this round.' : 'No tiles in hand yet.') + '</span>';
    var selEnds = selected != null ? legal[selected] : null;
    el('end-choice').hidden = !(selEnds && selEnds.length > 1);
    if (ends) {
      el('play-left').hidden = !(selEnds && selEnds.indexOf('left') !== -1);
      el('play-center').hidden = !(selEnds && selEnds.indexOf('center') !== -1);
      el('play-down').hidden = !(selEnds && selEnds.indexOf('down') !== -1);
      el('play-right').hidden = !(selEnds && selEnds.indexOf('right') !== -1);
      el('play-left').textContent = '← Left ' + ends.left;
      el('play-center').textContent = '↑ Up ' + ends.center;
      el('play-down').textContent = '↓ Down ' + ends.down;
      el('play-right').textContent = 'Right ' + ends.right + ' →';
    }
    var meIdx = v.players.map(function (p) { return p.id; }).indexOf(myId);
    el('hand-title').textContent = isSpectator ? 'Watching'
      : 'Your hand' + (meIdx >= 0 ? ' · ' + v.scores[meIdx] + 'pts' : '');
    var wide = window.innerWidth >= 900;
    var landscapePhone = window.innerWidth > window.innerHeight && window.innerHeight < 540;
    // >9 tiles -> 2 rows; tile size from the per-row count, no floor
    // that pushes drawn-up hands off-screen.
    // Fan rack: one row always. Tile size is fixed by tier (44x88
    // portrait, 80x40 landscape); past what fits, tiles overlap
    // (negative margin) instead of wrapping or clipping. Playable /
    // selected tiles sit above neighbours (z-index in CSS).
    var hhCap = wide
      ? (window.innerWidth >= 1600 ? 64 : window.innerWidth >= 1200 ? 56 : 50)
      : landscapePhone ? 36 : 44;
    var avail = (el('my-hand').clientWidth > 40 ? el('my-hand').clientWidth : Math.min(window.innerWidth, wide ? 1560 : 640) - 36) - 4;
    var n = Math.max(myHand.length, 1);
    // No fan overlap: shrink tiles so the whole hand fits one row
    // with gaps (9-11 tile hands overlapped each other before).
    var gap = n > 12 ? 3 : 6;
    var hh = Math.max(14, Math.min(hhCap,
      Math.floor((avail - (n - 1) * gap) / (landscapePhone ? 2 * n : n))));
    var tileW = landscapePhone ? hh * 2 : hh;
    var step = tileW + gap;
    el('my-hand').style.setProperty('--hh', hh + 'px');
    el('my-hand').style.setProperty('--fan-margin', Math.round(step - tileW) + 'px');
    // No hand-length condition: an empty-hand opening leader still
    // needs Draw/Pass (pass hands the lead on) instead of a dead UI.
    var stuck = (v.phase === 'playing' || v.phase === 'opening') && v.turnId === myId && !Object.keys(legal).length;
    el('draw-tile').hidden = !(stuck && v.boneyard > 0);
    el('pass-turn').hidden = !(stuck && v.boneyard === 0);
    if (me && mode !== 'guest' && gs && G && G.handFor) { /* hand already synced */ }
    // Board last: boardHtml measures the board's flex remainder, which
    // is only final once hand size and chrome above/below are set.
    el('board').innerHTML = v.board.length ? boardHtml(v, ends, myTurn, legal)
      : '<span id="board-empty">' + (v.lobby ? (mode === 'guest' ? 'Waiting for host' + (v.players[0] && v.players[0].name && v.players[0].name !== 'You' ? ' ' + esc(v.players[0].name) : '') + ' to start…' : 'Text your friend the link, then Start game.') : 'First tile goes here.') + '</span>';
  }

  function syncMyHand() {
    if (mode !== 'guest' && gs && G && G.handFor) {
      try { myHand = G.handFor(gs, myId) || []; } catch (e) { myHand = []; }
    }
  }
  // Apply a DominoGame transition, tolerating return-shape variations.
  function apply(fn) {
    try {
      var r = fn();
      if (!r) return false;
      if (r.error) return false;
      var next = r.state || r;
      if (next === gs) return false;
      gs = next; return true;
    } catch (e) { return false; }
  }
  function afterHostChange() {
    selected = null; syncMyHand(); renderGame();
    if (mode === 'host') broadcast();
    scheduleBots();
  }
  function scheduleBots() {
    if (botTimer || mode === 'guest' || !gs || !G) return;
    var v = view();
    if (!v) return;
    if (v.phase === 'drawing') {
      var bot = v.players.filter(function (p, i) { return p.bot && v.counts[i] < v.drawTarget; })[0];
      if (!bot) return;
      botTimer = setTimeout(function () {
        botTimer = null;
        if (apply(function () { return G.drawOwn(gs, bot.id); })) afterHostChange();
        else scheduleBots();
      }, 350);
      return;
    }
    if (v.phase !== 'playing' && v.phase !== 'opening') return;
    if (v.paused) return;
    var turnPlayer = v.players.filter(function (p) { return p.id === v.turnId; })[0];
    if (!turnPlayer || !turnPlayer.bot) return;
    botTimer = setTimeout(function () {
      botTimer = null;
      if (apply(function () { return G.botTakeTurn(gs, v.turnId, Math.random); })) afterHostChange();
      else scheduleBots();
    }, 700);
  }
  function doAction(type, tileIndex, end) {
    if (mode === 'guest') {
      selected = null;
      if (net && topics) net.publish(topics.action, { type: type, token: myToken,
        id: myToken + '-' + (++actionSeq) + '-' + Date.now(),
        tileIndex: tileIndex, end: end,
        fromId: type === 'settleBalance' ? tileIndex : undefined,
        toId: type === 'settleBalance' ? end : undefined });
      renderGame();
      return;
    }
    var ok = false;
    if (type === 'play') ok = apply(function () { return G.playTile(gs, myId, tileIndex, end); });
    else if (type === 'draw') ok = apply(function () { return G.drawTile(gs, myId); });
    else if (type === 'drawOwn') ok = apply(function () { return G.drawOwn(gs, myId); });
    else if (type === 'pause') ok = apply(function () { return G.togglePause(gs, myId); });
    else if (type === 'pass') ok = apply(function () { return G.passTurn(gs, myId); });
    else if (type === 'settleBalance') ok = apply(function () { return G.settleBalance(gs, tileIndex, end); });
    if (ok) afterHostChange(); else { selected = null; renderGame(); }
  }

  // ---------- net ----------
  function brokerUrl() {
    if (!N || !N.BROKERS || !N.BROKERS.length) return undefined;
    var b = N.BROKERS[0];
    return typeof b === 'string' ? b : (b && b.url);
  }
  function parseMsg(msg) {
    var m = msg;
    if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { return null; } }
    if (m && typeof m === 'object' && m.payload != null && m.type == null && !m.players && !m.hand) {
      return parseMsg(m.payload);
    }
    return m;
  }
  var resyncOnReconnect = null; // set by host/guest; run after a drop
  function connectNet(onReady) {
    resyncOnReconnect = null;
    net = N.createNet({
      url: brokerUrl(),
      onStatus: function (s) { el('net-status').textContent = 'Room: ' + s; },
      onReconnect: function () { if (resyncOnReconnect) resyncOnReconnect(); }
    });
    var r;
    try { r = net.connect(); } catch (e) { r = null; }
    if (r && typeof r.then === 'function') r.then(onReady, onReady);
    else onReady();
  }
  function broadcast() {
    if (!net || !topics || !gs) return;
    var p;
    try { p = G.publicState(gs); } catch (e) { p = null; }
    if (p) net.publish(topics.public, p);
    Object.keys(tokenToPlayer).forEach(function (token) {
      var pid = tokenToPlayer[token];
      var hand = [];
      try { hand = G.handFor(gs, pid) || []; } catch (e) {}
      net.publish(topics.hand(token), { token: token, playerId: pid, hand: hand });
    });
  }
  function broadcastLobby() {
    if (!net || !topics) return;
    net.publish(topics.public, {
      lobby: true, phase: 'lobby', board: [], turn: null, boneyardCount: 0,
      players: lobbyPlayers.map(function (p) { return { id: p.id, name: p.name, bot: !!p.bot, handCount: 0 }; }),
      scores: lobbyPlayers.map(function () { return 0; }),
      matchTarget: MATCH_TARGET, balance: { stake: stakePerRound, entries: [] }
    });
  }
  function leaveGame() {
    // Tell the room before closing (publish is synchronous when
    // connected): host leaving closes the room for guests instead of
    // stranding them; guest leaving frees the seat / hands it to a bot.
    if (net && topics && mode === 'host') {
      net.publish(topics.public, {
        lobby: false, phase: 'closed', hostLeft: true, board: [],
        branch: [], branchDown: [], centerValue: null, centerIndex: null,
        players: lobbyPlayers, counts: {}, scores: {}, turn: null,
        boneyardCount: 0, matchTarget: MATCH_TARGET,
        balance: { stake: stakePerRound, entries: [] }
      });
      // Clear any retained state/hands left by older builds.
      net.publish(topics.public, null, { retain: true });
      Object.keys(tokenToPlayer).forEach(function (t) {
        net.publish(topics.hand(t), null, { retain: true });
      });
    } else if (net && topics && mode === 'guest' && myToken) {
      net.publish(topics.action, { type: 'leave', token: myToken,
        id: myToken + '-leave-' + Date.now() });
    }
    joinRetries.forEach(clearTimeout); joinRetries = [];
    document.body.classList.remove('joining');
    if (botTimer) { clearTimeout(botTimer); botTimer = null; }
    if (net) { try { net.close(); } catch (e) {} net = null; }
    resyncOnReconnect = null;
    mode = null; gs = null; pub = null; myHand = []; myId = null;
    fxPrevSnap = null; fxPrevAnchors = null;
    topics = null; myToken = null; tokenToPlayer = {}; nextGuestSeq = 1; lobbyPlayers = []; spectators = []; guestNotice = null; selected = null; seenActionIds = {};
    el('room-invite').hidden = true; el('room-code').hidden = true; el('room-qr').hidden = true; el('share-room').hidden = true; el('copy-room').hidden = true; el('lobby-share').hidden = true; el('share-feedback').textContent = ''; el('room-qr-note').hidden = true; el('net-status').textContent = '';
    renderGame();
  }
  function showRoomCode(code) {
    var c = el('room-code');
    c.hidden = false;
    c.textContent = code.length === 6 ? code.slice(0, 3) + '-' + code.slice(3) : code;
    // Viral party flow: QR opens the WEB game — no Expo, no install.
    var link = window.location.origin + window.location.pathname + '?join=' + code;
    var qr = el('room-qr'), share = el('share-room');
    if (window.QR) { qr.src = window.QR.qrBmpDataUri(link); qr.hidden = false; el('room-qr-note').hidden = false; }
    share.hidden = false;
    el('copy-room').hidden = false;
    el('lobby-share').hidden = false;
    var msg = 'Play dominoes with me: ' + link;
    var feedback = function (text) {
      el('share-feedback').textContent = text;
      el('net-status').textContent = text;
    };
    var doShare = function () {
      if (navigator.share) {
        navigator.share({ title: 'Dominoes', text: 'Play dominoes with me:', url: link })
          .catch(function () { /* user cancelled the share sheet */ });
      } else {
        // No share sheet (most desktop browsers): open the texting app
        // with the invite prefilled; Copy link sits beside it.
        window.location.href = 'sms:?&body=' + encodeURIComponent(msg);
      }
    };
    var doCopy = function (btn) {
      var done = function () {
        feedback('Link copied — text it to your friend.');
        if (btn) { var was = btn.textContent; btn.textContent = 'Copied!'; setTimeout(function () { btn.textContent = was; }, 2000); }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(msg).then(done, function () { feedback(msg); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = msg; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { feedback(msg); }
        document.body.removeChild(ta);
      }
    };
    share.onclick = doShare;
    el('share-room-lobby').onclick = doShare;
    el('copy-room').onclick = function () { doCopy(el('copy-room')); };
    el('copy-room-lobby').onclick = function () { doCopy(el('copy-room-lobby')); };
  }

  function startSolo() {
    var typedName = myName(); if (typedName !== 'Guest' && typedName !== 'You') setName(typedName);
    if (!G) return;
    leaveGame();
    mode = 'solo';
    var players = [{ id: 'you', name: myName(), bot: false }];
    for (var i = 1; i <= botCount; i++) players.push({ id: 'bot' + i, name: 'Bot ' + i, bot: true });
    myId = 'you';
    gs = G.dealGame(players, Math.random, { setSize: setSize, stakePerRound: stakePerRound, matchTarget: MATCH_TARGET });
    el('join-error').textContent = '';
    afterHostChange();
    window.scrollTo(0, 0);
  }
  function createParty() {
    var typedName = myName(); if (typedName !== 'Guest' && typedName !== 'You') setName(typedName);
    if (!G || !N) return;
    leaveGame();
    mode = 'host';
    roomCode = L.genRoomCode();
    topics = N.topicsFor(roomCode);
    myId = 'host';
    lobbyPlayers = [{ id: 'host', name: myName(), bot: false }];
    showRoomCode(roomCode);
    el('join-error').textContent = '';
    pub = null; gs = null;
    // Lobby view reuses game section via a lobby-shaped gs stand-in.
    gs = { lobby: true, players: lobbyPlayers, board: [], turn: null, phase: 'lobby', scores: [0], boneyardCount: 0,
      matchTarget: MATCH_TARGET, balance: { stake: stakePerRound, entries: [] } };
    renderGame();
    connectNet(function () {
      net.subscribe(topics.join, function (msg) {
        var m = parseMsg(msg);
        if (!m || !m.token) return;
        var pid = tokenToPlayer[m.token];
        if (pid) {
          // Guest join retry: broker retain is unreliable, re-send.
          if (gs && gs.lobby) {
            broadcastLobby();
            net.publish(topics.hand(m.token), { token: m.token, playerId: pid, hand: [] });
          } else {
            broadcast();
            if (spectators.some(function (x) { return x.id === pid; })) {
              net.publish(topics.hand(m.token), { token: m.token, playerId: pid, hand: [], notice: 'spectating' });
            }
          }
          return;
        }
        if (gs && gs.lobby && lobbyPlayers.length >= 4) {
          // Room full: tell them plainly, never deal a 5-player game.
          broadcastLobby();
          net.publish(topics.hand(m.token), { token: m.token, playerId: null, hand: [], notice: 'full' });
          return;
        }
        if (gs && !gs.lobby && gs.players.length + spectators.length >= 4) {
          broadcast();
          net.publish(topics.hand(m.token), { token: m.token, playerId: null, hand: [], notice: 'full' });
          return;
        }
        pid = 'guest' + (nextGuestSeq++); // never reuse a departed guest's id
        tokenToPlayer[m.token] = pid;
        if (gs && gs.lobby) {
          lobbyPlayers.push({ id: pid, name: uniqueName(m.name, lobbyPlayers.map(function (p) { return p.name; })), bot: false });
          gs.players = lobbyPlayers;
          gs.scores = lobbyPlayers.map(function () { return 0; });
          renderGame(); broadcastLobby();
          net.publish(topics.hand(m.token), { token: m.token, playerId: pid, hand: [] });
        } else {
          // Mid-game joiner watches this round, dealt in next round.
          spectators.push({ id: pid, name: uniqueName(m.name,
            gs.players.concat(spectators).map(function (x) { return x.name; })), bot: false });
          broadcast();
          net.publish(topics.hand(m.token), { token: m.token, playerId: pid, hand: [], notice: 'spectating' });
        }
      });
      net.subscribe(topics.action, function (msg) {
        var m = parseMsg(msg);
        if (!m || !m.token || !gs) return;
        var pid = tokenToPlayer[m.token];
        if (!pid) return;
        if (m.id) { if (seenActionIds[m.id]) return; seenActionIds[m.id] = 1; }
        if (m.type === 'leave') {
          delete tokenToPlayer[m.token];
          spectators = spectators.filter(function (x) { return x.id !== pid; });
          if (gs.lobby) {
            lobbyPlayers = lobbyPlayers.filter(function (p) { return p.id !== pid; });
            gs.players = lobbyPlayers;
            gs.scores = lobbyPlayers.map(function () { return 0; });
            renderGame(); broadcastLobby();
          } else {
            gs = Object.assign({}, gs, { players: gs.players.map(function (p) {
              return p.id === pid
                ? Object.assign({}, p, { bot: true, name: p.name + ' (bot)' }) : p;
            }) });
            afterHostChange();
          }
          return;
        }
        if (gs.lobby) return;
        if (turnIdOf(gs) !== pid && m.type !== 'drawOwn' && m.type !== 'pause' && m.type !== 'settleBalance') return;
        var ok = false;
        if (m.type === 'play') ok = apply(function () { return G.playTile(gs, pid, m.tileIndex, m.end); });
        else if (m.type === 'draw') ok = apply(function () { return G.drawTile(gs, pid); });
        else if (m.type === 'drawOwn') ok = apply(function () { return G.drawOwn(gs, pid); });
        else if (m.type === 'pause') ok = apply(function () { return G.togglePause(gs, pid); });
        else if (m.type === 'pass') ok = apply(function () { return G.passTurn(gs, pid); });
        else if (m.type === 'settleBalance') ok = apply(function () { return G.settleBalance(gs, m.fromId || m.tileIndex, m.toId || m.end); });
        if (ok) afterHostChange();
      });
      // Resync after a drop: re-send lobby/game state + hands.
      resyncOnReconnect = function () {
        if (mode !== 'host') return;
        if (gs && gs.lobby) broadcastLobby(); else broadcast();
      };
      broadcastLobby();
    });
    window.scrollTo(0, 0);
  }
  function joinParty() {
    var typedName = myName(); if (typedName !== 'Guest' && typedName !== 'You') setName(typedName);
    if (!N) return;
    var code = L.normalizeRoomCode(el('join-code').value);
    if (!code) { el('join-error').textContent = 'Codes are 6 letters (older 4-letter codes still work).'; return; }
    leaveGame();
    mode = 'guest'; roomCode = code; guestNotice = null;
    topics = N.topicsFor(code);
    // Persist token per room: reload/rejoin is same player, not a duplicate.
    try { myToken = window.localStorage.getItem('dominoes-token-' + code) || ''; } catch (e) { myToken = ''; }
    if (!myToken || myToken.length < 32) { myToken = N.randomToken(); /* rotate old Math.random tokens */ try { window.localStorage.setItem('dominoes-token-' + code, myToken); } catch (e) {} }
    showRoomCode(code);
    el('join-error').textContent = '';
    renderGame();
    joinRetries.push(setTimeout(function () {
      if (mode === 'guest' && !pub) {
        el('turn-line').textContent = 'No room ' + code + ' found';
        el('board').innerHTML = '<span id="board-empty">Check the code. Tap Leave game, then join again.</span>';
        el('join-error').textContent = 'No room ' + code + ' found.';
      }
    }, 12000));
    connectNet(function () {
      net.subscribe(topics.public, function (msg) {
        var m = parseMsg(msg);
        if (!m || !m.players) return;
        pub = m;
        // Learn my player id from the hand message; until then match by name.
        renderGame();
      });
      net.subscribe(topics.hand(myToken), function (msg) {
        var m = parseMsg(msg);
        if (!m) return;
        if (m.playerId) myId = m.playerId;
        if (m.notice) guestNotice = m.notice;
        if (Array.isArray(m.hand)) myHand = m.hand;
        if (myHand.length) guestNotice = null;
        selected = null;
        renderGame();
      });
      var announce = function () {
        if (net && mode === 'guest') net.publish(topics.join, { token: myToken, name: myName() });
      };
      // Resync after a drop: re-send join; host re-publishes state+hand.
      resyncOnReconnect = announce;
      announce();
      [1500, 4000, 9000].forEach(function (ms) { joinRetries.push(setTimeout(announce, ms)); });
    });
    window.scrollTo(0, 0);
  }

  // ---------- demo: mid-game solo vs bot for screenshots ----------
  function seededRand(seed) {
    var s = seed;
    return function () { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  }
  function startDemo() {
    mode = 'solo'; myId = 'you'; var sm=/[?&]set=(6|9|12)\b/.exec(window.location.search); if(sm) setSize=Number(sm[1]);
    el('play-name').value = 'You';
    if (!G) { // vendored game.js absent: static mid-game view, no crash
      gs = {
        players: [{ id: 'you', name: 'You', bot: false }, { id: 'bot1', name: 'Bot 1', bot: true }],
        board: [[6, 6], [6, 3], [3, 5], [5, 5], [5, 2], [2, 4]],
        branch: [], branchDown: [], centerValue: 6, centerIndex: 0,
        turn: 'you', phase: 'playing', scores: [35, 20], boneyardCount: 10,
        handCounts: [5, 6]
      };
      myHand = [[4, 1], [6, 0], [3, 3], [2, 2], [5, 1]];
      renderGame();
      return;
    }
    for (var seed = 1; seed < 200; seed++) {
      var rand = seededRand(seed * 7919);
      var s = G.dealGame([{ id: 'you', name: 'You', bot: false }, { id: 'bot1', name: 'Bot 1', bot: true }], rand, { setSize: setSize });
      s = G.botDrawHand(s, 'you'); s = G.botDrawHand(s, 'bot1');
      var guard = 0;
      while (s && s.board && s.board.length + (s.branch || []).length + (s.branchDown || []).length < 9 &&
             (s.phase === 'playing' || s.phase === 'opening') && guard++ < 60) {
        var pid = turnIdOf(s), moved = false;
        try {
          var r = G.botTakeTurn(s, pid, rand);
          if (r && r !== s) { s = r.state || r; moved = true; }
        } catch (e) {}
        if (!moved) {
          try {
            var r2 = boneyardCount(s) > 0 ? G.drawTile(s, pid) : G.passTurn(s, pid);
            if (r2 && r2 !== s) s = r2.state || r2; else break;
          } catch (e) { break; }
        }
      }
      if (!s || s.phase !== 'playing' || !s.board || s.board.length + (s.branch || []).length + (s.branchDown || []).length < 7) continue;
      if (turnIdOf(s) === 'bot1') {
        try { var rb = G.botTakeTurn(s, 'bot1', rand); if (rb && rb !== s) s = rb.state || rb; } catch (e) {}
      }
      if (s.phase !== 'playing' || turnIdOf(s) !== 'you') continue;
      gs = s; syncMyHand();
      var demoLegal = Object.keys(legalEnds(view())).length;
      var demoEnds = endsOf(s.board, s.branch, s.centerValue, s.branchDown, s.centerIndex);
      if (demoLegal && demoLegal < myHand.length && demoEnds && demoEnds.armsOpen && demoEnds.left !== demoEnds.right && (s.branch||[]).length && (s.branchDown||[]).length) { renderGame(); return; }
    }
    gs = G.dealGame([{ id: 'you', name: 'You', bot: false }, { id: 'bot1', name: 'Bot 1', bot: true }], seededRand(42));
    syncMyHand(); renderGame();
  }

  // ---------- events ----------
  el('bot-picker').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-bots]');
    if (!btn) return;
    botCount = Number(btn.dataset.bots);
    Array.prototype.forEach.call(el('bot-picker').children, function (b) {
      b.className = Number(b.dataset.bots) === botCount ? 'gold' : 'out';
    });
  });
  el('set-picker').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-set]'); if (!btn) return;
    setSize = Number(btn.dataset.set);
    Array.prototype.forEach.call(el('set-picker').children, function (b) {
      b.className = Number(b.dataset.set) === setSize ? 'gold' : 'out';
    });
  });
  var stakePicker = el('stake-picker');
  if (stakePicker) stakePicker.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-stake]');
    if (!btn) return;
    stakePerRound = Number(btn.dataset.stake);
    Array.prototype.forEach.call(stakePicker.children, function (b) {
      b.className = Number(b.dataset.stake) === stakePerRound ? 'gold' : 'out';
    });
  });
  el('solo-start').addEventListener('click', function () { startSolo(); });
  el('join-toggle').addEventListener('click', function () {
    var p = el('join-panel'); p.hidden = !p.hidden;
    document.body.classList.toggle('joining', !p.hidden);
    if (!p.hidden) {
      el('join-code').focus();
      // After the keyboard opens, keep code field + Join above it.
      setTimeout(function () {
        el('join-panel').scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 350);
    }
  });
  el('create-party').addEventListener('click', function () { createParty(); });
  el('join-party').addEventListener('click', function () { joinParty(); });
  // Keyboard join: Enter in the code (or name) field joins, same as
  // tapping Join — no hunting for the button with the keyboard up.
  ['join-code', 'join-name'].forEach(function (id) {
    var input = el(id);
    if (input) input.addEventListener('focus', function () {
      setTimeout(function () {
        el('join-panel').scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 350);
    });
    if (input) input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); joinParty(); }
    });
  });
  ['splash-join-code', 'splash-name'].forEach(function (id) {
    var input = el(id);
    if (input) input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var b = el('splash-join'); if (b) b.click(); }
    });
  });
  var splashJoin = el('splash-join');
  if (splashJoin) splashJoin.addEventListener('click', function () {
    var code = L.normalizeRoomCode(el('splash-join-code').value);
    if (code) {
      setName(myName() === 'Guest' || myName() === 'You' ? '' : myName());
      window.location.href = window.location.pathname + '?join=' + code;
    }
  });
  // Keep every name field + the saved name in sync as they type.
  ['play-name', 'join-name', 'splash-name'].forEach(function (id) {
    var n = el(id);
    if (n) n.addEventListener('input', function () { setName(n.value); });
  });
  if (savedName()) setName(savedName());
  el('add-bot').addEventListener('click', function () {
    if (mode !== 'host' || !gs || !gs.lobby || lobbyPlayers.length >= 4) return;
    var n = lobbyPlayers.filter(function (p) { return p.bot; }).length + 1;
    lobbyPlayers.push({ id: 'bot' + n, name: 'Bot ' + n, bot: true });
    gs.players = lobbyPlayers;
    gs.scores = lobbyPlayers.map(function () { return 0; });
    renderGame(); broadcastLobby();
  });
  el('start-party').addEventListener('click', function () {
    if (mode !== 'host' || !gs || !gs.lobby || lobbyPlayers.length < 2 || !G) return;
    el('start-party').disabled = true; // double-tap never re-deals
    gs = G.dealGame(lobbyPlayers.map(function (p) { return { id: p.id, name: p.name, bot: !!p.bot }; }), Math.random, { setSize: setSize, stakePerRound: stakePerRound, matchTarget: MATCH_TARGET });
    afterHostChange();
  });
  el('my-hand').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-tile]');
    if (!btn || !mode) return;
    var i = Number(btn.dataset.tile);
    var v = view(), legal = legalEnds(v);
    if (!legal[i]) { selected = null; renderGame(); return; }
    if (legal[i].length > 1) {
      selected = i; playSound('select'); renderGame(); // show where to play
    } else {
      doAction('play', i, legal[i][0]);
    }
  });
  el('board').addEventListener('click', function (e) {
    var cap = e.target.closest('button[data-end]');
    if (!cap || selected == null) return;
    var legal = legalEnds(view());
    if (legal[selected] && legal[selected].indexOf(cap.dataset.end) !== -1) {
      doAction('play', selected, cap.dataset.end);
    }
  });
  el('play-left').addEventListener('click', function () { if (selected != null) doAction('play', selected, 'left'); });
  el('play-center').addEventListener('click', function () { if (selected != null) doAction('play', selected, 'center'); });
  el('play-down').addEventListener('click', function () { if (selected != null) doAction('play', selected, 'down'); });
  el('pause-btn').addEventListener('click', function () { doAction('pause'); });
  el('play-right').addEventListener('click', function () { if (selected != null) doAction('play', selected, 'right'); });
  el('draw-tile').addEventListener('click', function () { doAction('draw'); });
  el('pass-turn').addEventListener('click', function () { doAction('pass'); });
  el('next-round').addEventListener('click', function () {
    if (mode === 'guest' || !gs || !G) return;
    if (mode === 'host' && spectators.length && gs.players.length < 4) {
      var add = spectators.splice(0, 4 - gs.players.length);
      gs = Object.assign({}, gs, { players: gs.players.concat(add) });
      lobbyPlayers = gs.players.slice();
    }
    if (apply(function () { return G.startRound(gs, Math.random); })) afterHostChange();
  });
  el('leave-game').addEventListener('click', function () { leaveGame(); });
  el('sound-btn').addEventListener('click', function () {
    muted = !muted;
    try { window.localStorage.setItem('dominoes-muted', muted ? '1' : '0'); } catch (e) {}
    syncSoundBtn();
    if (!muted) playSound('select');
  });
  syncSoundBtn();
  window.addEventListener('resize', function () { if (mode) renderGame(); });

  // Guard for vendored files not landing yet: show loading, don't crash.
  if (!G || !N) {
    el('game-loading').hidden = false;
    el('game-loading').textContent = 'Loading…';
    el('solo-start').disabled = !G;
    el('create-party').disabled = !(G && N);
    el('join-party').disabled = !N;
  }

  var renderGameOrig = renderGame;
  renderGame = function () {
    var v = view();
    fxPrevAnchors = fxAnchors(v); // pre-render rects (source tiles vanish)
    // Balance first: its strip height is part of the chrome the board
    // measurement must already account for.
    if (window.renderBalance) window.renderBalance(el('balance'),
      v && !v.lobby ? v.players : [], v ? v.balance : null,
      function (fromId, toId) { doAction('settleBalance', fromId, toId); },
      v ? v.phase : null);
    renderGameOrig();
    fxAfterRender(view()); };
  if (window.startPresence) window.startPresence(el('presence'), 'dominoes',
    function () { return { name: el('play-name').value || 'Player', room: roomCode || null,
      status: roomCode ? 'in a room' : 'in lobby' }; },
    function (code) { el('join-code').value = code; joinParty(); }, window.DominoNet);
  var joinParam = /[?&]join=([A-Za-z]{4,6})/.exec(window.location.search);
  if (joinParam && !isDemo && savedName()) {
    el('join-code').value = joinParam[1].toUpperCase(); joinParty();
  } else if (joinParam && !isDemo) {
    // Invite link but no name yet: ask first (one field + Join), so
    // friends show up as themselves, not another "Guest".
    el('join-code').value = joinParam[1].toUpperCase();
    el('join-panel').hidden = false;
    el('join-error').textContent = 'Room ' + joinParam[1].toUpperCase() + ' — add your name, then Join.';
    if (el('join-name')) el('join-name').focus();
    renderGame();
  }
  else if (isDemo) startDemo(); else renderGame();
})();
