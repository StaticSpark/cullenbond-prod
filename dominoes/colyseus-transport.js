// Dominoes Colyseus transport — staged 2026-12-19 (colyseus-wire).
// ONE module, three homes: web (window.DominoesColyseus), React Native
// (src/colyseusTransport.js is a byte-identical copy, CommonJS), and
// Node tests. The Colyseus Client constructor is INJECTED so this file
// has no hard dependency: web passes window.Colyseus.Client (vendored
// web/colyseus.js), RN passes require('colyseus.js').Client.
//
// Authority: the server owns deal/board/scores. This client sends
// INTENTS ONLY ({cmdId,type,tile,end}) — never a hand, score, or board.
// Own hand arrives on the private 'hand' message; public 'state'
// carries board/scores/counts only. Real people only: queue/private
// rooms never add bots (practice bots stay local + labelled in app).
//
// Config (first hit wins):
//   server URL: ?server=wss://<host>   (test override; ephemeral tunnel
//               URLs are flagged in UI, never baked in as permanent)
//               localStorage 'dominoes.gameServerUrl'
//               EXPO_PUBLIC_GAME_SERVER_URL (RN build env)
//               GAME_SERVER_URL below — THE one baked config constant.
//               Baked 2026-12-20: Railway wss host (sleeps idle;
//               warm-up wakes it), pinned wss+https in web CSP.
//               Do NOT paste a trycloudflare/lhr.life/ngrok tunnel
//               here — those die on restart.
//               ws://localhost:2567 (dev only, last resort)
//   transport:  ?transport=colyseus|mqtt (explicit always wins)
//               localStorage 'dominoes.transport'
//               EXPO_PUBLIC_TRANSPORT (RN)
//               else 'colyseus' when a server is actually configured
//               (GAME_SERVER_URL / env / ?server=) or the arrival link
//               carries a server code ?join=XXXX-XXXX (auto-join fix:
//               a bare invite/QR link must land in the server room,
//               not the MQTT lobby), else the labelled MQTT fallback.
//   Mixed content: https page + ws:// non-loopback is silently blocked
//   by browsers, so resolveConfig stays on the labelled fallback and
//   surfaces error:'mixed-content' instead of a dead Connect.
// Free Mac hosting: run colyseus-server on the Mac (npm start, port
// 2567), phones/browsers on same Wi-Fi use ws://<Mac-LAN-IP>:2567.
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.DominoesColyseus = api;
    // Set BEFORE web/app.js runs so it can skip the MQTT public-queue
    // mount when the server transport is on (no double queue).
    try {
      root.__DOMINOES_CONFIG__ = api.resolveConfig();
      root.__DOMINOES_TRANSPORT__ = root.__DOMINOES_CONFIG__.transport;
    } catch (e) {}
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var MARKER = 'colyseus-live-2026-12-21a';
  // Stable host: Railway free (sleeps idle, warm-up wakes it).
  var GAME_SERVER_URL = 'wss://colyseus-server-production-41edf067.up.railway.app';
  var DEFAULT_URL = 'ws://localhost:2567'; // dev only, never permanent
  var FALLBACK_LABEL = 'MQTT fallback \u2014 friendly-only (casual, host-run; not ranked/money)';
  var CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // matches server
  var INTENT_TYPES = { play: 1, draw: 1, pass: 1, nextRound: 1 };

  function envVal(name) {
    try {
      if (typeof process !== 'undefined' && process.env) return process.env[name] || '';
    } catch (e) {}
    return '';
  }
  function queryVal(search, key) {
    try {
      var s = search != null ? String(search)
        : (typeof location !== 'undefined' ? location.search : '');
      var m = new RegExp('[?&]' + key + '=([^&#]*)').exec(s);
      return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
    } catch (e) { return ''; }
  }
  function storeVal(storage, key) {
    try {
      var st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
      return st ? (st.getItem(key) || '') : '';
    } catch (e) { return ''; }
  }
  function cleanUrl(u) {
    u = String(u || '').trim();
    return /^wss?:\/\/[^\s]+$/.test(u) ? u.replace(/\/+$/, '') : '';
  }
  function bakedUrl(opts) {
    // opts.gameServerUrl lets tests simulate the post-host-choice build.
    return cleanUrl(opts && opts.gameServerUrl != null ? opts.gameServerUrl : GAME_SERVER_URL);
  }
  // opts: {search, storage, env:{...}, gameServerUrl, pageProtocol} tests.
  function resolveServerUrl(opts) {
    opts = opts || {};
    var env = opts.env || {};
    return cleanUrl(queryVal(opts.search, 'server')) ||
      cleanUrl(storeVal(opts.storage, 'dominoes.gameServerUrl')) ||
      cleanUrl(env.EXPO_PUBLIC_GAME_SERVER_URL) ||
      cleanUrl(envVal('EXPO_PUBLIC_GAME_SERVER_URL')) ||
      bakedUrl(opts) ||
      DEFAULT_URL;
  }
  function isEphemeralUrl(u) {
    return /trycloudflare\.com|lhr\.life|ngrok|loca\.lt|serveo/i.test(String(u || ''));
  }
  function mixedContentBlocked(url, pageProtocol) {
    var proto = pageProtocol != null ? String(pageProtocol)
      : (typeof location !== 'undefined' ? location.protocol : '');
    if (proto !== 'https:') return false;
    var m = /^ws:\/\/([^\/:]+)/.exec(String(url || ''));
    if (!m) return false; // wss:// is fine
    return !/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(m[1]);
  }
  function resolveConfig(opts) {
    opts = opts || {};
    var env = opts.env || {};
    var url = resolveServerUrl(opts);
    var explicit = (queryVal(opts.search, 'transport') ||
      storeVal(opts.storage, 'dominoes.transport') ||
      env.EXPO_PUBLIC_TRANSPORT || envVal('EXPO_PUBLIC_TRANSPORT') || '')
      .toLowerCase();
    var joinCode = parseJoinCode(opts.search);
    var configured = !!(bakedUrl(opts) ||
      cleanUrl(queryVal(opts.search, 'server')) ||
      cleanUrl(env.EXPO_PUBLIC_GAME_SERVER_URL) ||
      cleanUrl(envVal('EXPO_PUBLIC_GAME_SERVER_URL')));
    var want = explicit === 'colyseus' || explicit === 'mqtt' ? explicit
      : (joinCode || configured) ? 'colyseus' : 'mqtt';
    var source = explicit ? 'explicit' : joinCode ? 'join-code'
      : configured ? 'configured' : 'default';
    if (want === 'colyseus' && mixedContentBlocked(url, opts.pageProtocol)) {
      return { transport: 'mqtt', url: url, source: source,
        error: 'mixed-content', joinCode: joinCode,
        ephemeral: isEphemeralUrl(url), fallbackLabel: FALLBACK_LABEL };
    }
    return { transport: want, url: url, source: source, error: '',
      joinCode: joinCode, ephemeral: isEphemeralUrl(url),
      fallbackLabel: FALLBACK_LABEL };
  }
  function resolveTransport(opts) { return resolveConfig(opts).transport; }
  function genPrivateCode(rand) {
    var out = '';
    for (var i = 0; i < 8; i += 1) {
      var r = rand ? rand() : Math.random();
      out += CODE_ALPHABET[Math.floor(r * CODE_ALPHABET.length) % CODE_ALPHABET.length];
      if (i === 3) out += '-';
    }
    return out; // XXXX-XXXX
  }
  function normalizePrivateCode(code) {
    var raw = String(code || '');
    // Pasted invite link (?join=XXXX-XXXX / ?party=ABCD) or bare code.
    // 21i: a 4-char Game Night party code maps deterministically to
    // CODE-CODE, so host + every guest derive the SAME server room
    // from the one party code on their own phones.
    var m = /[?&](?:join|party)=([A-Za-z0-9-]{4,9})/.exec(raw) ||
      /\b([A-Za-z0-9]{4}-[A-Za-z0-9]{4})\b/.exec(raw);
    var c = (m ? m[1] : raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length === 4) return c + '-' + c;
    return c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : '';
  }
  // Game Night handoff: ?party=ABCD&name=Nick&host=HostName.
  // isHost when your name is the host name (host opens the room,
  // guests join it). No host param: isHost null (join, then create).
  function partyArrival(search) {
    // URL-safe: party/name/host live in localStorage gn_party (Game Night
    // handoff), never in the URL. A bare ?code=XXXX invite also lands here.
    var mem = {};
    try { mem = JSON.parse(localStorage.getItem('gn_party') || 'null') || {}; } catch (e) {}
    var party = '', host = '', name = '';
    if (mem.game === 'dominoes' && mem.code) {
      party = String(mem.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
      host = String(mem.host || '').trim().slice(0, 24);
      name = String(mem.me || '').trim().slice(0, 24);
    } else {
      party = (queryVal(search, 'code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
    if (party.length !== 4) return null;
    return { party: party, code: party + '-' + party, host: host,
      name: name,
      isHost: host ? (!!name && name.toLowerCase() === host.toLowerCase()) : null };
  }
  // Arrival routing: ?join=XXXX-XXXX (also bare XXXXXXXX) is a server
  // code; XXX-XXX MQTT codes deliberately do NOT match (8 chars only).
  function parseJoinCode(search) {
    // Game Night handoff: ?party=ABCD (4-char) or ?join=XXXX-XXXX.
    var v = queryVal(search, 'code');
    if (!v) { var m = /[?&]code=([A-Za-z0-9-]{8,9})(?![A-Za-z0-9-])/.exec(String(search||'')); v = m ? m[1] : ''; }
    return normalizePrivateCode(v);
  }
  function buildInviteLink(base, code, serverUrl) {
    var c = normalizePrivateCode(code); if (!c) return '';
    var b = String(base || '').split(/[?#]/)[0];
    var u = cleanUrl(serverUrl) || resolveServerUrl();
    // Baked stable host: invite needs no server= (join code alone
    // auto-joins). Test/ephemeral override rides along explicitly so
    // the guest reaches the same box — and is flagged ephemeral in UI.
    if (u && u === bakedUrl()) return b + '?code=' + c;
    return b + '?code=' + c + '&transport=colyseus&server=' + encodeURIComponent(u);
  }
  function cleanName(n, seed) {
    var clean = String(n == null ? '' : n).replace(/[<>&"']/g, '')
      .replace(/\s+/g, ' ').trim().slice(0, 16);
    if (clean && !/^(player|you|guest)$/i.test(clean)) return clean;
    // 21h: distinct fallback, stable when a seed is given.
    var s = String(seed == null ? Math.random() : seed), h = 0;
    for (var i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
    var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', out = '';
    for (var j = 0; j < 4; j++) { out += chars[h % chars.length]; h = Math.floor(h / chars.length) + 7; }
    return 'Guest-' + out;
  }

  // cfg: {Client, url, name, onState(pub,seq), onHand(tiles,seq),
  //       onWelcome(msg), onRejected(msg), onError(err), onLeave(code)}
  function createDominoesClient(cfg) {
    cfg = cfg || {};
    var room = null, cmdN = 0;
    var self = {
      marker: MARKER,
      url: cleanUrl(cfg.url) || resolveServerUrl(),
      welcome: null, pub: null, hand: [], seq: 0, chat: [], roster: [], hostId: null,
      get room() { return room; },
      get sessionId() { return room ? room.sessionId : null; },
      get roomId() { return room ? room.roomId : null; },
      get isHost() { return !!(self.welcome && self.welcome.host); },
      get code() { return self.welcome ? self.welcome.code : ''; },
      get reconnectionToken() { return room ? room.reconnectionToken : null; },
    };
    function readRoster(r) {
      // 21h: schema roster is synced on join, long before the first
      // 'state' message (which only arrives at deal). Host must SEE
      // each joiner + count in the lobby.
      var out = [];
      try {
        var players = r && r.state && r.state.players;
        if (players && typeof players.forEach === 'function') {
          players.forEach(function (p, id) {
            out.push({ id: id, name: (p && p.name) || '',
              connected: !p || p.connected !== false });
          });
        }
      } catch (e) {}
      self.roster = out;
      if (cfg.onRoster) try { cfg.onRoster(out); } catch (e) {}
      return out;
    }
    function wire(r) {
      room = r;
      if (r && typeof r.onStateChange === 'function') {
        r.onStateChange(function () { readRoster(r); });
      }
      readRoster(r);
      try { if (r.reconnectionToken && cfg.storage) cfg.storage.setItem('dominoes.cxReconnect', JSON.stringify({token:r.reconnectionToken,url:self.url,at:Date.now()})); } catch(e){}
      if (cfg.onToken) try { cfg.onToken(r.reconnectionToken); } catch(e){}
      r.onMessage('welcome', function (m) {
        self.welcome = m;
        if (m && m.host) self.hostId = r.sessionId;
        if (m && m.hostId) self.hostId = m.hostId;
        if (cfg.onWelcome) cfg.onWelcome(m);
      });
      // 21h host transfer: badge/controls move ONLY on server confirm.
      r.onMessage('host', function (m) {
        if (m && m.hostId) {
          self.hostId = m.hostId;
          if (self.welcome) self.welcome.host = m.hostId === r.sessionId;
          if (cfg.onHost) cfg.onHost(m.hostId);
          if (cfg.onRoster) cfg.onRoster(self.roster);
        }
      });
      r.onMessage('state', function (m) {
        if (m && m.seq != null && m.seq < self.seq) return; // stale
        if (m && m.seq != null) self.seq = m.seq;
        self.pub = m ? m.public : null;
        if (cfg.onState) cfg.onState(self.pub, self.seq);
      });
      r.onMessage('hand', function (m) {
        self.hand = (m && m.tiles) || [];
        if (cfg.onHand) cfg.onHand(self.hand, m && m.seq);
      });
      r.onMessage('chat', function (m) {
        if (!m || self.chat.some(function (x) { return x.id === m.id; })) return;
        self.chat.push(m); if (self.chat.length > 50) self.chat.splice(0, self.chat.length - 50);
        if (cfg.onChat) cfg.onChat(m, self.chat);
      });
      r.onMessage('chat-history', function (m) {
        ((m && m.messages) || []).forEach(function (x) {
          if (!self.chat.some(function (y) { return y.id === x.id; })) self.chat.push(x);
        });
        if (cfg.onChat) cfg.onChat(null, self.chat);
      });
      r.onMessage('chat-rejected', function (m) { if (cfg.onChatRejected) cfg.onChatRejected(m); });
      r.onMessage('rejected', function (m) {
        if (cfg.onRejected) cfg.onRejected(m);
      });
      r.onError(function (code, message) {
        // dom-startfix-20261223: a WebSocket 'error' Event carries no
        // code/reason and vendored colyseus.js forwards both as
        // undefined. Never surface "room error undefined"; flag
        // whether we were already seated so the UI can keep the seat.
        var err = new Error(message ||
          (code != null ? 'room error ' + code : 'connection error'));
        err.code = code != null ? code : null;
        err.joined = !!self.welcome || !!room;
        if (cfg.onError) cfg.onError(err);
      });
      r.onLeave(function (code) { if (cfg.onLeave) cfg.onLeave(code); });
      return r;
    }
    function client() {
      if (!cfg.Client) throw new Error('Colyseus Client not loaded');
      return new cfg.Client(self.url);
    }
    var resolvedName = null;
    var name = function () {
      if (!resolvedName) {
        var given = typeof cfg.name === 'function' ? cfg.name() : cfg.name;
        resolvedName = cleanName(given, cfg.nameSeed);
      }
      return resolvedName;
    };
    self.myName = name;
    // Friends declaration for server-enforced friends-only chat
    // (2026-12-20): cfg.friendDeclaration = object or () -> object
    // {friendCode, friendCodes:[...], chatFriendsOnly:bool}. Codes are
    // hashed server-side, never broadcast. Absent = no declaration
    // (server treats chat as open for this client).
    function friendDecl() {
      try {
        var d = typeof cfg.friendDeclaration === 'function'
          ? cfg.friendDeclaration() : cfg.friendDeclaration;
        if (!d || typeof d !== 'object') return {};
        var out = {};
        // Storage keeps codes unhyphenated (ABCDEFGH); the server
        // declaration parser requires XXXX-XXXX and silently drops
        // anything else (friends-only chat then treats declared
        // friends as strangers). Normalize here, once, both surfaces.
        var fmt = function (c) {
          var v = String(c == null ? '' : c).toUpperCase()
            .replace(/[^A-Z0-9]/g, '');
          return v.length === 8 ? v.slice(0, 4) + '-' + v.slice(4) : '';
        };
        if (fmt(d.friendCode)) out.friendCode = fmt(d.friendCode);
        if (Array.isArray(d.friendCodes)) {
          out.friendCodes = d.friendCodes.slice(0, 200)
            .map(fmt).filter(Boolean);
        }
        if (typeof d.chatFriendsOnly === 'boolean') {
          out.chatFriendsOnly = d.chatFriendsOnly;
        }
        return out;
      } catch (e) { return {}; }
    }
    function joinOpts(base) { return Object.assign({}, base, friendDecl()); }
    // Public queue: {queue:'public',code:''} pairs strangers,
    // server auto-starts at 2 real people. No bot fill, ever.
    self.joinQueue = function () {
      return client().joinOrCreate('dominoes',
        joinOpts({ name: name(), queue: 'public', code: '' })).then(wire);
    };
    self.createPrivate = function (code, opts) {
      var c = normalizePrivateCode(code) || genPrivateCode();
      var o = joinOpts({ name: name(), queue: 'private', code: c, private: true });
      if (opts && opts.matchTarget) o.matchTarget = opts.matchTarget;
      if (opts && opts.setSize) o.setSize = opts.setSize;
      return client().create('dominoes', o).then(wire);
    };
    self.joinPrivate = function (code) {
      var c = normalizePrivateCode(code);
      if (!c) return Promise.reject(new Error('Codes are 4 letters, or XXXX-XXXX'));
      // 21h: join ONLY an existing room. joinOrCreate silently made a
      // brand-new room for a wrong/expired code, stranding the guest
      // alone "waiting" — now it errors visibly instead.
      return client().join('dominoes',
        joinOpts({ name: name(), queue: 'private', code: c })).then(wire);
    };
    // Host-only on server; private rooms wait for this, queue auto-starts.
    self.start = function () { if (room) room.send('start', {}); };
    self.makeHost = function (sessionId) {
      if (room && sessionId) room.send('make-host', { sessionId: sessionId });
    };
    self.kick = function (sessionId) {
      if (room && sessionId) room.send('kick', { sessionId: sessionId });
    };
    self.resync = function () { if (room) room.send('resync', {}); };
    // Intents only. Whitelist: type + tile + end. Anything else a
    // caller passes (hand/score/board) is dropped here by construction.
    self.intent = function (type, extra) {
      if (!room || !INTENT_TYPES[type]) return false;
      var msg = { cmdId: room.sessionId + '-' + (++cmdN) + '-' + Date.now(), type: type };
      if (type === 'play' && extra) {
        if (Array.isArray(extra.tile)) msg.tile = [extra.tile[0] | 0, extra.tile[1] | 0];
        if (extra.end) msg.end = String(extra.end);
      }
      room.send('intent', msg);
      return true;
    };
    self.play = function (tile, end) { return self.intent('play', { tile: tile, end: end }); };
    self.draw = function () { return self.intent('draw'); };
    self.pass = function () { return self.intent('pass'); };
    self.nextRound = function () { return self.intent('nextRound'); };
    self.reconnect = function (token) {
      if (!token) return Promise.reject(new Error('no reconnect token'));
      return client().reconnect(token).then(function(r){ wire(r); self.resync(); return r; });
    };
    self.sendChat = function (text) {
      var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!room || !t) return false; room.send('chat', { text: t }); return true;
    };
    self.leave = function () {
      try { if (cfg.storage) cfg.storage.removeItem('dominoes.cxReconnect'); } catch(e){}
      var r = room; room = null; self.pub = null; self.hand = []; self.welcome = null;
      return r ? r.leave() : Promise.resolve();
    };
    return self;
  }

  // ---- Game-server warm-up (2026-12-20, staged) ----
  // The free host (Railway free tier) sleeps when idle, so the first
  // request after a quiet spell pays a cold start. Clients ping
  // GET /health the moment the home screen opens — that request is
  // what wakes the box — and say so honestly: 'waking' is NOT
  // 'connected', and nobody is in a room until the join resolves.
  // A join tapped while waking is queued and auto-runs the moment
  // /health answers ok; while in a lobby/match a keepalive ping
  // every 4 min keeps the box from sleeping under the room.
  // Retry: per-attempt timeout, exponential backoff 0.5s->3s cap
  // (+jitter), give up to 'unreachable' after 120s (queued join is
  // kept; retry() re-warms and then runs it). A 503 {draining:true}
  // (server restarting) and proxy 502s during boot are 'not ready
  // yet', never ready. Needs CORS on /health (server sends
  // access-control-allow-origin:*) and, on https pages, the https://
  // origin of the host pinned in CSP connect-src next to wss://.
  var WARMUP_KEEPALIVE_MS = 4 * 60 * 1000;
  function healthUrl(serverUrl) {
    var m = /^(wss?):\/\/([^/?#]+)/i.exec(String(serverUrl || '').trim());
    if (!m) return '';
    return (m[1].toLowerCase() === 'wss' ? 'https://' : 'http://') +
      m[2] + '/health';
  }
  function warmupStatusText(s) {
    if (!s || s.state === 'idle') return '';
    var secs = Math.max(0, Math.round((s.elapsedMs || 0) / 1000));
    if (s.state === 'waking') {
      return 'Waking game server\u2026 ' + secs + 's (free server sleeps ' +
        'when idle). ' + (s.queued
          ? 'Your join is queued and starts automatically when it is ' +
            'ready \u2014 not in a room yet.'
          : 'Tap Play any time; joining starts automatically when it ' +
            'is ready.');
    }
    if (s.state === 'ready') {
      return 'Game server ready' + (s.wakeMs > 1500
        ? ' (woke in ' + (Math.round(s.wakeMs / 100) / 10) + 's)' : '') +
        '.';
    }
    return 'Could not wake the game server after ' + secs + 's \u2014 ' +
      'check your connection, then tap Retry.' + (s.queued
        ? ' Your join is still queued and will start when it wakes.'
        : '');
  }
  // cfg: {serverUrl, fetchFn, now, setTimeoutFn, clearTimeoutFn,
  //   setIntervalFn, clearIntervalFn, rand, onChange, timeoutMs,
  //   maxElapsedMs, keepaliveMs} — injectables are for tests.
  function createServerWarmup(cfg) {
    cfg = cfg || {};
    var url = healthUrl(cfg.serverUrl);
    var fetchFn = cfg.fetchFn ||
      (typeof fetch !== 'undefined' ? fetch : null);
    var now = cfg.now || function () { return Date.now(); };
    var setT = cfg.setTimeoutFn || setTimeout;
    var clearT = cfg.clearTimeoutFn || clearTimeout;
    var setI = cfg.setIntervalFn || setInterval;
    var clearI = cfg.clearIntervalFn || clearInterval;
    var rand = cfg.rand || Math.random;
    var timeoutMs = cfg.timeoutMs || 10000;
    var maxElapsedMs = cfg.maxElapsedMs || 120000;
  // Queued-join grace cap: health may be unreadable (CORS/CSP on
  // an older deploy) while the join itself would work and wake
  // the box. Never stall a join the full maxElapsedMs on it.
  var joinGraceMs = cfg.joinGraceMs || 25000;
    var keepaliveMs = cfg.keepaliveMs || WARMUP_KEEPALIVE_MS;
    var state = 'idle', attempts = 0, startedAt = 0, readyAt = 0;
    var wakeMs = 0, lastOkAt = 0, lastError = '', health = null;
    var queued = null; // {label, fn, resolve, reject}
    var waiters = [];  // ensureReady() {resolve, reject}
    var timer = null, ticker = null, keepTimer = null, stopped = false;
    var graceTimer = null;
    var pingCount = 0;
    function snap() {
      return { state: state, attempts: attempts, pingCount: pingCount,
        startedAt: startedAt, readyAt: readyAt, wakeMs: wakeMs,
        elapsedMs: startedAt ? Math.max(0, (readyAt || now()) - startedAt) : 0,
        lastOkAt: lastOkAt, lastError: lastError, health: health,
        queued: !!queued, queuedLabel: queued ? queued.label : '',
        keepalive: !!keepTimer, healthUrl: url };
    }
    function emit() { if (cfg.onChange) try { cfg.onChange(snap()); } catch (e) {} }
    function setState(s) { state = s; emit(); }
    function stopTicker() { if (ticker) { clearI(ticker); ticker = null; } }
    function runQueued() {
      if (!queued) return;
      if (graceTimer) { clearT(graceTimer); graceTimer = null; }
      var q = queued; queued = null; emit();
      try { Promise.resolve(q.fn()).then(q.resolve, q.reject); }
      catch (e) { q.reject(e); }
    }
    function becomeReady(body) {
      health = body || null; lastOkAt = now(); readyAt = lastOkAt;
      wakeMs = startedAt ? readyAt - startedAt : 0;
      stopTicker(); setState('ready');
      var w = waiters; waiters = [];
      w.forEach(function (x) { x.resolve(snap()); });
      runQueued();
    }
    function becomeUnreachable(err) {
      lastError = String(err && err.message || err || 'unreachable');
      stopTicker(); setState('unreachable');
      var w = waiters; waiters = [];
      w.forEach(function (x) { x.reject(new Error(lastError)); });
      // queued join deliberately KEPT: retry() runs it once awake.
    }
    function pingOnce() {
      pingCount += 1;
      if (!url) return Promise.reject(new Error('no game server URL'));
      if (!fetchFn) return Promise.reject(new Error('fetch unavailable'));
      var ctl = null, kill = null;
      var opts = { cache: 'no-store' };
      try {
        if (typeof AbortController !== 'undefined') {
          ctl = new AbortController(); opts.signal = ctl.signal;
          kill = setT(function () { try { ctl.abort(); } catch (e) {} },
            timeoutMs);
        }
      } catch (e) {}
      var done = function () { if (kill) clearT(kill); };
      return Promise.resolve(fetchFn(url, opts)).then(function (res) {
        done();
        var read = res && typeof res.json === 'function'
          ? res.json().catch(function () { return null; })
          : Promise.resolve(null);
        return read.then(function (body) {
          if (res && res.ok && body && body.ok !== false && !body.draining)
            return body;
          throw new Error(body && body.draining
            ? 'server restarting (draining)'
            : 'health HTTP ' + (res && res.status));
        });
      }, function (e) { done(); throw e; });
    }
    function attempt() {
      if (stopped || state !== 'waking') return;
      attempts += 1; emit();
      pingOnce().then(function (body) {
        if (!stopped && state === 'waking') becomeReady(body);
      }, function (e) {
        if (stopped || state !== 'waking') return;
        lastError = String(e && e.message || e);
        if (now() - startedAt >= maxElapsedMs) { becomeUnreachable(e); return; }
        var backoff = Math.min(3000, 500 * Math.pow(2, attempts - 1)) +
          Math.floor(rand() * 250);
        timer = setT(attempt, backoff);
        emit();
      });
    }
    function start() {
      if (state === 'waking' || state === 'ready') return snap();
      stopped = false; attempts = 0; readyAt = 0; wakeMs = 0;
      startedAt = now(); lastError = '';
      setState('waking');
      stopTicker();
      ticker = setI(function () { if (state === 'waking') emit(); }, 1000);
      if (ticker && typeof ticker.unref === 'function') ticker.unref();
      attempt();
      return snap();
    }
    var api = {
      snapshot: snap,
      start: start,
      retry: function () {
        if (state === 'waking') return snap();
        state = 'idle'; return start();
      },
      stop: function () {
        stopped = true; stopTicker();
        if (timer) { clearT(timer); timer = null; }
        api.stopKeepalive();
        if (state === 'waking') setState('idle');
      },
      ensureReady: function () {
        if (state === 'ready' && now() - lastOkAt <= keepaliveMs)
          return Promise.resolve(snap());
        if (state === 'ready') state = 'idle'; // stale: re-warm first
        start();
        if (state === 'ready') return Promise.resolve(snap());
        return new Promise(function (resolve, reject) {
          waiters.push({ resolve: resolve, reject: reject });
        });
      },
      // Queue a join until the server is awake, then auto-run it.
      // Latest tap wins: a superseded queued join rejects so the UI
      // can drop its 'queued' state. Ready+fresh runs immediately.
      queueJoin: function (label, fn) {
        if (state === 'ready' && now() - lastOkAt <= keepaliveMs) {
          try { return Promise.resolve(fn()); }
          catch (e) { return Promise.reject(e); }
        }
        if (queued) queued.reject(new Error('queued join superseded'));
        var p = new Promise(function (resolve, reject) {
          queued = { label: String(label || 'join'), fn: fn,
            resolve: resolve, reject: reject };
        });
        if (graceTimer) clearT(graceTimer);
        graceTimer = setT(function () {
          graceTimer = null;
          if (queued && state !== 'ready') {
            lastError = 'health not confirmed in ' +
              Math.round(joinGraceMs / 1000) +
              's; trying the join anyway';
            runQueued();
          }
        }, joinGraceMs);
        if (graceTimer && typeof graceTimer.unref === 'function')
          graceTimer.unref();
        if (state === 'ready') state = 'idle'; // stale ready: re-warm
        start(); emit();
        return p;
      },
      cancelQueued: function (reason) {
        if (!queued) return false;
        if (graceTimer) { clearT(graceTimer); graceTimer = null; }
        var q = queued; queued = null;
        q.reject(new Error(reason || 'queued join cancelled'));
        emit(); return true;
      },
      // While in a lobby/match: ping /health every keepaliveMs so
      // the free host does not sleep under the room. A failed
      // keepalive means the box went away: re-enter waking (queued
      // joins then wait for it) instead of pretending all is well.
      startKeepalive: function (ms) {
        api.stopKeepalive();
        keepTimer = setI(function () {
          if (state !== 'ready') return;
          pingOnce().then(function (body) {
            health = body || health; lastOkAt = now(); emit();
          }, function (e) {
            lastError = String(e && e.message || e);
            state = 'idle'; start();
          });
        }, ms || keepaliveMs);
        if (keepTimer && typeof keepTimer.unref === 'function')
          keepTimer.unref();
        emit();
      },
      stopKeepalive: function () {
        if (keepTimer) { clearI(keepTimer); keepTimer = null; emit(); }
      },
    };
    return api;
  }

  return {
    MARKER: MARKER, DEFAULT_URL: DEFAULT_URL, GAME_SERVER_URL: GAME_SERVER_URL,
    FALLBACK_LABEL: FALLBACK_LABEL,
    resolveServerUrl: resolveServerUrl, resolveTransport: resolveTransport,
    resolveConfig: resolveConfig, isEphemeralUrl: isEphemeralUrl,
    mixedContentBlocked: mixedContentBlocked,
    genPrivateCode: genPrivateCode, normalizePrivateCode: normalizePrivateCode,
    partyArrival: partyArrival,
    cleanName: cleanName, createDominoesClient: createDominoesClient,
    parseJoinCode: parseJoinCode, buildInviteLink: buildInviteLink,
    healthUrl: healthUrl, warmupStatusText: warmupStatusText,
    createServerWarmup: createServerWarmup,
    WARMUP_KEEPALIVE_MS: WARMUP_KEEPALIVE_MS,
  };
});
