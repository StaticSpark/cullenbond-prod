// Darts Colyseus transport (v20261219k, staged — not published).
// Server-authoritative: clients send throw INTENT {aimX,aimY,power,
// cmdId} only. The server rolls dispersion and owns score/turn/X01.
// Never send a score, segment, remaining, or landing coords as outcome
// (that was the MQTT guest-aim forgery hole this closes).
//
// Config (web): GAME_SERVER_URL below is the ONE baked endpoint —
// set it to 'wss://<stable-host>' when the party server is deployed
// and every visitor (incl. bare ?join=CODE links) uses the server
// game by default. It stays '' until then: NEVER bake an ephemeral
// tunnel/LAN URL as the permanent default (it dies on restart and
// strands every visitor). ?server=ws://<host>:2567 overrides it for
// testing; ?transport=colyseus = dev ws://localhost:2567;
// ?transport=mqtt forces the labelled MQTT fallback. Empty baked URL
// + no override = MQTT fallback, labelled friendly-only.
// RN twin: rn/src/colyseusTransport.js (EXPO_PUBLIC_GAME_SERVER_URL).
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.DartsColyseus = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var DEV_DEFAULT_URL = 'ws://localhost:2567';
  var GAME_SERVER_URL = 'wss://colyseus-server-production-41edf067.up.railway.app'; // Railway free (sleeps idle, warm-up wakes it)
  var FALLBACK_LABEL = 'MQTT fallback — friendly-only (casual, host-run; not ranked/money)';
  var CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // server alphabet

  function cleanServerUrl(u) {
    if (typeof u !== 'string') return '';
    u = u.trim().replace(/\/+$/, '');
    return /^wss?:\/\/[^\s/$.?#].[^\s]*$/i.test(u) ? u : '';
  }
  // https page + ws:// non-loopback = mixed content: browsers block
  // it silently, so surface it and stay on the labelled fallback.
  function mixedContentBlocked(url, pageProtocol) {
    var proto = pageProtocol ||
      (typeof location !== 'undefined' ? location.protocol : '');
    if (proto !== 'https:') return false;
    var m = /^ws:\/\/([^\/:?#]+)/i.exec(String(url || ''));
    if (!m) return false;
    var host = m[1].toLowerCase();
    return !(host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
  }
  // search: location.search; opts {gameServerUrl,pageProtocol} tests.
  // Precedence: ?transport=mqtt > ?server= > baked GAME_SERVER_URL >
  // ?transport=colyseus dev default > MQTT fallback.
  function resolveConfig(search, opts) {
    opts = opts || {};
    var params;
    try { params = new URLSearchParams(String(search || '')); }
    catch (e) { params = new URLSearchParams(''); }
    var flag = String(params.get('transport') || '').toLowerCase();
    if (flag === 'mqtt') return { transport: 'mqtt', url: '' };
    var url = cleanServerUrl(params.get('server') || '') ||
      cleanServerUrl(opts.gameServerUrl != null ? opts.gameServerUrl : GAME_SERVER_URL);
    if (!url && flag === 'colyseus') url = DEV_DEFAULT_URL;
    if (!url) return { transport: 'mqtt', url: '' };
    if (mixedContentBlocked(url, opts.pageProtocol)) {
      return { transport: 'mqtt', url: '', error: 'mixed-content', blockedUrl: url };
    }
    return { transport: 'colyseus', url: url };
  }
  function genPrivateCode(rng) {
    var r = typeof rng === 'function' ? rng : Math.random;
    var out = '';
    for (var i = 0; i < 8; i += 1) {
      out += CODE_ALPHABET[Math.floor(r() * CODE_ALPHABET.length) % CODE_ALPHABET.length];
      if (i === 3) out += '-';
    }
    return out; // XXXX-XXXX
  }
  // Accept XXXX-XXXX, 8 chars bare, or a pasted ?join=XXXX-XXXX link.
  function normalizePrivateCode(input) {
    if (typeof input !== 'string') return null;
    var s = input.trim().toUpperCase();
    var m = s.match(/JOIN=([A-Z2-9]{4}-[A-Z2-9]{4}|[A-Z2-9]{8})(?![A-Z0-9-])/);
    var code = m ? m[1] : s.replace(/[\s-]/g, '');
    if (/^[A-Z2-9]{8}$/.test(code)) code = code.slice(0, 4) + '-' + code.slice(4);
    if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)) return null;
    // Server alphabet has no I/L/O/0/1 — those codes cannot exist.
    return /[ILO01]/.test(code) ? null : code;
  }
  // Parse a pasted join link / share message / bare code.
  // Returns {code, server} or null. server '' when absent/invalid.
  function parseJoinLink(input) {
    if (typeof input !== 'string') return null;
    var code = normalizePrivateCode(input);
    if (!code) return null;
    var server = '';
    var m = input.match(/[?&]server=([^&\s]+)/i);
    if (m) {
      var raw = m[1];
      try { raw = decodeURIComponent(raw); } catch (e) {}
      server = cleanServerUrl(raw);
    }
    return { code: code, server: server };
  }
  // Single source for QR / copy / share links.
  function joinLink(base, code, serverUrl) {
    var link = String(base || '') + '?join=' + code;
    // Bare ?join=CODE auto-joins the server room when GAME_SERVER_URL
    // is baked; only carry &server= for a non-default endpoint.
    if (serverUrl && serverUrl !== GAME_SERVER_URL) {
      link += '&server=' + encodeURIComponent(serverUrl);
    }
    return link;
  }
  // Reconnect to the held seat (server allowReconnection grace).
  function reconnect(url, token, ClientCtor) {
    if (!token) return Promise.reject(new Error('no reconnection token'));
    return sdkClient(url, ClientCtor).reconnect(token);
  }
  // Chat policy mirror (server is authority; see Dominoes chat leg):
  // plain text, angle brackets/control stripped, 200 cap.
  function cleanChatText(input) {
    return String(input == null ? '' : input)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
      .trim();
  }
  function cleanName(n) {
    var s = String(n == null ? '' : n).replace(/[<>&"']/g, '').trim().slice(0, 16);
    return s || 'Player';
  }
  function serverMode(mode) { return mode === 501 ? 501 : 301; } // cricket: server X01 only

  var cmdSeq = 0;
  // The ONLY throw payload. Extra fields a caller passes (score/x/y/…)
  // are dropped here by construction.
  function throwIntent(sessionId, aimX, aimY, power) {
    cmdSeq += 1;
    var clamp = function (v, lo, hi) {
      v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0;
    };
    return {
      aimX: clamp(aimX, -1.2, 1.2),
      aimY: clamp(aimY, -1.2, 1.2),
      power: clamp(power, 0, 1),
      cmdId: String(sessionId || 'me') + '-' + cmdSeq + '-' + Date.now(),
    };
  }

  // Schema players (MapSchema) or plain object/array -> [{id,name,remaining,connected}]
  function playerList(players) {
    var out = [];
    if (!players) return out;
    if (typeof players.forEach === 'function' && !Array.isArray(players)) {
      players.forEach(function (p, id) { out.push(normPlayer(id, p)); });
    } else if (Array.isArray(players)) {
      players.forEach(function (p) { out.push(normPlayer(p && p.id, p)); });
    } else {
      Object.keys(players).forEach(function (id) { out.push(normPlayer(id, players[id])); });
    }
    return out.filter(function (p) { return !!p.id; });
  }
  function normPlayer(id, p) {
    p = p || {};
    return {
      id: String(id || ''),
      name: cleanName(p.name),
      remaining: Number.isFinite(Number(p.remaining)) ? Number(p.remaining) : 301,
      connected: p.connected !== false,
    };
  }
  // Server schema state -> plain snapshot both UIs render from.
  function snapshot(state) {
    state = state || {};
    return {
      phase: ['waiting', 'playing', 'finished'].indexOf(state.phase) >= 0 ? state.phase : 'waiting',
      turn: String(state.turn || ''),
      code: String(state.code || ''),
      queue: state.queue === 'public' ? 'public' : 'private',
      // Server keeps mode off-schema (this.mode); a 501 leg is visible
      // as remaining>301 at start. Infer so the header never says 301
      // over 501 scores (Dec21 xplatform). Explicit state.mode wins.
      mode: state.mode === 501 || state.mode === 301 ? state.mode
        : (playerList(state.players).some(function (pl) { return pl.remaining > 301; }) ? 501 : 301),
      winner: String(state.winner || ''),
      dartsLeft: Number.isFinite(Number(state.dartsLeft)) ? Number(state.dartsLeft) : 3,
      lastThrow: String(state.lastThrow || ''),
      seq: Number(state.seq) || 0,
      players: playerList(state.players),
    };
  }
  // Snapshot -> darts-web logic.js state shape (render/drawBoard input).
  // history: {turnDarts:[dart], lastTurn:{playerId,darts,bust,checkout}|null}
  // built from server 'thrown' messages only — never local scoring.
  function toWebState(snap, mode, history) {
    var players = snap.players.map(function (p) {
      return { id: p.id, name: p.name, type: 'human' }; // real people, no bots
    });
    if (players.length < 2) { // render() expects >=2 rows pre-start
      players.push({ id: '__waiting__', name: 'Waiting…', type: 'human' });
    }
    var remaining = {}, legsWon = {};
    snap.players.forEach(function (p) {
      remaining[p.id] = p.remaining;
      legsWon[p.id] = snap.phase === 'finished' && snap.winner === p.id ? 1 : 0;
    });
    if (remaining.__waiting__ === undefined && players.length > snap.players.length) {
      remaining.__waiting__ = serverMode(mode); legsWon.__waiting__ = 0;
    }
    var currentIdx = Math.max(0, players.findIndex(function (p) { return p.id === snap.turn; }));
    return {
      roomCode: snap.queue === 'private' ? snap.code : null,
      players: players,
      startScore: serverMode(mode),
      legsToWin: 1, // server plays one X01 leg, then rematch
      phase: snap.phase === 'playing' ? 'playing'
        : snap.phase === 'finished' ? 'matchOver' : 'setup',
      legNumber: 1, legStarterIdx: 0, currentIdx: currentIdx,
      remaining: remaining, legsWon: legsWon,
      // Deep-copy history: wireRoom mutates its arrays in place, and
      // stats observe diffs prev vs next state — shared refs erase darts.
      turnDarts: ((history && history.turnDarts) || []).map(function (d) {
        return { x: d.x, y: d.y, label: d.label, score: d.score };
      }),
      turnStartRemaining: remaining[snap.turn] || serverMode(mode),
      marks: {}, points: {},
      lastTurn: history && history.lastTurn ? {
        playerId: history.lastTurn.playerId, bust: history.lastTurn.bust,
        checkout: history.lastTurn.checkout,
        darts: history.lastTurn.darts.map(function (d) {
          return { x: d.x, y: d.y, label: d.label, score: d.score };
        }),
      } : null,
      legWinnerId: snap.phase === 'finished' ? snap.winner : null,
      matchWinnerId: snap.phase === 'finished' ? snap.winner : null,
    };
  }

  // --- live client (browser SDK global Colyseus, vendored colyseus.js) ---
  function sdkClient(url, ClientCtor) {
    var Ctor = ClientCtor ||
      (typeof window !== 'undefined' && window.Colyseus && window.Colyseus.Client);
    if (!Ctor) throw new Error('Colyseus SDK not loaded (colyseus.js)');
    return new Ctor(url);
  }
  // Public queue: {queue:'public',code:''} — server pairs strangers and
  // auto-starts at 2 real people. No bot fill, ever.
  function joinQueue(url, name, mode, ClientCtor) {
    return sdkClient(url, ClientCtor).joinOrCreate('darts',
      { name: cleanName(name), queue: 'public', code: '', mode: serverMode(mode) });
  }
  function createPrivate(url, name, code, mode, ClientCtor) {
    return sdkClient(url, ClientCtor).create('darts',
      { name: cleanName(name), queue: 'private', code: code, mode: serverMode(mode) });
  }
  function joinPrivate(url, name, code, ClientCtor) {
    // join (not joinOrCreate): matches an existing room by
    // filterBy(queue,code) or errors 'no rooms found'. SDK 0.16 has
    // no getAvailableRooms, so the old list-check fell through to
    // joinOrCreate and a wrong code silently created an empty room.
    return sdkClient(url, ClientCtor).join('darts',
      { name: cleanName(name), queue: 'private', code: code });
  }
  // Wire a joined room to UI callbacks. Returns handle {room,throwIntent…}.
  function wireRoom(room, cb) {
    cb = cb || {};
    var history = { turnDarts: [], lastTurn: null };
    room.onMessage('welcome', function (m) { if (cb.onWelcome) cb.onWelcome(m || {}); });
    room.onMessage('thrown', function (m) {
      if (!m) return;
      var dart = { x: Number(m.x), y: Number(m.y), label: String(m.label || ''),
        score: Number(m.score) || 0 };
      history.turnDarts.push(dart);
      if (m.bust || m.checkout || history.turnDarts.length >= 3) {
        history.lastTurn = { playerId: String(m.by || ''), darts: history.turnDarts,
          bust: !!m.bust, checkout: !!m.checkout };
        history.turnDarts = [];
      }
      if (cb.onThrown) cb.onThrown(m, dart, history);
    });
    room.onMessage('started', function (m) {
      history.turnDarts = []; history.lastTurn = null;
      if (cb.onStarted) cb.onStarted(m || {});
    });
    room.onMessage('finished', function (m) { if (cb.onFinished) cb.onFinished(m || {}); });
    room.onMessage('chat', function (m) { if (cb.onChat && m) cb.onChat(m); });
    room.onMessage('chat-history', function (m) { if (cb.onChatHistory && m) cb.onChatHistory(m); });
    room.onMessage('chat-rejected', function (m) { if (cb.onChatRejected && m) cb.onChatRejected(m); });
    room.onStateChange(function (state) {
      if (cb.onState) cb.onState(snapshot(state), history);
    });
    if (typeof room.onLeave === 'function') {
      room.onLeave(function (code) { if (cb.onLeave) cb.onLeave(code); });
    }
    if (typeof room.onError === 'function') {
      room.onError(function (code, message) { if (cb.onError) cb.onError(code, message); });
    }
    return {
      room: room,
      history: history,
      sessionId: room.sessionId,
      reconnectionToken: function () { return room.reconnectionToken || ''; },
      sendThrow: function (aimX, aimY, power) {
        room.send('throw', throwIntent(room.sessionId, aimX, aimY, power));
      },
      start: function () { room.send('start', {}); },
      rematch: function () { room.send('rematch', {}); },
      // Chat intent: ONLY text. Name/seat/from are server-derived;
      // a client-claimed identity is never sent (server ignores it).
      sendChat: function (text) {
        var clean = cleanChatText(text);
        if (!clean) return false;
        room.send('chat', { text: clean });
        return true;
      },
      leave: function () { try { room.leave(); } catch (e) {} },
    };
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
    DEV_DEFAULT_URL: DEV_DEFAULT_URL,
    GAME_SERVER_URL: GAME_SERVER_URL,
    FALLBACK_LABEL: FALLBACK_LABEL,
    mixedContentBlocked: mixedContentBlocked,
    reconnect: reconnect,
    cleanServerUrl: cleanServerUrl,
    resolveConfig: resolveConfig,
    genPrivateCode: genPrivateCode,
    normalizePrivateCode: normalizePrivateCode,
    parseJoinLink: parseJoinLink,
    joinLink: joinLink,
    cleanChatText: cleanChatText,
    cleanName: cleanName,
    serverMode: serverMode,
    throwIntent: throwIntent,
    playerList: playerList,
    snapshot: snapshot,
    toWebState: toWebState,
    joinQueue: joinQueue,
    createPrivate: createPrivate,
    joinPrivate: joinPrivate,
    wireRoom: wireRoom,
    healthUrl: healthUrl, warmupStatusText: warmupStatusText,
    createServerWarmup: createServerWarmup,
    WARMUP_KEEPALIVE_MS: WARMUP_KEEPALIVE_MS,
  };
});
