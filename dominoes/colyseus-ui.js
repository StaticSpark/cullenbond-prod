/* gn-fixlane1-20261222 · dom-startfix-20261223 */
// Dominoes server-play panel (Colyseus, staged 2026-12-19).
// Behind a config flag: ?transport=colyseus&server=ws://<Mac-IP>:2567
// (or localStorage dominoes.transport / dominoes.gameServerUrl).
// Flag OFF: this panel only labels the MQTT fallback + how to turn
// server play on; the existing MQTT queue/party flow runs untouched.
// Flag ON: PARTY / JOIN / queue route here — server deals, validates
// every move, keeps hands private per client. Intents only; this UI
// renders server 'state' + own 'hand' and nothing it computed itself
// (legal-end hints use game.js on own hand + public board; the server
// still accepts/rejects). Real people only, no bot fill.
(function () {
  'use strict';
  var T = window.DominoesColyseus;
  var mount = document.getElementById('colyseus-panel');
  if (!T || !mount) return;
  var cfg = window.__DOMINOES_CONFIG__ || T.resolveConfig();
  var enabled = cfg.transport === 'colyseus';
  var serverUrl = cfg.url || T.resolveServerUrl();
  var ephemeralNote = cfg.ephemeral
    ? '<p class="note" id="cx-ephemeral">Test tunnel link \u2014 this server address is temporary and dies when the tunnel restarts. Not the permanent host.</p>' : '';
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var style = document.createElement('style');
  style.textContent =
    '#colyseus-panel{border:2px solid #4ade80;border-radius:18px;padding:12px;box-sizing:border-box;overflow-wrap:anywhere;' +
    'background:var(--card,#1a4630);max-width:640px;margin:10px auto;text-align:left}' +
    '#colyseus-panel h2{font-size:1.35rem;margin:2px 0}' +
    '#colyseus-panel button{min-height:56px;min-width:56px;font-size:1.15rem;' +
    'border-radius:14px;padding:10px 16px;margin:5px 5px 5px 0;font-weight:700}' +
    '#colyseus-panel .cx-big{width:100%;min-height:72px;font-size:1.5rem;background:#22c55e;color:#04150a}' +
    '#colyseus-panel input{font-size:1.2rem;min-height:56px;border-radius:12px;padding:6px 12px;width:min(62vw,300px)}' +
    '#colyseus-panel .cx-tile{font-size:1.4rem;min-width:72px;background:transparent;color:#111;padding:4px}' +
    '#colyseus-panel .cx-domino{display:inline-flex;align-items:stretch;background:linear-gradient(180deg,#fffdf4,#f3ecd7);border:2px solid #8a8468;border-radius:10px;overflow:hidden;vertical-align:middle;box-shadow:0 2px 5px rgba(0,0,0,.35)}' +
    '#colyseus-panel .cx-half{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);width:34px;height:34px;padding:4px;box-sizing:border-box}' +
    '#colyseus-panel .cx-divider{width:3px;background:#333;flex:none}' +
    '#colyseus-panel .cx-dot{width:7px;height:7px;border-radius:50%;background:#111;place-self:center}' +
    '#colyseus-panel .cx-num{grid-column:1/4;grid-row:1/4;display:flex;align-items:center;justify-content:center;font-weight:900}' +
    '#colyseus-panel .cx-board .cx-domino{margin:2px}' +
    '#colyseus-panel .cx-board .cx-half{width:26px;height:26px;padding:3px}' +
    '#colyseus-panel .cx-board .cx-dot{width:5px;height:5px}' +
    '#colyseus-panel .cx-tile.legal{outline:4px solid #f2c14e}' +
    '#colyseus-panel .cx-tile.sel{background:#f2c14e}' +
    '#colyseus-panel .cx-board{font-size:min(1.25rem,24px);line-height:1.5;word-break:break-word}' +
    '#colyseus-panel .cx-status{font-size:min(1.15rem,22px);line-height:1.4;white-space:pre-line}' +
    '#colyseus-panel .note{font-size:min(1rem,18px)}' +
    '#colyseus-panel .cx-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}' +
    '#colyseus-panel .cx-chip{border:2px solid rgba(245,196,81,.45);border-radius:999px;padding:5px 11px;font-weight:800;font-size:.95rem;background:rgba(0,0,0,.25)}' +
    '#colyseus-panel .cx-chip.turn{border-color:#f2c14e;background:#f2c14e;color:#241a02;box-shadow:0 0 0 3px rgba(242,193,78,.45)}' +
    '#colyseus-panel .cx-chip.me{outline:2px dashed rgba(255,248,234,.7);outline-offset:2px}' +
    '#colyseus-panel .cx-turn{font-size:1.3rem;font-weight:900;text-align:center;margin:6px 0;color:#ffd76a}' +
    '#colyseus-panel .cx-hint{font-size:1.05rem;font-weight:800;text-align:center;color:#ffe27a;margin:6px 0}' +
    '#colyseus-panel .cx-board .cx-last-tile{outline:3px solid #f2c14e;outline-offset:1px}' +
    '#colyseus-panel .cx-joinbox{border:2px solid #f2c14e;border-radius:14px;padding:10px;margin:10px 0;background:rgba(0,0,0,.22)}' +
    '#colyseus-panel .cx-joinbox h3{margin:0 0 8px;font-size:1.15rem}' +
    'body.cx-in-room .dom-hero,body.cx-in-room #join-open,body.cx-in-room #play-online,body.cx-in-room #create-party{display:none!important}' +
    '#colyseus-panel .cx-round{white-space:pre-line;font-weight:800;background:rgba(242,193,78,.16);border:2px solid #f2c14e;border-radius:14px;padding:10px;margin:8px 0}' +
    '@media (max-height:520px){#colyseus-panel{max-height:82vh;overflow-y:auto}' +
    '#colyseus-panel .cx-big{min-height:54px;font-size:1.25rem}' +
    '#colyseus-panel button{min-height:46px}}';
  document.head.appendChild(style);

  if (!enabled) {
    mount.innerHTML =
      '<h2>Server play: off \u2014 MQTT fallback chosen</h2>' +
      '<p class="note">Online play below is the ' + esc(T.FALLBACK_LABEL) + ' \u2014 public broker, ' +
      'hands readable by anyone with the code. ' +
      'Server play (' + esc(T.MARKER) + ') on the baked Railway host is ' +
      'the default; it is off here only because MQTT was chosen ' +
      '(?transport=mqtt or saved setting).</p>' +
      (cfg.error === 'mixed-content'
        ? '<p class="note" id="cx-mixed">That server address (' + esc(serverUrl) + ') is ws:// and this page is https \u2014 browsers block it. Use a wss:// host, or open this page over http on the same Wi-Fi.</p>' : '') +
      ephemeralNote +
      '<button type="button" id="cx-enable">Turn on server play</button>';
    document.getElementById('cx-enable').onclick = function () {
      try {
        localStorage.setItem('dominoes.transport', 'colyseus');
        var u = prompt('Game server URL', serverUrl);
        if (u) localStorage.setItem('dominoes.gameServerUrl', u.trim());
      } catch (e) {}
      location.reload();
    };
    return;
  }

  // MQTT queue/presence mounts are skipped under this flag; hide
  // their empty styled shells so no blank gold box sits on home.
  ['public-queue', 'presence', 'mqtt-home'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  var client = null, selected = null, notice = '';
  // dom-startfix-20261223 state: in-room connection recovery + Start guard.
  var leaving = false, reconnecting = false, reconnectTries = 0;
  var starting = false, startTimer = null;
  window.__cxInviteLink = function () {
    return client && client.code && client.welcome && client.welcome.queue === 'private'
      ? (T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl) ) : null;
  };
  window.__cxRoomInfo = function () {
    return client ? { code: client.code || null,
      queue: client.welcome && client.welcome.queue || null } : null;
  };
  // Warm-up: ping /health on home open (wakes the sleeping free
  // host). 'Waking' is honest status, never 'connected'; a join
  // tapped while waking queues and auto-runs when ready.
  var warmup = T.createServerWarmup({ serverUrl: serverUrl,
    onChange: function () { draw(); } });
  window.__warmup = warmup; // proof/debug handle
  warmup.start();
  function guestFallback() {
    // 21h: one stable Guest-XXXX per device, never 'Player'/'You'.
    try {
      var g = localStorage.getItem('dominoes-guest-name-v1');
      if (!g) {
        g = T.cleanName('', 'dominoes-' + Math.random() + '-' + Date.now());
        localStorage.setItem('dominoes-guest-name-v1', g);
      }
      return g;
    } catch (e) { return T.cleanName('', 'dominoes-guest'); }
  }
  function profileName() {
    try {
      var raw = localStorage.getItem('gamenight.profile.v1');
      if (!raw) return '';
      var p = JSON.parse(raw);
      return String((p && (p.name || p.nickname || p.displayName)) || '').trim().slice(0, 24);
    } catch (e) { return ''; }
  }
  function saveProfileName(name) {
    try {
      var p = {};
      try { p = JSON.parse(localStorage.getItem('gamenight.profile.v1') || '{}') || {}; } catch (e) {}
      p.name = name;
      localStorage.setItem('gamenight.profile.v1', JSON.stringify(p));
      localStorage.setItem('dominoes-name-v1', name);
    } catch (e) {}
  }
  function urlParam(key) {
    try { return new URLSearchParams(location.search).get(key) || ''; }
    catch (e) { return ''; }
  }
  function myName() {
    // URL-safe: name from memory/profile only, never ?name=.
    var ids = ['cx-name', 'play-name', 'join-name', 'splash-name'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && el.value && el.value.trim() &&
          !/^(player|you|guest)$/i.test(el.value.trim())) return el.value.trim();
    }
    var prof = profileName();
    if (prof && !/^(player|you|guest)$/i.test(prof)) return prof;
    try {
      var saved = localStorage.getItem('dominoes-name-v1');
      if (saved && !/^(player|you|guest)$/i.test(saved)) return saved;
    } catch (e) {}
    return guestFallback();
  }
  function namesFor(players) {
    var G = window.DominoGame;
    if (G && G.displayNames) return G.displayNames(players, client && client.sessionId);
    var out = {};
    (players || []).forEach(function (p) { out[p.id] = p.name || 'Guest'; });
    return out;
  }
  function legalMoves() {
    var G = window.DominoGame;
    if (!G || !client || !client.pub || !client.sessionId) return [];
    var fake = Object.assign({}, client.pub, {
      hands: {}, boneyard: new Array(client.pub.boneyardCount || 0).fill([0, 0]),
    });
    fake.hands[client.sessionId] = client.hand;
    // openingAnyTile: server says leader may lead any tile (publicState
    // computed it server-side; guest cannot prove it from counts).
    if (client.pub.openingAnyTile && client.pub.phase === 'opening' &&
        client.pub.turn === client.sessionId) {
      return client.hand.map(function (t, i) {
        return { tileIndex: i, tile: t, ends: ['center'] };
      });
    }
    try { return G.legalMoves(fake, client.sessionId); } catch (e) { return []; }
  }
  var chatOpen = false, chatDraft = '';
  var chatEl = document.createElement('section'); chatEl.id = 'cx-chat';
  chatEl.style.cssText = 'border:2px solid #f2c14e;border-radius:18px;padding:10px 12px;background:var(--card,#1a4630);max-width:640px;margin:10px auto;text-align:left;display:none';
  if (mount.parentNode) mount.parentNode.insertBefore(chatEl, mount.nextSibling);
  function renderChat() {
    var inRoom = !!(client && client.room);
    chatEl.style.display = inRoom ? '' : 'none';
    if (!inRoom) { chatEl.innerHTML = ''; return; }
    var F = window.DominoesFriends;
    var friendsOnly = true, savedFriends = [], blockedNames = [];
    try {
      friendsOnly = localStorage.getItem('dominoes-chat-friends-only-v1') !== '0';
      savedFriends = JSON.parse(localStorage.getItem('dominoes-friends-v1') || '[]');
      blockedNames = JSON.parse(localStorage.getItem('dominoes-blocked-v1') || '[]')
        .map(function (b) { return b.nameKey || b.name; });
    } catch (e) {}
    var isPrivate = !!(client.welcome && client.welcome.queue === 'private');
    var allMsgs = client.chat || [];
    var msgs = F ? allMsgs.filter(function (m) {
      return F.chatVisible({ friendsOnly: friendsOnly, isPrivateRoom: isPrivate,
        isOwn: m.from === client.sessionId, fromName: m.name,
        friends: savedFriends, blockedNames: blockedNames });
    }) : allMsgs;
    var hiddenCount = allMsgs.length - msgs.length;
    var playerNames = client.pub ? client.pub.players
      .filter(function (p) { return p.id !== client.sessionId; })
      .map(function (p) { return p.name; }) : [];
    var canSend = F ? F.canSendChat({ friendsOnly: friendsOnly,
      isPrivateRoom: isPrivate, friends: savedFriends, playerNames: playerNames }) : true;
    var latest = msgs[msgs.length - 1];
    var chatHadFocus = document.activeElement &&
      document.activeElement.id === 'cx-chat-input';
    chatEl.innerHTML = '<button type="button" id="cx-chat-toggle" style="min-height:48px;border-radius:12px;padding:8px 14px;font-weight:700">💬 Chat' +
      (msgs.length ? ' (' + msgs.length + ')' : '') + '</button> <span>' +
      (latest ? esc(latest.name) + ': ' + esc(latest.text) : 'Say hi') + '</span>' +
      (chatOpen ? (hiddenCount ? '<p class="note" id="cx-chat-hidden">' + hiddenCount +
        ' message(s) hidden — friends-only chat is on.</p>' : '') +
      (!canSend ? '<p class="note" id="cx-chat-held">Friends-only chat: sending opens when a saved friend is in the room.</p>' : '') +
      '<div id="cx-chat-list">' + msgs.slice(-6).map(function (m) {
        return '<p style="margin:4px 0"><b>' + esc(m.from === client.sessionId ? myName() + ' (you)' : (namesFor(client.pub ? client.pub.players : client.roster)[m.from] || m.name)) + '</b>: ' + esc(m.text) + '</p>';
      }).join('') + '</div><div style="display:flex;gap:8px">' +
      '<input id="cx-chat-input" maxlength="200" placeholder="Message the room" aria-label="Chat message" value="' + esc(chatDraft) + '"' + (canSend ? '' : ' disabled') + ' style="flex:1;min-width:0;min-height:52px;border-radius:12px;padding:6px 12px">' +
      '<button type="button" id="cx-chat-send"' + (canSend ? '' : ' disabled') + ' style="min-height:52px;border-radius:12px;padding:8px 18px;font-weight:700">Send</button></div>' : '');
    document.getElementById('cx-chat-toggle').onclick = function () { chatOpen = !chatOpen; renderChat(); };
    if (!chatOpen) return;
    var input = document.getElementById('cx-chat-input');
    input.oninput = function () { chatDraft = input.value; };
    function send() { if (client && client.sendChat(input.value)) chatDraft = ''; renderChat(); }
    document.getElementById('cx-chat-send').onclick = send;
    input.onkeydown = function (ev) { if (ev.key === 'Enter') send(); };
    if (chatHadFocus) { input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) {} }
  }
  window.__cxRenderChat = renderChat;
  function tileTxt(t) { return '[' + t[0] + '|' + t[1] + ']'; }
  // 21h real tiles: two halves, clear center divider, correct pips.
  var PIPS = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function halfHtml(n) {
    n = Math.max(0, Math.min(12, Math.floor(Number(n) || 0)));
    if (n > 6) return '<span class="cx-half" data-pips="' + n + '"><span class="cx-num">' + n + '</span></span>';
    var cells = '';
    for (var i = 0; i < 9; i++) {
      cells += (PIPS[n] || []).indexOf(i) !== -1
        ? '<span class="cx-dot"></span>' : '<span class="cx-blank"></span>';
    }
    return '<span class="cx-half" data-pips="' + n + '">' + cells + '</span>';
  }
  function tileHtml(t, cls) {
    return '<span class="cx-domino' + (cls ? ' ' + cls : '') + '" role="img" aria-label="Tile ' +
      t[0] + '-' + t[1] + '">' + halfHtml(t[0]) +
      '<span class="cx-divider" aria-hidden="true"></span>' + halfHtml(t[1]) + '</span>';
  }
  var savedCode = urlParam('code') || ''; var moreOpen = false;
  var invitePending = null; // {code, from} Roblox-style accept banner
  function draw() {
    var codeEl = document.getElementById('cx-code');
    if (codeEl) savedCode = codeEl.value;
    var focusId = document.activeElement && document.activeElement.id;
    var pub = client && client.pub;
    var inRoom = !!(client && client.room);
    document.body.classList.toggle('cx-in-room', inRoom);
    var moves = legalMoves();
    var legalIdx = {};
    moves.forEach(function (m) { legalIdx[m.tileIndex] = m.ends; });
    var myTurn = !!(pub && client && pub.turn === client.sessionId &&
      (pub.phase === 'playing' || pub.phase === 'opening'));
    var roster = (client && client.roster && client.roster.length)
      ? client.roster : (pub ? pub.players : []);
    var names = namesFor(pub ? pub.players : roster);
    var lines = [];
    if (!inRoom) { var wt = T.warmupStatusText(warmup.snapshot());
      if (wt) lines.push(wt); }
    var preview = [];
    try {
      var G2 = window.DominoGame;
      if (G2 && G2.previewMoves && pub && myTurn) {
        var fake2 = Object.assign({}, pub, { hands: {}, boneyard: new Array(pub.boneyardCount || 0).fill([0, 0]) });
        fake2.hands[client.sessionId] = client.hand;
        preview = G2.previewMoves(fake2, client.sessionId) || [];
      }
    } catch (e) { preview = []; }
    function previewPts(tileIndex, end) {
      var pts = null;
      preview.forEach(function (m) { if (m.tileIndex === tileIndex) m.ends.forEach(function (x) { if (x.end === end) pts = x.points; }); });
      return pts;
    }
    function bestPts(tileIndex) {
      var best = 0;
      preview.forEach(function (m) { if (m.tileIndex === tileIndex) m.ends.forEach(function (x) { if (x.points > best) best = x.points; }); });
      return best;
    }
    // Lobby roster: host AND guests see every joiner + count, live.
    var rosterHtml = '';
    if (inRoom && !pub) {
      var isPrivate = client.welcome && client.welcome.queue === 'private';
      rosterHtml = '<div id="cx-roster">' +
        (isPrivate && client.code
          ? '<p id="cx-code-display" style="font-family:ui-monospace,Menlo,monospace;font-size:2.2rem;font-weight:900;letter-spacing:.18em;text-align:center;margin:6px 0;color:#ffd76a">' +
            esc(client.code) + '</p>'
          : '') +
        '<p class="cx-turn">' +
        (isPrivate ? 'Room ' + esc(client.code || '') + ' \u00b7 ' : 'Public queue \u00b7 ') +
        roster.length + '/4 in the room</p><div class="cx-chips">' +
        roster.map(function (p) {
          var isLeader = !!client.hostId && p.id === client.hostId;
          return '<span class="cx-chip' + (p.id === client.sessionId ? ' me' : '') + '">' +
            esc(names[p.id] || p.name || 'Guest') +
            (isLeader ? ' \u00b7 leader' : '') + '</span>' +
            (client.isHost && p.id !== client.sessionId
              ? '<button type="button" data-cx-makehost="' + esc(p.id) + '">Make host</button>' +
                '<button type="button" data-cx-kick="' + esc(p.id) + '">Remove</button>'
              : '');
        }).join('') + '</div><p class="note">' +
        (client.isHost
          ? (roster.length < 2 ? 'Waiting for someone to join \u2014 share the code or link below.'
             : roster.some(function (p) { return p.connected === false; })
               ? 'Someone disconnected \u2014 their seat is held while they reconnect. Starting now deals them in anyway; wait for them or Remove them first.'
               : 'Everyone above is in. Tap Start game when ready.')
          : 'Waiting for leader\u2026 ' +
            esc(names[client.hostId] || (roster[0] && names[roster[0].id]) || 'the host') + ' starts the game.') +
        '</p></div>';
    }
    // Scoreboard: ranked names + scores, turn chip lit gold.
    var scoreHtml = '', turnHtml = '', hintHtml = '', roundHtml = '';
    if (pub) {
      var ranked = pub.players.slice().sort(function (a, b) {
        return (pub.scores[b.id] || 0) - (pub.scores[a.id] || 0);
      });
      scoreHtml = '<div id="cx-scoreboard"><p class="note" style="text-align:left;margin:4px 0">\u{1F3C6} Scoreboard \u00b7 first to ' +
        pub.matchTarget + ' \u00b7 round ' + (pub.roundNumber || 1) + '</p><div class="cx-chips">' +
        ranked.map(function (p, i) {
          var isTurn = pub.turn === p.id &&
            (pub.phase === 'playing' || pub.phase === 'opening');
          return '<span class="cx-chip' + (isTurn ? ' turn' : '') +
            (p.id === client.sessionId ? ' me' : '') + '">' +
            (i + 1) + '. ' + esc(names[p.id] || p.name) + ' \u00b7 ' +
            (pub.scores[p.id] || 0) + ' pts \u00b7 ' + (pub.counts[p.id] || 0) + ' tiles' +
            (isTurn ? ' \u25b6 turn' : '') + '</span>';
        }).join('') + '</div></div>';
      if (pub.phase === 'roundOver' || pub.phase === 'matchOver') {
        var banner = window.DominoGame && window.DominoGame.roundBanner
          ? window.DominoGame.roundBanner(pub, client.sessionId) : '';
        roundHtml = '<div class="cx-round" id="cx-round">' + esc(banner) + '\n' +
          (client.isHost
            ? (pub.phase === 'matchOver' ? 'You are the leader \u2014 tap Rematch.' : 'You are the leader \u2014 tap Next round.')
            : 'Waiting for leader\u2026 ' +
              esc(names[client.hostId] || names[(roster[0] || pub.players[0] || {}).id] || 'the host') +
              (pub.phase === 'matchOver' ? ' taps Rematch.' : ' taps Next round.')) +
          '</div>';
      } else {
        turnHtml = '<p class="cx-turn" id="cx-turn">' +
          (myTurn ? '\u25b6 Your turn, ' + esc(myName())
                  : '\u25b6 ' + esc(names[pub.turn] || 'Waiting') + "'s turn") +
          '</p>';
        var G3 = window.DominoGame;
        var last = G3 && G3.lastPlayLine ? G3.lastPlayLine(pub, client.sessionId) : '';
        if (last) lines.push(last);
        if (myTurn && G3 && G3.hintLine) {
          hintHtml = '<p class="cx-hint" id="cx-hint">' +
            esc(G3.hintLine(preview, myName())) + '</p>';
        } else if (!myTurn) {
          hintHtml = '<p class="cx-hint" id="cx-hint">Waiting for ' +
            esc(names[pub.turn] || 'them') + ' to play\u2026</p>';
        }
      }
      lines.push((pub.phase || '') + ' \u00b7 boneyard ' + pub.boneyardCount);
    }
    if (notice) lines.push(notice);
    var lastTile = pub && pub.lastPlay ? pub.lastPlay.tile : null;
    function boardTiles(tiles) {
      return (tiles || []).map(function (t) {
        var isLast = lastTile && t[0] === lastTile[0] && t[1] === lastTile[1];
        return tileHtml(t, isLast ? 'cx-last-tile' : '');
      }).join(' ');
    }
    var board = pub ? boardTiles(pub.board) : '';
    var arms = pub && ((pub.branch || []).length || (pub.branchDown || []).length)
      ? 'Up: ' + boardTiles(pub.branch) + '  Down: ' + boardTiles(pub.branchDown) : '';
    var endBtns = '';
    if (selected != null && legalIdx[selected]) {
      var labels = { left: '\u2190 Left', right: 'Right \u2192', center: '\u2191 Up', down: '\u2193 Down' };
      endBtns = legalIdx[selected].map(function (e) {
        var pts = previewPts(selected, e);
        return '<button type="button" data-cx-end="' + e + '" data-cx-preview="' + (pts == null ? '' : pts) + '">' +
          (e === 'center' && pub && pub.phase === 'opening' ? 'Play it' : labels[e] || e) +
          (pts ? ' \u00b7 you\'d score +' + pts : '') + '</button>';
      }).join('');
    }
    mount.innerHTML =
      '<p class="note" id="cx-marker-top" style="text-align:right;margin:0">21i</p>' +
      (!inRoom && invitePending
        ? '<div id="cx-invite-banner" role="alertdialog" aria-label="Game invite" style="border:3px solid #f2c14e;border-radius:16px;padding:14px;margin:10px 0;background:rgba(242,193,78,.18);text-align:center">' +
          '<p style="font-size:1.4rem;font-weight:900;margin:4px 0">Join ' + esc(invitePending.from) + '\'s game?</p>' +
          '<p class="note">Room ' + esc(invitePending.code) + ' \u00b7 you play as ' + esc(myName()) + '</p>' +
          '<button type="button" class="cx-big" id="cx-invite-accept">Accept \u00b7 join game</button>' +
          '<button type="button" id="cx-invite-decline" style="width:100%;margin-top:8px">Decline</button></div>'
        : '') +
      (inRoom ? '<p class="note">Server game \u00b7 real people</p>' : '') + ephemeralNote +
      (!inRoom
        ? '<label class="note" style="display:block;text-align:left" for="cx-name">Your name</label>' +
          '<input id="cx-name" maxlength="24" placeholder="John Smith" autocomplete="name" aria-label="Your name" value="' +
            esc(/^Guest-/.test(myName()) ? '' : myName()) + '">' +
          '<button type="button" class="cx-big" id="cx-create">+ Create party</button>' +
          '<div class="cx-joinbox"><h3>Join someone\'s game</h3>' +
          '<input id="cx-code" maxlength="80" placeholder="CODE or paste invite link" aria-label="Room code or invite link" autocapitalize="characters" value="' + esc(savedCode) + '">' +
          '<button type="button" class="cx-big" id="cx-join" style="background:#f2c14e;margin-top:8px">Join with code</button></div>' +
          '<p class="note" style="text-align:center">' + (party ? '' : '<button type="button" id="cx-practice">Practice vs bots</button> ') +
          '<a href="../gamenight/" style="color:#ffd76a">\u2190 Game Night</a></p>' +
          (warmup.snapshot().state === 'unreachable'
            ? '<button type="button" id="cx-warm-retry">Retry waking server</button>' : '') +
          (warmup.snapshot().queued
            ? '<button type="button" id="cx-warm-cancel">Cancel queued join</button>' : '')
        : '') +
      rosterHtml + scoreHtml + turnHtml + hintHtml + roundHtml +
      '<p class="cx-status" role="status">' + esc(lines.join('\n')) + '</p>' +
      (inRoom && !pub && client.code && client.welcome && client.welcome.queue === 'private'
        ? (function(){ var link=(T.buildInviteLink(location.origin+location.pathname, client.code, serverUrl) );
            return '<p class="note" style="overflow-wrap:anywhere;word-break:break-all">Invite link:<br><b id="cx-link">'+esc(link)+'</b></p>'+
            (window.QR?'<img id="cx-qr" alt="Scan to join this server room" src="'+window.QR.qrBmpDataUri(link)+'" style="display:block;margin:10px auto;width:280px;height:280px;max-width:86vw;background:#fff;padding:8px;image-rendering:pixelated">':'')+
            '<button type="button" id="cx-copy-code">Copy code ' + esc(client.code) + '</button>'+
            '<button type="button" id="cx-copy">Copy invite link</button>'+
            '<button type="button" id="cx-share">Share invite</button>'+
            '<span class="note" id="cx-copied" role="status"></span>'; })()
        : '') +
      (board ? '<p class="cx-board" id="cx-board">Board: ' + board + (arms ? '<br>' + arms : '') + '</p>' : '') +
      (inRoom && client.hand.length
        ? '<div id="cx-hand">' + client.hand.map(function (t, i) {
            var bp = myTurn ? bestPts(i) : 0;
            return '<button type="button" class="cx-tile' +
              (legalIdx[i] ? ' legal' : '') + (selected === i ? ' sel' : '') +
              '" data-cx-tile="' + i + '" aria-label="Tile ' + t[0] + ' ' + t[1] +
              (bp ? ', you would score +' + bp : '') + '">' +
              tileHtml(t) + (bp ? '<span class="cx-badge">+' + bp + '</span>' : '') + '</button>';
          }).join('') + '</div>' : '') +
      (endBtns ? '<div>' + endBtns + '</div>' : '') +
      (inRoom
        ? '<div>' +
          (client.isHost && !pub ? '<button type="button" id="cx-start"' +
            (roster.length < 2 || starting ? ' disabled' : '') + '>' +
            (starting ? 'Starting\u2026' : 'Start game (' + roster.length + '/4)') + '</button>' : '') +
          (!client.isHost && !pub ? '<span class="note">Waiting for leader\u2026</span>' : '') +
          (myTurn && pub && (pub.phase === 'playing' || pub.phase === 'opening') && !moves.length && pub.boneyardCount > 0
            ? '<button type="button" id="cx-draw">No playable tile \u2014 draw</button>' : '') +
          (myTurn && pub && (pub.phase === 'playing' || pub.phase === 'opening') && !moves.length && !pub.boneyardCount
            ? '<button type="button" id="cx-pass">Pass</button>' : '') +
          (client.isHost && pub && (pub.phase === 'roundOver' || pub.phase === 'matchOver')
            ? '<button type="button" id="cx-next">' +
              (pub.phase === 'matchOver' ? 'Rematch' : 'Next round') + '</button>' : '') +
          '<button type="button" id="cx-leave" style="background:#7a1f1f;color:#fff;border:2px solid #e07a5f;border-radius:999px;font-weight:900;min-height:56px;padding:10px 22px">Leave game</button></div>'
        : '') +
      (pub ? '<div id="cx-players-mod">' + pub.players
        .filter(function (p) { return p.id !== client.sessionId; })
        .map(function (p) {
          return '<p class="note">' + esc(names[p.id] || p.name) +
            (client.hostId === p.id ? ' \u00b7 leader' : '') + ' ' +
            (client.isHost
              ? '<button type="button" data-cx-makehost="' + esc(p.id) + '">Make host</button>' +
                '<button type="button" data-cx-kick="' + esc(p.id) + '">Remove</button> '
              : '') +
            '<button type="button" data-cx-block="' + esc(p.name) + '">Block</button>' +
            '<button type="button" data-cx-report="' + esc(p.name) + '">Report</button></p>';
        }).join('') + '</div>' : '') +
      (pub && pub.phase === 'matchOver'
        ? '<div><button type="button" id="cx-invite-again">Invite again</button>' +
          '<span class="note"> Rematch keeps this room; Invite again copies the invite link.</span></div>'
        : '') +
      '<p class="note" id="cx-marker">Build swarm-2026-12-21i \u00b7 dom-startfix-20261223 \u00b7 web</p>';
    wire();
    /*dom-winner-20261223 winner banner must be on screen, not below fold*/
    var _ph = pub ? pub.phase : '';
    if (_ph === 'roundOver' || _ph === 'matchOver') {
      /*dom-winner3 re-renders reset scroll: keep winner banner in view*/
      setTimeout(function(){ var _rb=document.getElementById('cx-round'); if(!_rb)return;
        var r=_rb.getBoundingClientRect();
        if (r.top < 64 || r.bottom > window.innerHeight) { _rb.scrollIntoView({block:'center'}); window.scrollBy(0,-90); }
      }, 60);
    }
    draw._lastPhase = _ph;
    if (focusId === 'cx-code' || focusId === 'cx-name') {
      var fe = document.getElementById(focusId);
      if (fe) { fe.focus();
        try { fe.setSelectionRange(fe.value.length, fe.value.length); } catch (e) {} }
    }
  }

  function fail(e) {
    var msg = String((e && e.message) || e || 'connection error')
      .replace(/\bundefined\b/g, 'connection error');
    // dom-startfix-20261223: already seated -> a socket error is a
    // hiccup, not a failed join. Keep the room/roster/hand; if the
    // socket actually drops, onLeave auto-reconnects the held seat.
    if (client && (client.welcome || client.room)) {
      notice = 'Connection hiccup (' + msg + ') \u2014 you are still ' +
        'seated. If it drops, we reconnect you automatically.';
      draw(); return;
    }
    warmup.stopKeepalive();
    notice = 'Join failed: ' + msg +
      ' \u2014 if the code is wrong or the room expired, check the code ' +
      'with your host and try again. Server: ' + serverUrl;
    client = null; draw();
  }
  function attemptReconnect() {
    if (!client || reconnecting || leaving) return;
    var token = client.reconnectionToken || '';
    if (!token) {
      try {
        var saved = JSON.parse(localStorage.getItem('dominoes.cxReconnect') || 'null');
        if (saved && saved.url === serverUrl) token = saved.token || '';
      } catch (e) {}
    }
    if (!token || reconnectTries >= 6) {
      reconnecting = false; warmup.stopKeepalive();
      notice = 'Connection lost and reconnecting did not work \u2014 ' +
        'rejoin with the same party code; your seat is held for a bit.';
      client = null; starting = false; draw(); return;
    }
    reconnecting = true; reconnectTries += 1;
    notice = 'Connection dropped \u2014 reconnecting to your seat\u2026 ' +
      '(try ' + reconnectTries + ')';
    draw();
    var delay = [1000, 2000, 4000, 8000, 12000, 15000][reconnectTries - 1];
    setTimeout(function () {
      if (!client || leaving) { reconnecting = false; return; }
      client.reconnect(token).then(function () {
        reconnecting = false; reconnectTries = 0;
        notice = 'Reconnected \u2014 same seat.';
        warmup.startKeepalive(); draw(); renderChat();
        setTimeout(function () {
          if (notice === 'Reconnected \u2014 same seat.') { notice = ''; draw(); }
        }, 4000);
      }).catch(function () {
        reconnecting = false; attemptReconnect();
      });
    }, delay);
  }
  function connect(joinFn) {
    try { var n = myName();
      if (n && !/^Guest-/.test(n)) saveProfileName(n);
    } catch (e) {}
    // Queue until /health says the (possibly sleeping) server is
    // awake, then auto-join. Until then: not connected, no room.
    warmup.queueJoin('join', function () { return doConnect(joinFn); })
      .catch(function (e) {
        if (/superseded|cancelled/.test(String(e && e.message || e))) {
          notice = ''; draw();
        } // unreachable: queue is kept, Retry button re-warms
      });
    draw();
  }
  function doConnect(joinFn) {
    notice = 'Connecting to ' + serverUrl + '…'; draw();
    client = T.createDominoesClient({
      Client: window.Colyseus && window.Colyseus.Client,
      url: serverUrl, name: myName(), storage: localStorage,
      friendDeclaration: function () {
        try {
          var friends = JSON.parse(localStorage.getItem('dominoes-friends-v1') || '[]');
          return {
            friendCode: localStorage.getItem('dominoes-my-friend-code-v1') || '',
            friendCodes: (Array.isArray(friends) ? friends : [])
              .map(function (f) { return f && f.code; }).filter(Boolean),
            chatFriendsOnly: localStorage.getItem('dominoes-chat-friends-only-v1') !== '0',
          };
        } catch (e) { return {}; }
      },
      onState: function () {
        selected = null; starting = false;
        if (startTimer) { clearTimeout(startTimer); startTimer = null; }
        draw();
      },
      onRoster: function () { draw(); renderChat(); },
      onHost: function () { notice = ''; draw(); renderChat(); },
      onHand: function () {
        starting = false;
        if (startTimer) { clearTimeout(startTimer); startTimer = null; }
        draw();
      },
      onWelcome: function () { draw(); renderChat(); }, onChat: function () { renderChat(); },
      onRejected: function () { notice = 'Server rejected that move.'; draw(); },
      onChatRejected: function (m) {
        notice = m && m.reason === 'rate'
          ? 'Chat: too fast — wait a few seconds, then resend.'
          : 'Chat message was not sent (' + ((m && m.reason) || 'rejected') + ').';
        draw();
      },
      onError: fail,
      onLeave: function (code) {
        // dom-startfix-20261223: abnormal drop while seated -> the
        // server holds the seat; reconnect in place instead of
        // dumping the player to the join screen.
        if (leaving || code === 4000) {
          warmup.stopKeepalive();
          if (client) { client = null; notice = 'Left the room.'; draw(); }
          return;
        }
        if (code === 4001 || code === 4002) {
          warmup.stopKeepalive(); client = null; starting = false;
          notice = code === 4001 ? 'You were removed from the room.'
            : 'That room expired \u2014 start a new party.';
          draw(); return;
        }
        if (client && client.welcome) { attemptReconnect(); return; }
        warmup.stopKeepalive();
        if (client) { client = null; notice = 'Left the room.'; draw(); }
      },
    });
    // Exposed for the two-client proof harness + debugging.
    window.__cxClient = client;
    return joinFn(client).then(function () {
      notice = ''; warmup.startKeepalive(); draw(); renderChat();
    }).catch(fail);
  }
  function wire() {
    var nm = document.getElementById('cx-name');
    if (nm) nm.oninput = function () {
      try { if (nm.value.trim()) saveProfileName(nm.value.trim()); } catch (e) {}
    };
    var wr = document.getElementById('cx-warm-retry');
    if (wr) wr.onclick = function () { warmup.retry(); };
    var wc = document.getElementById('cx-warm-cancel');
    if (wc) wc.onclick = function () { warmup.cancelQueued(); notice = ''; draw(); };
    var ia2 = document.getElementById('cx-invite-accept');
    if (ia2) ia2.onclick = function () {
      var code = invitePending && invitePending.code; invitePending = null;
      if (code) connect(function (c) { return c.joinPrivate(code); });
    };
    var id2 = document.getElementById('cx-invite-decline');
    if (id2) id2.onclick = function () {
      invitePending = null; notice = 'Invite declined.'; draw();
    };
    var q = document.getElementById('cx-queue');
    if (q) q.onclick = function () { connect(function (c) { return c.joinQueue(); }); };
    var cr = document.getElementById('cx-create');
    if (cr) cr.onclick = function () {
      // ?target=30..500 = short match (server clamps); default 150.
      var t = Number(new URLSearchParams(location.search).get('target')) || 0;
      connect(function (c) { return c.createPrivate(null, t ? { matchTarget: t } : null); });
    };
    var j = document.getElementById('cx-join');
    if (j) j.onclick = function () {
      var raw = document.getElementById('cx-code').value;
      var code = T.normalizePrivateCode(raw);
      if (!code) {
        notice = 'That code doesn\'t look right \u2014 codes are 4 letters, or XXXX-XXXX. ' +
          'Check it, or paste the whole invite link.';
        draw();
        var ce = document.getElementById('cx-code');
        if (ce) ce.focus();
        return;
      }
      notice = 'Joining room ' + code + '\u2026';
      j.disabled = true; j.textContent = 'Joining\u2026';
      connect(function (c) { return c.joinPrivate(code); });
    };
    var d = document.getElementById('cx-disable');
    if (d) d.onclick = function () {
      try { localStorage.setItem('dominoes.transport', 'mqtt'); } catch (e) {}
      location.search = location.search.replace(/([?&])transport=colyseus&?/, '$1');
    };
    var cpc = document.getElementById('cx-copy-code');
    if (cpc) cpc.onclick = function () {
      var done = function(){ notice='Copied code ' + client.code; draw();
        var el=document.getElementById('cx-copied'); if (el) el.textContent='Copied!'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(client.code).then(done, done);
      else done();
    };
    var cp = document.getElementById('cx-copy');
    if (cp) cp.onclick = function () {
      var link = (T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl) );
      var gnP=null;try{gnP=JSON.parse(localStorage.getItem('gn_party')||'null')}catch(e){} /*gn-dd-20261225 copy = exact party invite in party*/
      var msg='Join my party: '+((gnP&&gnP.code)?'https://cullenbond.com/gamenight/?code='+gnP.code:link);
      var done = function(){ notice='Copied invite! Paste it to join.'; draw();
        var el=document.getElementById('cx-copied'); if (el) el.textContent='Copied!'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg).then(done, done);
      else { var ta=document.createElement('textarea'); ta.value=msg; document.body.appendChild(ta); ta.select(); try{document.execCommand('copy');}catch(e){} ta.remove(); done(); }
    };
    var sh = document.getElementById('cx-share');
    if (sh) sh.onclick = function () {
      var link = (T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl) );
      var gnP=null;try{gnP=JSON.parse(localStorage.getItem('gn_party')||'null')}catch(e){} /*gn-board-20261225 exact party invite when in a party*/
      if (navigator.share) navigator.share({text:'Join my party: '+((gnP&&gnP.code)?'https://cullenbond.com/gamenight/?code='+gnP.code:link)}).catch(function(){});
      else if (cp) cp.onclick();
    };
    mount.querySelectorAll('[data-cx-makehost]').forEach(function (b) {
      b.onclick = function () {
        notice = 'Promoting\u2026 waiting for server to confirm.';
        if (client) client.makeHost(b.getAttribute('data-cx-makehost'));
        draw();
      };
    });
    mount.querySelectorAll('[data-cx-kick]').forEach(function (b) {
      b.onclick = function () {
        if (client) client.kick(b.getAttribute('data-cx-kick'));
      };
    });
    var st = document.getElementById('cx-start');
    if (st) st.onclick = function () {
      if (!client || starting) return;
      starting = true; notice = ''; draw();
      client.start();
      // No deal in 8s: resync + send Start once more (server ignores
      // a duplicate Start once playing), then hand the button back.
      var retried = false;
      var arm = function () {
        startTimer = setTimeout(function () {
          if (!client || client.pub) { starting = false; draw(); return; }
          if (!retried) {
            retried = true;
            notice = 'Start did not answer \u2014 retrying\u2026';
            try { client.resync(); client.start(); } catch (e) {}
            draw(); arm(); return;
          }
          starting = false;
          notice = 'Start still did not answer \u2014 check everyone ' +
            'is connected, then tap Start game again.';
          draw();
        }, 8000);
      };
      arm();
    };
    var dr = document.getElementById('cx-draw');
    if (dr) dr.onclick = function () { client.draw(); };
    var pa = document.getElementById('cx-pass');
    if (pa) pa.onclick = function () { client.pass(); };
    var nx = document.getElementById('cx-next');
    if (nx) nx.onclick = function () { client.nextRound(); };
    var lv = document.getElementById('cx-leave');
    if (lv) lv.onclick = function () { leaving = true; warmup.stopKeepalive(); var c = client; client = null; c.leave(); notice = 'Left.'; draw(); };
    mount.querySelectorAll('[data-cx-block],[data-cx-report]').forEach(function (b) {
      b.onclick = function () {
        var name = b.getAttribute('data-cx-block') || b.getAttribute('data-cx-report');
        try {
          var blocked = JSON.parse(localStorage.getItem('dominoes-blocked-v1') || '[]');
          if (!Array.isArray(blocked)) blocked = [];
          var key = String(name).trim().toLowerCase().slice(0, 16);
          if (!blocked.some(function (x) { return x.nameKey === key; })) {
            blocked.push({ name: name, nameKey: key, id: null, ts: Date.now() });
          }
          localStorage.setItem('dominoes-blocked-v1', JSON.stringify(blocked.slice(-200)));
        } catch (e) {}
        if (b.hasAttribute('data-cx-report')) {
          window.open('support.html?report=1' +
            '&context=room&ts=' + encodeURIComponent(new Date().toISOString()), '_blank');
          notice = name + ' blocked. Send the report that opened — reviewed within 24 hours.';
        } else notice = name + ' blocked on this device. Their chat is hidden.';
        draw(); renderChat();
      };
    });
    var ia = document.getElementById('cx-invite-again');
    if (ia) ia.onclick = function () {
      var link = (T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl) );
      var gnP=null;try{gnP=JSON.parse(localStorage.getItem('gn_party')||'null')}catch(e){} /*gn-dd-20261225 invite-again = exact party invite in party*/
      var msg='Join my party: '+((gnP&&gnP.code)?'https://cullenbond.com/gamenight/?code='+gnP.code:link);
      var done = function () { notice = 'Invite copied! Paste it to join.'; draw(); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg).then(done, done);
      else done();
    };
    var pr = document.getElementById('cx-practice');
    if (pr) pr.onclick = function () {
      var s = document.getElementById('solo-start'); if (s) s.click();
    };
    mount.querySelectorAll('[data-cx-tile]').forEach(function (b) {
      b.onclick = function () {
        var i = Number(b.dataset.cxTile);
        var mv = legalMoves().filter(function (m) { return m.tileIndex === i; })[0];
        var ends = mv ? mv.ends : [];
        // One legal end = no choice to make: play it, no extra button.
        if (ends.length === 1 && client) { client.play(client.hand[i], ends[0]); selected = null; return; }
        selected = i; draw();
      };
    });
    mount.querySelectorAll('[data-cx-end]').forEach(function (b) {
      b.onclick = function () {
        if (selected != null && client) client.play(client.hand[selected], b.dataset.cxEnd);
        selected = null;
      };
    });
  }
  // Route the home PARTY / JOIN buttons here while server play is on,
  // so the flag swaps the whole online flow, not just the queue card.
  // PRACTICE (local labelled bots) is untouched.
  document.addEventListener('click', function (ev) {
    var id = ev.target && ev.target.id;
    if (id === 'create-party') {
      ev.preventDefault(); ev.stopPropagation();
      mount.scrollIntoView();
      if (!client) connect(function (c) { return c.createPrivate(); });
    } else if (id === 'join-party' || id === 'splash-join') {
      var codeEl = document.getElementById(id === 'join-party' ? 'join-code' : 'splash-join-code');
      var code = codeEl ? T.normalizePrivateCode(codeEl.value) : '';
      if (!code) return; // not a server code: let MQTT join handle it, labelled fallback
      ev.preventDefault(); ev.stopPropagation();
      mount.scrollIntoView();
      if (!client) connect(function (c) { return c.joinPrivate(code); });
    }
  }, true);
  var party = T.partyArrival ? T.partyArrival(location.search) : null; /* dom-nobots-20261222: known before first draw, so Practice never flashes in party */
  draw();
  // Arrival routing: Game Night party (code in memory, code-only links) lands
  // the WHOLE party in one Dominoes room: host creates CODE-CODE,
  // guests join it (retrying while the host is still opening the
  // game). ?join=XXXX-XXXX auto-joins. A saved reconnect token
  // (same server, <2h) rejoins the same seat first.
  var arrival = T.parseJoinCode(location.search);
  try { var _u = new URL(location.href);
    ['party','name','host','code','join','friend','room'].forEach(function (k) { _u.searchParams.delete(k); });
    history.replaceState(null, '', _u.pathname + (_u.search || '')); } catch (e) {}
  function partyJoin(c, tries) {
    return c.joinPrivate(party.code).catch(function (e) {
      if (tries <= 0) throw e;
      notice = 'Party ' + party.party + ' \u2014 waiting for ' +
        (party.host || 'the host') + ' to open Dominoes\u2026';
      draw();
      return new Promise(function (res) { setTimeout(res, 2000); })
        .then(function () { return partyJoin(c, tries - 1); });
    });
  }
  function partyConnect() {
    if (party.name) saveProfileName(party.name); /* real party name, not Guest-XXXX */
    notice = 'Joining party ' + party.party + '\u2026'; draw();
    try { var bn = document.createElement('div'); bn.id = 'gn-party-banner';
      bn.textContent = '\uD83C\uDF89 Party ' + party.party + ' carried from Game Night \u2014 joining your party room\u2026 no code to type.';
      bn.style.cssText = 'position:sticky;top:0;z-index:50;background:#ffd75e;color:#07281a;font:900 15px system-ui;text-align:center;padding:10px 12px;border-radius:0 0 14px 14px';
      document.body.insertBefore(bn, document.body.firstChild); } catch (e) {}
    connect(function (c) {
      if (party.isHost) {
        return c.createPrivate(party.code).catch(function () {
          // Room already open (host reload): rejoin the same party.
          return c.joinPrivate(party.code);
        });
      }
      if (party.isHost === false) return partyJoin(c, 30);
      // No host named: join if open, else open it for the party.
      return partyJoin(c, 3).catch(function () {
        return c.createPrivate(party.code);
      });
    });
  }
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem('dominoes.cxReconnect') || 'null'); } catch (e) {}
  var canReconnect = saved && saved.token && saved.url === serverUrl && Date.now() - saved.at < 2*3600*1000;
  if (canReconnect) {
    notice = 'Reconnecting to your seat\u2026'; draw();
    connect(function (c) {
      return c.reconnect(saved.token).catch(function (e) {
        try { localStorage.removeItem('dominoes.cxReconnect'); } catch (x) {}
        if (party) {
          if (party.isHost) return c.createPrivate(party.code)
            .catch(function () { return c.joinPrivate(party.code); });
          return partyJoin(c, 30);
        }
        if (arrival) return c.joinPrivate(arrival);
        throw e;
      });
    });
  } else if (party) {
    partyConnect();
  } else if (arrival && false) {
    invitePending = { code: arrival, from: '' };
    notice = ''; draw();
  } else if (arrival) {
    notice = 'Joining room ' + arrival + '\u2026'; draw();
    connect(function (c) { return c.joinPrivate(arrival); });
  }
})();
