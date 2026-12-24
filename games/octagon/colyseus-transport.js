// Colyseus transport for Octagon (staged v2026.12.19-coly1).
//
// Server-authoritative path. BAKED default (2026-12-20): Railway wss
// below, so no flag = server queue/private (warm-up wakes the free
// host). Overrides:
//   ?server=wss://<host>                -> that host (CSP in index.html
//                                          pins connect-src, so a
//                                          non-Railway host also needs
//                                          a CSP edit in the staged copy)
//   ?transport=mqtt                     -> force MQTT casual fallback
//                                          (victim-authoritative, labelled)
//
// Contract with ~/workspace/colyseus-server room "octagon"
// (filterBy queue,code; maxClients 6):
//   public : joinOrCreate {queue:'public', code:''}  auto-starts at
//            2 real people, no bot fill, room then locks.
//   private: joinOrCreate {queue:'private', code:'XXXX-XXXX'}
//            host sends 'start' (needs 2+ real people).
//   input  : {seq, mx, mz, fire, aim} sequenced intents only.
//            mx/mz are WORLD axes -1..1, aim is radians in xz
//            (atan2(dz,dx)). Client never sends pos/hp/hit claims.
//   state  : schema snapshot {phase, code, queue, seq, winner,
//            players: Map<id,{name,x,z,hp,kills,deaths,connected}>}
//            20 Hz server tick, hitscan dmg 34, KO/respawn, first to 10.
//   events : welcome / started / hit / ko / finished messages.
//
// The vendored browser SDK (colyseus.js, colyseus.js@0.16.22, copied
// verbatim from colyseus-server/public/) exposes global `Colyseus`.
// It is injected here so unit tests can pass a fake SDK.

export const DEFAULT_SERVER_URL = 'ws://localhost:2567';
// BAKED ENDPOINT (2026-12-20): Railway free host, sleeps idle;
// warm-up (below) wakes it. Empty would restore MQTT default.
export const GAME_SERVER_URL = 'wss://colyseus-server-production-41edf067.up.railway.app'; // Railway free (sleeps idle, warm-up wakes it)
export const FALLBACK_LABEL = 'MQTT fallback — friendly-only (casual, host-run; unsafe ranked/money)';

