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
    '#colyseus-panel .cx-tile{font-size:1.4rem;min-width:72px;background:#f8fafc;color:#111}' +
    '#colyseus-panel .cx-tile.legal{outline:4px solid #f2c14e}' +
    '#colyseus-panel .cx-tile.sel{background:#f2c14e}' +
    '#colyseus-panel .cx-board{font-size:min(1.25rem,24px);line-height:1.5;word-break:break-word}' +
    '#colyseus-panel .cx-status{font-size:min(1.15rem,22px);line-height:1.4;white-space:pre-line}' +
    '#colyseus-panel .note{font-size:min(1rem,18px)}' +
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
  ['public-queue', 'presence', 'play-online', 'create-party', 'home-cards', 'home-more'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  var client = null, selected = null, notice = '';
  window.__cxInviteLink = function () {
    return client && client.code && client.welcome && client.welcome.queue === 'private'
      ? T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl) : null;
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
  function myName() {
    var ids = ['play-name', 'join-name', 'splash-name'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && el.value && el.value.trim()) return el.value.trim();
    }
    var own = document.getElementById('cx-name');
    if (own && own.value.trim()) return own.value.trim();
    // Invite-link arrival / reload auto-joins before anyone can type:
    // restore the last name used on this device instead of 'Player'.
    try { return localStorage.getItem('dominoes-name-v1') || 'Player'; }
    catch (e) { return 'Player'; }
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
        ' message(s) hidden — friends-only chat is on (change it in Friends below).</p>' : '') +
      (!canSend ? '<p class="note" id="cx-chat-held">Friends-only chat: sending opens when a saved friend is in the room, or turn it off in Friends below.</p>' : '') +
      '<div id="cx-chat-list">' + msgs.slice(-6).map(function (m) {
        return '<p style="margin:4px 0"><b>' + esc(m.from === client.sessionId ? 'You' : m.name) + '</b>: ' + esc(m.text) + '</p>';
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
  var savedCode = ''; var moreOpen = false;
  function draw() {
    var codeEl = document.getElementById('cx-code');
    if (codeEl) savedCode = codeEl.value;
    var moreEl = document.getElementById('cx-more');
    if (moreEl) moreOpen = moreEl.open;
    var focusId = document.activeElement && document.activeElement.id;
    var pub = client && client.pub;
    var inRoom = !!(client && client.room);
    var moves = legalMoves();
    var legalIdx = {};
    moves.forEach(function (m) { legalIdx[m.tileIndex] = m.ends; });
    var myTurn = pub && client && pub.turn === client.sessionId;
    var lines = [];
    if (!inRoom) lines.push('Real people · no bots · server deals + scores.');
    if (!inRoom) { var wt = T.warmupStatusText(warmup.snapshot());
      if (wt) lines.push(wt); }
    else if (!pub) lines.push(client.code && client.welcome && client.welcome.queue === 'private'
      ? 'Private room ' + client.code + ' — share the code. Waiting for real people…'
      : 'In queue — waiting for a real person… No bots added.');
    if (pub) {
      lines.push((pub.phase || '') + ' · round ' + (pub.roundNumber || 1) +
        ' · first to ' + pub.matchTarget + ' · boneyard ' + pub.boneyardCount);
      lines.push(pub.players.map(function (p) {
        return (p.id === client.sessionId ? 'You ' : '') + p.name + ' ' +
          (pub.scores[p.id] || 0) + ' pts · ' + (pub.counts[p.id] || 0) + ' tiles' +
          (pub.turn === p.id ? ' · turn' : '');
      }).join('\n'));
      if (pub.phase === 'matchOver' || pub.phase === 'roundOver') {
        var banner = window.DominoGame && window.DominoGame.roundBanner
          ? window.DominoGame.roundBanner(pub, client.sessionId) : '';
        if (banner) lines.push(banner);
        lines.push(pub.phase === 'matchOver'
          ? 'Match over — host can rematch.' : 'Round over — host taps Next round.');
      }
      else lines.push(myTurn ? 'Your turn — tap a gold tile.' : 'Waiting for their move…');
    }
    if (notice) lines.push(notice);
    var board = pub ? (pub.board || []).map(tileTxt).join(' ') : '';
    var arms = pub && ((pub.branch || []).length || (pub.branchDown || []).length)
      ? 'Up: ' + (pub.branch || []).map(tileTxt).join(' ') +
        '  Down: ' + (pub.branchDown || []).map(tileTxt).join(' ') : '';
    var endBtns = '';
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
    if (selected != null && legalIdx[selected]) {
      var labels = { left: '← Left', right: 'Right →', center: '↑ Up', down: '↓ Down' };
      endBtns = legalIdx[selected].map(function (e) {
        var pts = previewPts(selected, e);
        return '<button type="button" data-cx-end="' + e + '" data-cx-preview="' + (pts == null ? '' : pts) + '">' +
          (e === 'center' && pub && pub.phase === 'opening' ? 'Play it' : labels[e] || e) +
          (pts ? ' +' + pts : '') + '</button>';
      }).join('');
    }
    mount.innerHTML =
      (inRoom ? '<p class="note">Server game · real people</p>' : '') + ephemeralNote +
      (!inRoom
        ? '<input id="cx-name" maxlength="24" placeholder="Your name" aria-label="Your name" value="' + esc(myName() === 'Player' ? '' : myName()) + '">' +
          '<button type="button" class="cx-big" id="cx-queue">Start</button>' +
          '<details id="cx-more"' + (moreOpen || savedCode ? ' open' : '') + '><summary>Invite or join a friend</summary>' +
          '<button type="button" class="cx-big" id="cx-create" style="background:#f2c14e">Invite friend</button>' +
          '<div><input id="cx-code" maxlength="9" placeholder="XXXX-XXXX" aria-label="Private room code" autocapitalize="characters" value="' + esc(savedCode) + '">' +
          '<button type="button" class="small" id="cx-join">Join</button></div></details>' +
          (warmup.snapshot().state === 'unreachable'
            ? '<button type="button" id="cx-warm-retry">Retry waking server</button>' : '') +
          (warmup.snapshot().queued
            ? '<button type="button" id="cx-warm-cancel">Cancel queued join</button>' : '')
        : '') +
      '<p class="cx-status" role="status">' + esc(lines.join('\n')) + '</p>' +
      (inRoom && !pub && client.code && client.welcome && client.welcome.queue === 'private'
        ? (function(){ var link=T.buildInviteLink(location.origin+location.pathname, client.code, serverUrl);
            return '<p class="note" style="overflow-wrap:anywhere;word-break:break-all">Invite link:<br><b id="cx-link">'+esc(link)+'</b></p>'+
            (window.QR?'<img id="cx-qr" alt="Scan to join this server room" src="'+window.QR.qrBmpDataUri(link)+'" style="display:block;margin:10px auto;width:280px;height:280px;max-width:86vw;background:#fff;padding:8px;image-rendering:pixelated">':'')+
            '<button type="button" id="cx-copy">Copy invite link</button>'+
            '<button type="button" id="cx-share">Share invite</button>'; })()
        : '') +
      (board ? '<p class="cx-board">Board: ' + esc(board) + (arms ? '<br>' + esc(arms) : '') + '</p>' : '') +
      (inRoom && client.hand.length
        ? '<div>' + client.hand.map(function (t, i) {
            return '<button type="button" class="cx-tile' +
              (legalIdx[i] ? ' legal' : '') + (selected === i ? ' sel' : '') +
              '" data-cx-tile="' + i + '" aria-label="Tile ' + t[0] + ' ' + t[1] + '">' +
              t[0] + '|' + t[1] + '</button>';
          }).join('') + '</div>' : '') +
      (endBtns ? '<div>' + endBtns + '</div>' : '') +
      (inRoom
        ? '<div>' +
          (client.isHost && !pub ? '<button type="button" id="cx-start">Start game</button>' : '') +
          (myTurn && pub && pub.phase === 'playing' && !moves.length && pub.boneyardCount > 0
            ? '<button type="button" id="cx-draw">No playable tile — draw</button>' : '') +
          (myTurn && pub && pub.phase === 'playing' && !moves.length && !pub.boneyardCount
            ? '<button type="button" id="cx-pass">Pass</button>' : '') +
          (client.isHost && pub && (pub.phase === 'roundOver' || pub.phase === 'matchOver')
            ? '<button type="button" id="cx-next">' +
              (pub.phase === 'matchOver' ? 'Rematch' : 'Next round') + '</button>' : '') +
          '<button type="button" id="cx-leave">Leave</button></div>'
        : '') +
      (pub ? '<div id="cx-players-mod">' + pub.players
        .filter(function (p) { return p.id !== client.sessionId; })
        .map(function (p) {
          return '<p class="note">' + esc(p.name) + ' ' +
            '<button type="button" data-cx-block="' + esc(p.name) + '">Block</button>' +
            '<button type="button" data-cx-report="' + esc(p.name) + '">Report</button></p>';
        }).join('') + '</div>' : '') +
      (pub && pub.phase === 'matchOver'
        ? '<div><button type="button" id="cx-invite-again">Invite again</button>' +
          '<span class="note"> Rematch keeps this room; Invite again re-shares it from Friends below.</span></div>'
        : '') +
      '<p class="note" id="cx-marker">Build swarm-2026-12-21a · web</p>';
    wire();
    // Warm-up redraws every second while waking; do not steal the
    // caret from someone typing their name / room code.
    if (focusId === 'cx-code' || focusId === 'cx-name') {
      var fe = document.getElementById(focusId);
      if (fe) { fe.focus();
        try { fe.setSelectionRange(fe.value.length, fe.value.length); } catch (e) {} }
    }
  }
  function fail(e) {
    warmup.stopKeepalive();
    notice = 'Could not reach the game server at ' + serverUrl +
      ' — it may still be waking, or your connection dropped. ' +
      'Tap Play to retry. ' + (e && e.message || e);
    client = null; draw();
  }
  function connect(joinFn) {
    try { var n = myName();
      if (n && n !== 'Player') localStorage.setItem('dominoes-name-v1', n);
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
      onState: function () { selected = null; draw(); },
      onHand: function () { draw(); },
      onWelcome: function () { draw(); renderChat(); }, onChat: function () { renderChat(); },
      onRejected: function () { notice = 'Server rejected that move.'; draw(); },
      onChatRejected: function (m) {
        notice = m && m.reason === 'rate'
          ? 'Chat: too fast — wait a few seconds, then resend.'
          : 'Chat message was not sent (' + ((m && m.reason) || 'rejected') + ').';
        draw();
      },
      onError: fail,
      onLeave: function () { warmup.stopKeepalive(); if (client) { client = null; notice = 'Left the room.'; draw(); } },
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
      try { if (nm.value.trim())
        localStorage.setItem('dominoes-name-v1', nm.value.trim()); } catch (e) {}
    };
    var wr = document.getElementById('cx-warm-retry');
    if (wr) wr.onclick = function () { warmup.retry(); };
    var wc = document.getElementById('cx-warm-cancel');
    if (wc) wc.onclick = function () { warmup.cancelQueued(); notice = ''; draw(); };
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
      var code = document.getElementById('cx-code').value;
      connect(function (c) { return c.joinPrivate(code); });
    };
    var d = document.getElementById('cx-disable');
    if (d) d.onclick = function () {
      try { localStorage.setItem('dominoes.transport', 'mqtt'); } catch (e) {}
      location.search = location.search.replace(/([?&])transport=colyseus&?/, '$1');
    };
    var cp = document.getElementById('cx-copy');
    if (cp) cp.onclick = function () {
      var link = T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl);
      var done = function(){ notice='Invite link copied.'; draw(); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, done);
      else { var ta=document.createElement('textarea'); ta.value=link; document.body.appendChild(ta); ta.select(); try{document.execCommand('copy');}catch(e){} ta.remove(); done(); }
    };
    var sh = document.getElementById('cx-share');
    if (sh) sh.onclick = function () {
      var link = T.buildInviteLink(location.origin + location.pathname, client.code, serverUrl);
      if (navigator.share) navigator.share({title:'Dominoes',text:'Play dominoes with me:',url:link}).catch(function(){});
      else if (cp) cp.onclick();
    };
    var st = document.getElementById('cx-start');
    if (st) st.onclick = function () { client.start(); };
    var dr = document.getElementById('cx-draw');
    if (dr) dr.onclick = function () { client.draw(); };
    var pa = document.getElementById('cx-pass');
    if (pa) pa.onclick = function () { client.pass(); };
    var nx = document.getElementById('cx-next');
    if (nx) nx.onclick = function () { client.nextRound(); };
    var lv = document.getElementById('cx-leave');
    if (lv) lv.onclick = function () { warmup.stopKeepalive(); var c = client; client = null; c.leave(); notice = 'Left.'; draw(); };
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
          window.open('support.html?report=1&name=' + encodeURIComponent(name) +
            '&context=room&ts=' + encodeURIComponent(new Date().toISOString()), '_blank');
          notice = name + ' blocked. Send the report that opened — reviewed within 24 hours.';
        } else notice = name + ' blocked on this device. Their chat is hidden.';
        draw(); renderChat();
      };
    });
    var ia = document.getElementById('cx-invite-again');
    if (ia) ia.onclick = function () {
      var fp = document.getElementById('friends-panel');
      if (fp) fp.scrollIntoView();
      notice = 'Use Invite again by a friend below to re-share this room.';
      draw();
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
  draw();
  // Arrival routing: ?join=XXXX-XXXX&transport=colyseus&server=... auto-joins.
  // Else a saved reconnect token (same server, <2h) rejoins the same seat.
  var arrival = T.parseJoinCode(location.search);
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem('dominoes.cxReconnect') || 'null'); } catch (e) {}
  var canReconnect = saved && saved.token && saved.url === serverUrl && Date.now() - saved.at < 2*3600*1000;
  if (canReconnect) {
    // Reload mid-game: same seat wins over the ?join= in the URL
    // (re-joining would create a second room once the match locked).
    notice = 'Reconnecting to your seat…'; draw();
    connect(function (c) {
      return c.reconnect(saved.token).catch(function (e) {
        try { localStorage.removeItem('dominoes.cxReconnect'); } catch (x) {}
        if (arrival) return c.joinPrivate(arrival);
        throw e;
      });
    });
  } else if (arrival) {
    notice = 'Joining room ' + arrival + '…'; draw();
    connect(function (c) { return c.joinPrivate(arrival); });
  }
})();