// https page + ws:// non-loopback = mixed content: the browser
// blocks it silently, so the resolver surfaces it instead of
// failing on connect. Public https needs wss://<host> (TLS party
// server); ws://<LAN-IP> only works from an http page, same Wi-Fi.
export function mixedContentBlocked(url, pageProtocol) {
  const proto = pageProtocol ||
    (typeof location !== 'undefined' ? location.protocol : '');
  if (proto !== 'https:') return false;
  const m = /^ws:\/\/([^\/:?#]+)/i.exec(String(url || ''));
  if (!m) return false;
  const host = m[1].toLowerCase();
  return !(host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
}
export const INPUT_HZ = 20; // matches server tick; seq drops stale

const clamp1 = (v) => Math.max(-1, Math.min(1, Number(v) || 0));

export function resolveColyseusConfig(search, opts = {}) {
  const q = new URLSearchParams(
    typeof search === 'string' ? search.replace(/^\?/, '') : '');
  const transport = (q.get('transport') || '').toLowerCase();
  const server = (q.get('server') || '').trim();
  if (transport === 'mqtt') {
    return { enabled: false, serverUrl: '', source: 'mqtt-forced' };
  }
  const baked = (opts.gameServerUrl != null ? opts.gameServerUrl : GAME_SERVER_URL).trim();
  const enabled = transport === 'colyseus' || !!server || !!baked;
  if (!enabled) return { enabled: false, serverUrl: '', source: 'default-mqtt' };
  const serverUrl = server || baked || DEFAULT_SERVER_URL;
  if (!/^wss?:\/\/[^\s]+$/i.test(serverUrl)) {
    return { enabled: false, serverUrl: '', source: 'bad-server-url', error: serverUrl };
  }
  if (mixedContentBlocked(serverUrl, opts.pageProtocol)) {
    return { enabled: false, serverUrl: '', source: 'mixed-content', error: serverUrl };
  }
  return { enabled: true, serverUrl,
    source: server ? 'server-param' : baked ? 'baked-config' : 'transport-flag' };
}

// Private room code, same shape the family UI already uses.
// Invite link code: ?room=XXXX-XXXX (canonical) or ?join= alias.
export function inviteCodeFromSearch(search) {
  const q = new URLSearchParams(
    typeof search === 'string' ? search.replace(/^\?/, '') : '');
  return cleanPrivateCode(q.get('room') || q.get('join') || '');
}

export function cleanPrivateCode(code) {
  const c = String(code || '').trim().toUpperCase();
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c) ? c : '';
}

// Camera yaw (three.js YXZ, forward = (-sin yaw, -cos yaw) in xz)
// -> server hitscan aim radians atan2(dz, dx).
export function aimFromYaw(yaw) {
  return Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
}

// Camera-space move (mx = strafe right, mz = back; W is mz=-1)
// -> world-axis move intent, magnitude clamped to 1.
export function worldMove(mx, mz, yaw) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  let wx = mx * cos + mz * sin;
  let wz = -mx * sin + mz * cos;
  const mag = Math.hypot(wx, wz);
  if (mag > 1) { wx /= mag; wz /= mag; }
  return { mx: clamp1(wx), mz: clamp1(wz) };
}

// Schema state (MapSchema or plain Map/object in tests) -> plain snapshot.
export function snapshotFromState(state, sessionId) {
  if (!state) return null;
  const players = [];
  const add = (p, id) => players.push({
    id, name: String(p.name || 'Player'), x: Number(p.x) || 0,
    z: Number(p.z) || 0, hp: Number(p.hp) || 0,
    kills: Number(p.kills) || 0, deaths: Number(p.deaths) || 0,
    connected: p.connected !== false, me: id === sessionId,
  });
  const src = state.players;
  if (src && typeof src.forEach === 'function') src.forEach(add);
  else if (src && typeof src === 'object') {
    for (const [id, p] of Object.entries(src)) add(p, id);
  }
  return {
    phase: String(state.phase || 'waiting'),
    map: state.map === 'splash' ? 'splash' : 'octagon', /*oct-splash-20261224*/
    code: String(state.code || ''), queue: String(state.queue || ''),
    seq: Number(state.seq) || 0, winner: String(state.winner || ''),
    players,
  };
}

export class ColyseusOctagon {
  constructor({ serverUrl, sdk, onSnapshot, onEvent, onStatus, joinTimeoutMs } = {}) {
    this.joinTimeoutMs = joinTimeoutMs || 60000; this._gen = 0;
    this.serverUrl = serverUrl || DEFAULT_SERVER_URL;
    this.sdk = sdk || (typeof globalThis !== 'undefined' ? globalThis.Colyseus : null);
    this.onSnapshot = onSnapshot || (() => {});
    this.onEvent = onEvent || (() => {});
    this.onStatus = onStatus || (() => {});
    this.client = null; this.room = null; this.seq = 0;
    this.sessionId = ''; this.host = false; this.code = '';
    this.queue = ''; this.phase = 'idle'; this.snapshot = null;
    this.reconnectionToken = ''; this.roomId = ''; this.reconnects = 0;
    this.wantConnected = false; this._reconnecting = false;
  }

  get connected() { return !!this.room; }

  async joinPublic(name) {
    return this._join({ name, queue: 'public', code: '' });
  }

  async joinPrivate(name, code) {
    const clean = cleanPrivateCode(code);
    if (!clean) throw new Error('private code must look like XXXX-XXXX');
    return this._join({ name, queue: 'private', code: clean });
  }

  async _join(options) {
    if (!this.sdk || typeof this.sdk.Client !== 'function') {
      throw new Error('Colyseus SDK not loaded (colyseus.js)');
    }
    await this.leave();
    const gen = ++this._gen; // leave()/new join supersedes a pending join
    this.wantConnected = true;
    this.onStatus('joining', options.queue);
    this.client = new this.sdk.Client(this.serverUrl);
    let dead = false;
    const joinP = this.client.joinOrCreate('octagon', options);
    // A join that resolves after cancel/timeout must not resurrect:
    // leave that room immediately instead of attaching it.
    joinP.then((r) => { if (dead || gen !== this._gen) r.leave?.().catch?.(() => {}); }, () => {});
    let timer;
    const room = await Promise.race([joinP, new Promise((_, rej) => {
      timer = setTimeout(() => { dead = true;
        rej(new Error('join timed out after ' + Math.round(this.joinTimeoutMs / 1000) + 's — server may still be waking; tap Join again')); },
        this.joinTimeoutMs);
    })]).finally(() => clearTimeout(timer));
    if (gen !== this._gen || !this.wantConnected) {
      dead = true; try { await room.leave(); } catch {}
      throw new Error('join cancelled');
    }
    this.queue = options.queue;
    this.code = options.code || '';
    this.seq = 0;
    this._attach(room);
    this.onStatus('joined', this.code || this.queue);
    return room;
  }

  _attach(room) {
    this.room = room;
    this.sessionId = room.sessionId || this.sessionId;
    this.roomId = room.id || room.roomId || this.roomId;
    this.reconnectionToken = room.reconnectionToken || this.reconnectionToken;
    for (const kind of ['welcome', 'started', 'hit', 'ko', 'finished',
      'chat', 'chat-history', 'chat-rejected', 'room-expired']) {
      room.onMessage(kind, (msg) => {
        if (kind === 'welcome' && msg) {
          this.host = !!msg.host;
          if (msg.code) this.code = String(msg.code);
          if (msg.sessionId) this.sessionId = String(msg.sessionId);
        }
        this.onEvent(kind, msg || {});
      });
    }
    room.onStateChange((state) => this._applyState(state));
    if (typeof room.onLeave === 'function') {
      room.onLeave((code) => {
        if (this.room !== room) return; // superseded by reconnect
        this.room = null;
        // Consented leave (1000) or explicit leave(): no reconnect.
        // Abnormal drop: server holds the seat (allowReconnection);
        // rejoin with the token, same session/seat/score.
        if (this.wantConnected && code !== 1000 && this.reconnectionToken) {
          this.phase = 'reconnecting';
          this.onStatus('reconnecting', String(code ?? ''));
          this._reconnect();
        } else {
          this.phase = 'left';
          this.onStatus('left', String(code ?? ''));
        }
      });
    }
    if (typeof room.onError === 'function') {
      room.onError((code, message) => this.onStatus('error', `${code} ${message || ''}`.trim()));
    }
    if (room.state) this._applyState(room.state);
  }

  async _reconnect() {
    if (this._reconnecting) return;
    this._reconnecting = true;
    const gen = this._gen;
    for (let attempt = 1; attempt <= 8 && this.wantConnected; attempt++) {
      try {
        await new Promise((r) => setTimeout(r, Math.min(4000, 400 * attempt)));
        if (!this.wantConnected) break;
        const room = await this.client.reconnect(this.reconnectionToken);
        if (gen !== this._gen || !this.wantConnected) {
          try { await room.leave(); } catch {}
          this._reconnecting = false; return; // left while reconnecting
        }
        this.reconnects++;
        this._attach(room);
        this.onStatus('reconnected', this.code || this.queue);
        this._reconnecting = false;
        return;
      } catch (e) {
        this.onStatus('reconnect-failed', String(e && e.message || e));
      }
    }
    this._reconnecting = false;
    if (this.wantConnected) { this.phase = 'left'; this.onStatus('left', 'reconnect-exhausted'); }
  }

  // Test/QA hook: simulate an abnormal socket drop (not consented).
  dropForTest() {
    const room = this.room;
    if (room && room.connection && typeof room.connection.close === 'function') {
      room.connection.close(); return true;
    }
    return false;
  }

  // Server-relayed chat; sender identity is taken from the seat
  // server-side, so only text is sent. Returns false if not in a room.
  sendChat(text) {
    const t = String(text || '').trim().slice(0, 240);
    if (!this.room || !t) return false;
    this.room.send('chat', { text: t });
    return true;
  }

  _applyState(state) {
    const snap = snapshotFromState(state, this.sessionId);
    if (!snap) return;
    this.snapshot = snap;
    this.phase = snap.phase;
    if (snap.code) this.code = snap.code;
    if (snap.queue) this.queue = snap.queue;
    this.onSnapshot(snap);
  }

  // Host-only on the server; harmless no-op for guests.
  // oct-splash-20261224: host picks the arena; server validates the
  // whitelist (splash|octagon) and state.map carries it to everyone.
  start(map) {
    if (this.room) this.room.send('start', { map: map === 'splash' ? 'splash' : 'octagon' });
  }

  rematch() {
    if (this.room) this.room.send('rematch', {});
  }

  // Sequenced intent only. Returns the seq sent, or 0 if not in a room.
  sendInput({ mx = 0, mz = 0, fire = false, aim = 0, weapon = 'br' } = {}) {
    if (!this.room) return 0;
    const seq = ++this.seq;
    this.room.send('input', { /*oct-weapon-20261224 server validates id*/
      seq, mx: clamp1(mx), mz: clamp1(mz),
      fire: !!fire, aim: Number(aim) || 0,
      weapon: ['br','shotgun','sniper','fists','grenade'].includes(weapon) ? weapon : 'br',
    });
    return seq;
  }

  async leave() {
    this._gen++; // cancels any pending join/reconnect attach
    this.wantConnected = false;
    const room = this.room;
    this.room = null; this.phase = 'idle'; this.snapshot = null;
    this.host = false;
    if (room && typeof room.leave === 'function') {
      try { await room.leave(); } catch { /* already gone */ }
    }
  }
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
export const WARMUP_KEEPALIVE_MS = 4 * 60 * 1000;
export function healthUrl(serverUrl) {
  var m = /^(wss?):\/\/([^/?#]+)/i.exec(String(serverUrl || '').trim());
  if (!m) return '';
  return (m[1].toLowerCase() === 'wss' ? 'https://' : 'http://') +
    m[2] + '/health';
}
export function warmupStatusText(s) {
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
export function createServerWarmup(cfg) {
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
